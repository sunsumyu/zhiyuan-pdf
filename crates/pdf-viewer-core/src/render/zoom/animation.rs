use serde::{Deserialize, Serialize};

use crate::render::plan_builder::{FramePlanRequest, FramePlanResult};
use crate::render::present_plan::preview_is_settled;
use crate::render::preview::{resolve_preview_present_plan, PreviewPresentPlan};
use crate::render::zoom::state::{HostZoomState, VisualLayoutState, ZoomAnimationStep};

/// Gap below which |visual_zoom - target_zoom| counts as settled. The UI-side
/// committed-frame path must use the same value so both sides agree on when
/// the animation has landed.
pub const ZOOM_SETTLED_THRESHOLD: f32 = 0.0008;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WheelZoomRequest {
    pub delta_y: f32,
    pub viewport_x: f32,
    pub viewport_y: f32,
    pub viewport_width: f32,
    pub viewport_height: f32,
    pub page_width: f32,
    pub page_height: f32,
    pub anchor_page_x: Option<f32>,
    pub anchor_page_y: Option<f32>,
    pub page_ratio_x: Option<f32>,
    pub page_ratio_y: Option<f32>,
    pub scroll_left: f32,
    pub scroll_top: f32,
    pub content_width: f32,
    pub content_height: f32,
    pub target_zoom: f32,
    pub min_zoom: f32,
    pub max_zoom: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WheelZoomResult {
    pub target_zoom: f32,
    pub anchor_pdf_x: f32,
    pub anchor_pdf_y: f32,
    pub anchor_viewport_x: f32,
    pub anchor_viewport_y: f32,
    pub transform_origin_x: f32,
    pub transform_origin_y: f32,
    /// Container offset that keeps the page point under the cursor fixed.
    /// Equals the centered offset when no prior layout exists or the cursor
    /// falls inside the unclamped content range.
    pub anchor_content_left: f32,
    pub anchor_content_top: f32,
    /// Scroll position (alongside `anchor_content_left/top`) that the wheel
    /// handler should apply so the cursor's page point stays fixed when
    /// `anchor_content_left/top` are clamped. Zero when the page fits the
    /// viewport or the cursor is inside the clamped content range.
    pub anchor_scroll_left: f32,
    pub anchor_scroll_top: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ZoomLimitsRequest {
    pub page_width: f32,
    pub page_height: f32,
    pub device_pixel_ratio: f32,
    pub max_zoom: f32,
    pub max_canvas_dim: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ZoomLimitsResult {
    pub safe_max_zoom: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ZoomPreviewFrame {
    pub settled: bool,
    pub visual_zoom: f32,
    pub rendered_base_zoom: f32,
    pub preview_present: PreviewPresentPlan,
    pub frame_plan: FramePlanResult,
}

pub fn clamp_zoom(value: f32, min_zoom: f32, max_zoom: f32) -> f32 {
    if !value.is_finite() {
        return min_zoom.max(1.0);
    }
    value.max(min_zoom).min(max_zoom)
}

pub use crate::common::sanitize::{sanitize_non_negative, sanitize_positive};

pub fn clamp_f32(value: f32, min_value: f32, max_value: f32) -> f32 {
    let min_value = if min_value.is_finite() {
        min_value
    } else {
        0.0
    };
    let max_value = if max_value.is_finite() && max_value >= min_value {
        max_value
    } else {
        min_value
    };
    if !value.is_finite() {
        return min_value;
    }
    if value < min_value {
        min_value
    } else if value > max_value {
        max_value
    } else {
        value
    }
}

pub fn clamp_unit(value: f32) -> f32 {
    clamp_f32(value, 0.0, 1.0)
}

pub fn centered_offset(content_size: f32, viewport_size: f32) -> f32 {
    ((viewport_size - content_size).max(0.0)) * 0.5
}

/// Compute the container offset that keeps the page point under the cursor
/// fixed during a zoom change.
///
/// `cursor_viewport` is the cursor position in viewport (display) space.
/// `old_content_left` is the current container offset (page-space origin
/// relative to viewport origin). `old_zoom` and `new_zoom` are the zoom
/// values before and after the change. `display_width` is the page size at
/// the new zoom. When the page is smaller than the viewport the result is
/// the centered offset; when the cursor position is outside the content
/// range (e.g. first wheel event without a prior layout) the result also
/// falls back to the centered offset.
/// Compute the layout offsets that keep the page point under the cursor
/// fixed across a zoom change.
///
/// Returns `(content_left, scroll_left)`. The first is the container offset
/// within its layout host, clamped so the container stays inside the
/// scrollable range. The second is the scroll position that absorbs whatever
/// offset the clamping ate, so the cursor's page point is still visually
/// under the cursor.
///
/// When the page is smaller than the viewport (centering layout),
/// `scroll_left` is left unchanged — the container already centers
/// horizontally.
fn anchor_layout(
    cursor_viewport: f32,
    old_content_left: f32,
    old_scroll_left: f32,
    old_zoom: f32,
    new_zoom: f32,
    display_width: f32,
    viewport_width: f32,
) -> (f32, f32) {
    if display_width <= viewport_width {
        return (centered_offset(display_width, viewport_width), 0.0);
    }
    if old_zoom <= 0.0 {
        return (0.0, old_scroll_left);
    }
    // Page point under the cursor before the zoom. `old_scroll_left` is the
    // scroll offset before the change — the cursor is in viewport space so
    // subtracting both gives the page-space coordinate.
    let page_max = (display_width / new_zoom).max(0.0);
    let cursor_page = ((cursor_viewport - old_content_left + old_scroll_left) / old_zoom)
        .clamp(0.0, page_max);
    // Where the container's content origin should land in viewport space.
    let desired_origin = cursor_viewport - cursor_page * new_zoom;
    // content_left is clamped to the scrollable range. The clamp eats part of
    // the desired origin — that remainder is absorbed by scroll_left.
    let new_content_left =
        desired_origin.clamp(0.0, (display_width - viewport_width).max(0.0));
    let new_scroll_left = new_content_left - desired_origin;
    (new_content_left, new_scroll_left)
}

/// Public wrapper used by the older `resolve_wheel_zoom_request` path that
/// only returns `content_left`.
pub fn anchor_content_offset(
    cursor_viewport: f32,
    old_content_left: f32,
    old_zoom: f32,
    new_zoom: f32,
    display_width: f32,
    viewport_width: f32,
) -> f32 {
    anchor_layout(
        cursor_viewport,
        old_content_left,
        0.0,
        old_zoom,
        new_zoom,
        display_width,
        viewport_width,
    )
    .0
}

pub fn resolve_wheel_zoom_request(
    request: &WheelZoomRequest,
    visual_layout: Option<&VisualLayoutState>,
) -> WheelZoomResult {
    let content_width = sanitize_positive(request.content_width, 1.0);
    let content_height = sanitize_positive(request.content_height, 1.0);
    let page_width = sanitize_positive(request.page_width, 1.0);
    let page_height = sanitize_positive(request.page_height, 1.0);
    let zoom_factor = 2.0_f32.powf(-request.delta_y / 800.0);
    let min_zoom = sanitize_positive(request.min_zoom, 0.1).max(0.1);
    let max_zoom = sanitize_positive(request.max_zoom, min_zoom).max(min_zoom);
    let next_zoom = clamp_zoom(request.target_zoom * zoom_factor, min_zoom, max_zoom);
    let viewport_x = if request.viewport_x.is_finite() {
        request.viewport_x
    } else {
        0.0
    };
    let viewport_y = if request.viewport_y.is_finite() {
        request.viewport_y
    } else {
        0.0
    };
    let viewport_width = sanitize_non_negative(request.viewport_width, 0.0);
    let viewport_height = sanitize_non_negative(request.viewport_height, 0.0);
    let anchor_pdf_x = clamp_unit(viewport_x / viewport_width.max(1.0));
    let anchor_pdf_y = clamp_unit(viewport_y / viewport_height.max(1.0));

    // Cursor-anchored layout: keep the page point under the cursor fixed while
    // zooming. Falls back to the centered offset when there is no prior
    // layout (first gesture) — see `anchor_layout`.
    let display_width = page_width * next_zoom;
    let display_height = page_height * next_zoom;
    let scroll_left = sanitize_non_negative(request.scroll_left, 0.0);
    let scroll_top = sanitize_non_negative(request.scroll_top, 0.0);
    let (
        anchor_content_left,
        anchor_content_top,
        anchor_scroll_left,
        anchor_scroll_top,
    ) = match visual_layout {
        Some(prior) if prior.display_zoom > 0.0 => {
            let (left, scroll_l) = anchor_layout(
                viewport_x,
                prior.content_left,
                if display_width <= viewport_width { 0.0 } else { scroll_left },
                prior.display_zoom,
                next_zoom,
                display_width,
                viewport_width,
            );
            let (top, scroll_t) = anchor_layout(
                viewport_y,
                prior.content_top,
                if display_height <= viewport_height { 0.0 } else { scroll_top },
                prior.display_zoom,
                next_zoom,
                display_height,
                viewport_height,
            );
            (left, top, scroll_l, scroll_t)
        }
        _ => (
            centered_offset(display_width, viewport_width),
            centered_offset(display_height, viewport_height),
            if display_width <= viewport_width { 0.0 } else { scroll_left },
            if display_height <= viewport_height { 0.0 } else { scroll_top },
        ),
    };

    WheelZoomResult {
        target_zoom: next_zoom,
        anchor_pdf_x,
        anchor_pdf_y,
        anchor_viewport_x: viewport_x,
        anchor_viewport_y: viewport_y,
        transform_origin_x: anchor_pdf_x * content_width,
        transform_origin_y: anchor_pdf_y * content_height,
        anchor_content_left,
        anchor_content_top,
        anchor_scroll_left,
        anchor_scroll_top,
    }
}

pub fn resolve_zoom_limits_result(request: &ZoomLimitsRequest) -> ZoomLimitsResult {
    let dpr = if request.device_pixel_ratio.is_finite() && request.device_pixel_ratio > 0.0 {
        request.device_pixel_ratio
    } else {
        1.0
    };
    let page_max = request.page_width.max(request.page_height).max(1.0);
    let max_canvas_dim = request.max_canvas_dim.max(1.0);
    let requested_max_zoom = request.max_zoom.max(0.1);
    let safe_max_zoom = (max_canvas_dim / (page_max * dpr))
        .min(requested_max_zoom)
        .max(0.1);
    ZoomLimitsResult { safe_max_zoom }
}

pub fn advance_zoom_animation_state(
    state: &mut HostZoomState,
    timestamp_ms: Option<f64>,
) -> ZoomAnimationStep {
    let target_zoom = sanitize_positive(state.target_zoom, 1.0);
    let visual_zoom = sanitize_positive(state.visual_zoom, target_zoom);
    state.target_zoom = target_zoom;
    state.visual_zoom = visual_zoom;
    if preview_is_settled(target_zoom, visual_zoom) {
        state.visual_zoom = target_zoom;
        state.last_animation_timestamp_ms = 0.0;
        return ZoomAnimationStep {
            visual_zoom: state.visual_zoom,
            settled: true,
        };
    }
    let diff = target_zoom - visual_zoom;

    let timestamp_ms = timestamp_ms.filter(|value| value.is_finite() && *value > 0.0);
    let dt = if let Some(timestamp_ms) = timestamp_ms {
        let dt = if state.last_animation_timestamp_ms > 0.0 {
            ((timestamp_ms - state.last_animation_timestamp_ms) / 1000.0) as f32
        } else {
            1.0 / 60.0
        };
        state.last_animation_timestamp_ms = timestamp_ms;
        // No upper clamp here: the sub-stepped integration below splits large
        // frames into exact slices (the old 1/24 clamp silently slowed the
        // configured ease rate on slow frames — 2026-10-07 tail forensics).
        clamp_f32(dt, 0.0, 1.0)
    } else {
        state.last_animation_timestamp_ms = 0.0;
        1.0 / 60.0
    };

    let settled = diff.abs() < ZOOM_SETTLED_THRESHOLD;
    if settled {
        state.visual_zoom = target_zoom;
    } else {
        // Sub-stepped exponential integration. A single exp(−r·dt) step with a
        // clamped dt under-advances when frames are slow: the 2026-10-07 tail
        // forensics measured the configured 20/s tail as 13–16/s wall-clock
        // because the dt clamp (1/24) bit at ~17fps (the dense direct-render
        // tail runs every knock). Splitting dt into ≤1/48 slices — re-selecting
        // the tier per slice — is exact for any frame rate, so the configured
        // pace is the delivered pace. The 0.25s total cap keeps the stall
        // guard (a long tab-switch snaps instead of teleport-animating).
        let mut remaining = clamp_f32(dt, 0.0, 0.25);
        while remaining > 1e-6 {
            let step = remaining.min(1.0 / 48.0);
            let gap = target_zoom - state.visual_zoom;
            let response = if gap.abs() > 1.5 {
                18.0
            } else if gap.abs() > 0.5 {
                15.0
            } else if gap.abs() > 0.15 {
                12.0
            } else {
                // Postmortem 2026-10-05 (cadence): 9/s crawled the last ≤0.15 zoom
                // for ~550ms — the settle render landed ~860ms after the last
                // wheel, the dominant part of the "缩放速度慢" feel. 14/s converges
                // the same band in ~30 frames (~0.5s incl. drawing delay).
                // 2026-10-07 recheck (#1 closure forensics): the convergence tail
                // is the dominant remaining "松手后定格慢" component (contract
                // re-tightened 650→520ms); 20/s converges the band in ~0.25s
                // while staying exponential (no snap).
                20.0
            };
            let alpha = 1.0 - (-response * step).exp();
            state.visual_zoom += gap * alpha;
            remaining -= step;
        }
    }
    ZoomAnimationStep {
        visual_zoom: state.visual_zoom,
        settled: settled || (state.target_zoom - state.visual_zoom).abs() < 0.001,
    }
}

pub fn commit_rendered_zoom(state: &mut HostZoomState, rendered_zoom: f32) {
    let zoom = if rendered_zoom.is_finite() && rendered_zoom > 0.0 {
        rendered_zoom
    } else {
        1.0
    };
    state.last_rendered_zoom = zoom;
    state.visual_zoom = sanitize_positive(state.visual_zoom, state.target_zoom);
    if preview_is_settled(state.target_zoom, state.visual_zoom) {
        state.visual_zoom = state.target_zoom;
    }
    // NOTE: no animation-clock reset here. Resetting last_animation_timestamp
    // on every render completion used to force the next advance through the
    // "first frame" dt=1/60 default while the real frame gap was longer — a
    // systematic under-advance that only surfaced once renders complete every
    // knock (2026-10-07: the configured 20/s tail delivered ~13/s). With
    // sub-stepped exact integration any real dt is handled correctly.
}

pub fn build_zoom_preview_frame<F>(
    request: &FramePlanRequest,
    state: &mut HostZoomState,
    build_frame_plan: F,
) -> ZoomPreviewFrame
where
    F: Fn(&FramePlanRequest, &mut HostZoomState) -> FramePlanResult,
{
    let step = advance_zoom_animation_state(state, Some(request.timestamp_ms));
    let rendered_base_zoom = if state.last_rendered_zoom > 0.0 {
        state.last_rendered_zoom
    } else {
        1.0
    };
    let mut frame_request = request.clone();
    frame_request.display_zoom = step.visual_zoom.max(0.1);
    let frame_plan = build_frame_plan(&frame_request, state);
    let current_layout = state.visual_layout.as_ref();
    let preview_present = resolve_preview_present_plan(
        current_layout
            .map(|layout| layout.content_left)
            .unwrap_or(frame_plan.content_left),
        current_layout
            .map(|layout| layout.content_top)
            .unwrap_or(frame_plan.content_top),
        request.scroll_left.max(0.0),
        request.scroll_top.max(0.0),
        frame_plan.content_left,
        frame_plan.content_top,
        frame_plan.scroll_left,
        frame_plan.scroll_top,
        1.0, // No CSS scaling — css_scale is always 1.0
    );
    ZoomPreviewFrame {
        settled: step.settled,
        visual_zoom: step.visual_zoom,
        rendered_base_zoom,
        preview_present,
        frame_plan,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::render::plan_builder::compute_viewport_layout_result;
    use crate::render::zoom::state::HostZoomState;

    fn make_state(initial_zoom: f32) -> HostZoomState {
        HostZoomState {
            target_zoom: initial_zoom,
            visual_zoom: initial_zoom,
            last_rendered_zoom: initial_zoom,
            ..Default::default()
        }
    }

    // Postmortem 2026-10-05 (cadence, HANDOFF #0): the 9/s tail band crawled
    // the last ≤0.15 zoom for ~550ms — the settle render landed ~860ms after
    // the last wheel, the dominant part of the "缩放速度慢" feel. The tail
    // band must converge within ~30 frames (~0.5s) at 60fps.
    #[test]
    fn tail_ease_band_converges_within_30_frames() {
        let mut state = make_state(1.0);
        state.target_zoom = 1.14; // stays inside the ≤0.15 tail band
        state.visual_zoom = 1.0;
        state.last_animation_timestamp_ms = 0.0;

        let mut settled_at: Option<usize> = None;
        for i in 0..60 {
            let ts = 1000.0 + (i as f64) * 16.67;
            let step = advance_zoom_animation_state(&mut state, Some(ts));
            if step.settled || (state.target_zoom - state.visual_zoom).abs() < 0.001 {
                settled_at = Some(i);
                break;
            }
        }
        let frames = settled_at.expect("tail band must converge");
        assert!(frames <= 30, "tail converged in {frames} frames (> 30)");
    }

    /// The 2026-10-07 dt-clamp finding: at ~17fps the old single-step advance
    /// with dt clamped to 1/24 delivered only ~14/s of the configured 20/s.
    /// Sub-stepped integration must deliver the configured pace in WALL CLOCK
    /// regardless of frame rate: converging the tail band (0.15) at 60ms
    /// frames must take ~250ms of wall clock, not the clamped ~430ms.
    #[test]
    fn slow_frames_still_deliver_configured_tail_pace() {
        let mut state = make_state(1.0);
        state.target_zoom = 1.15; // enters the ≤0.15 tail band immediately
        state.visual_zoom = 1.0;
        state.last_animation_timestamp_ms = 0.0;

        let mut settled_at_ms: Option<f64> = None;
        for i in 0..60 {
            let ts = 1000.0 + (i as f64) * 60.0; // ~17fps frames
            let step = advance_zoom_animation_state(&mut state, Some(ts));
            if step.settled || (state.target_zoom - state.visual_zoom).abs() < 0.001 {
                settled_at_ms = Some(ts - 1000.0);
                break;
            }
        }
        let ms = settled_at_ms.expect("tail band must converge at 17fps");
        assert!(
            ms <= 320.0,
            "20/s tail band took {ms}ms wall clock at 17fps (dt-clamp regression?)"
        );
    }

    /// Large single frames must advance the exact exponential amount (sub-
    /// stepped), not a clamped under-advance: one 240ms frame in the tail
    /// band lands within 1% of the closed-form exp(−20·0.24) solution.
    #[test]
    fn large_dt_advances_exact_exponential() {
        let mut state = make_state(1.0);
        state.target_zoom = 1.15;
        state.visual_zoom = 1.0;
        state.last_animation_timestamp_ms = 1000.0; // prime: dt = 240ms

        let step = advance_zoom_animation_state(&mut state, Some(1240.0));
        assert!(!step.settled);
        let expected = 1.0 + 0.15 * (1.0 - (-20.0_f32 * 0.24).exp());
        assert!(
            (state.visual_zoom - expected).abs() < 0.002,
            "visual {} != exact exponential {}",
            state.visual_zoom,
            expected
        );
    }

    #[test]
    fn tdd_full_raf_lifecycle_settles_and_stops() {
        let mut state = make_state(1.0);
        state.target_zoom = 1.5;
        state.last_animation_timestamp_ms = 0.0;

        let mut ticks = 0;
        let mut drawing_delay_active = false;
        let mut drawing_delay_started_at = 0.0_f64;
        const SETTLE_DRAWING_DELAY_MS: f64 = 50.0;
        let mut settle_fired = false;

        for i in 0..600 {
            let ts = 1000.0 + (i as f64) * 16.67;
            ticks += 1;
            let step = advance_zoom_animation_state(&mut state, Some(ts));

            if step.settled {
                if !drawing_delay_active {
                    drawing_delay_active = true;
                    drawing_delay_started_at = ts;
                } else if ts - drawing_delay_started_at >= SETTLE_DRAWING_DELAY_MS {
                    settle_fired = true;
                    break;
                }
            }
        }

        assert!(
            settle_fired,
            "loop should stop after settle + drawing delay; ran {} ticks",
            ticks
        );
        assert!(
            (state.visual_zoom - 1.5).abs() < 0.001,
            "visual_zoom must reach target: {}",
            state.visual_zoom
        );
        assert!(
            ticks >= 3,
            "drawing delay requires multiple settled ticks: {}",
            ticks
        );
    }

    #[test]
    fn tdd_second_gesture_after_settle_animates_again() {
        let mut state = make_state(1.0);
        state.target_zoom = 1.5;
        state.last_animation_timestamp_ms = 0.0;
        for i in 0..600 {
            let ts = 1000.0 + (i as f64) * 16.67;
            let step = advance_zoom_animation_state(&mut state, Some(ts));
            if step.settled {
                let final_zoom = state.visual_zoom;
                commit_rendered_zoom(&mut state, final_zoom);
                break;
            }
        }
        assert!(
            (state.visual_zoom - 1.5).abs() < 0.001,
            "first gesture must complete"
        );
        assert!(
            (state.last_rendered_zoom - 1.5).abs() < 0.001,
            "last_rendered must track settled zoom"
        );

        state.target_zoom = 2.25;
        state.last_animation_timestamp_ms = 0.0;
        let mut settled_second = false;
        for i in 0..600 {
            let ts = 2000.0 + (i as f64) * 16.67;
            let step = advance_zoom_animation_state(&mut state, Some(ts));
            if step.settled {
                settled_second = true;
                break;
            }
        }
        assert!(settled_second, "second gesture must also settle");
        assert!(
            (state.visual_zoom - 2.25).abs() < 0.001,
            "second gesture must reach new target"
        );
    }

    #[test]
    fn tdd_wheel_request_changes_target_zoom() {
        let state = make_state(1.0);
        let request = WheelZoomRequest {
            delta_y: -100.0,
            viewport_x: 400.0,
            viewport_y: 300.0,
            viewport_width: 800.0,
            viewport_height: 600.0,
            page_width: 595.0,
            page_height: 842.0,
            anchor_page_x: None,
            anchor_page_y: None,
            page_ratio_x: None,
            page_ratio_y: None,
            scroll_left: 0.0,
            scroll_top: 0.0,
            content_width: 595.0,
            content_height: 842.0,
            target_zoom: 1.0,
            min_zoom: 0.1,
            max_zoom: 30.0,
        };

        let result = resolve_wheel_zoom_request(&request, state.visual_layout.as_ref());

        assert!(
            result.target_zoom > 1.0,
            "scroll-up should zoom in: {}",
            result.target_zoom
        );
        assert!(
            result.target_zoom < 2.0,
            "single scroll should not overshoot: {}",
            result.target_zoom
        );
    }

    #[test]
    fn tdd_rapid_wheel_events_accumulate() {
        let mut state = make_state(1.0);
        for i in 0..5 {
            let request = WheelZoomRequest {
                delta_y: -80.0,
                viewport_x: 400.0,
                viewport_y: 300.0,
                viewport_width: 800.0,
                viewport_height: 600.0,
                page_width: 595.0,
                page_height: 842.0,
                anchor_page_x: None,
                anchor_page_y: None,
                page_ratio_x: None,
                page_ratio_y: None,
                scroll_left: 0.0,
                scroll_top: 0.0,
                content_width: 595.0 * state.visual_zoom,
                content_height: 842.0 * state.visual_zoom,
                target_zoom: state.target_zoom,
                min_zoom: 0.1,
                max_zoom: 30.0,
            };
            let result = resolve_wheel_zoom_request(&request, state.visual_layout.as_ref());
            state.target_zoom = result.target_zoom;
            state.last_animation_timestamp_ms = 0.0;
            let ts = 1000.0 + (i as f64) * 16.67;
            let _step = advance_zoom_animation_state(&mut state, Some(ts));
        }
        assert!(
            state.target_zoom > 1.3,
            "5 zoom-in events should produce target >> 1.0: {}",
            state.target_zoom
        );
        assert!(
            state.visual_zoom > 1.0,
            "visual_zoom should have advanced past 1.0: {}",
            state.visual_zoom
        );
    }

    #[test]
    fn tdd_animation_settles_after_enough_ticks() {
        let mut state = make_state(1.0);
        state.target_zoom = 1.5;
        state.last_animation_timestamp_ms = 0.0;
        let mut settled_at = None;
        for i in 0..300 {
            let ts = 1000.0 + (i as f64) * 16.67;
            let step = advance_zoom_animation_state(&mut state, Some(ts));
            if step.settled && settled_at.is_none() {
                settled_at = Some(i);
            }
        }
        assert!(
            settled_at.is_some(),
            "animation should settle within 300 ticks"
        );
        assert!(
            settled_at.unwrap() < 200,
            "animation should settle quickly: {}",
            settled_at.unwrap()
        );
        assert!(
            (state.visual_zoom - 1.5).abs() < 0.001,
            "visual_zoom should equal target: {}",
            state.visual_zoom
        );
    }

    #[test]
    fn tdd_zoom_out_works() {
        let state = make_state(2.0);
        let request = WheelZoomRequest {
            delta_y: 100.0,
            viewport_x: 400.0,
            viewport_y: 300.0,
            viewport_width: 800.0,
            viewport_height: 600.0,
            page_width: 595.0,
            page_height: 842.0,
            anchor_page_x: None,
            anchor_page_y: None,
            page_ratio_x: None,
            page_ratio_y: None,
            scroll_left: 0.0,
            scroll_top: 0.0,
            content_width: 595.0 * 2.0,
            content_height: 842.0 * 2.0,
            target_zoom: 2.0,
            min_zoom: 0.1,
            max_zoom: 30.0,
        };
        let result = resolve_wheel_zoom_request(&request, state.visual_layout.as_ref());
        assert!(
            result.target_zoom < 2.0,
            "zoom-out should decrease target: {}",
            result.target_zoom
        );
        assert!(
            result.target_zoom > 0.1,
            "zoom-out should not go below min: {}",
            result.target_zoom
        );
    }

    #[test]
    fn tdd_settle_render_zoom_source_matches_resolved_target() {
        let mut state = make_state(1.0);
        let request = WheelZoomRequest {
            delta_y: -100.0,
            viewport_x: 400.0,
            viewport_y: 300.0,
            viewport_width: 800.0,
            viewport_height: 600.0,
            page_width: 595.0,
            page_height: 842.0,
            anchor_page_x: None,
            anchor_page_y: None,
            page_ratio_x: None,
            page_ratio_y: None,
            scroll_left: 0.0,
            scroll_top: 0.0,
            content_width: 595.0,
            content_height: 842.0,
            target_zoom: 1.0,
            min_zoom: 0.1,
            max_zoom: 30.0,
        };
        let result = resolve_wheel_zoom_request(&request, state.visual_layout.as_ref());
        state.target_zoom = result.target_zoom;
        state.last_animation_timestamp_ms = 0.0;
        let session_current_zoom = state.target_zoom;

        for i in 0..600 {
            let ts = 1000.0 + (i as f64) * 16.67;
            let step = advance_zoom_animation_state(&mut state, Some(ts));
            if step.settled {
                let settled_zoom = state.visual_zoom;
                commit_rendered_zoom(&mut state, settled_zoom);
                break;
            }
        }
        assert!(
            (session_current_zoom - state.visual_zoom).abs() < 0.001,
            "session zoom ({}) must equal settled visual zoom ({})",
            session_current_zoom,
            state.visual_zoom
        );
        assert!(
            session_current_zoom > 1.05,
            "session zoom must move past pre-gesture value: {}",
            session_current_zoom
        );
    }

    #[test]
    fn viewport_layout_centers_at_all_zoom_levels() {
        // When display > viewport: content_left clamps to 0 (not negative),
        // host expands to display size.
        let result = compute_viewport_layout_result(1000.0, 1200.0, 800.0, 900.0);
        assert!(
            (result.content_left - 0.0).abs() < 0.001,
            "content_left must not go negative: {}",
            result.content_left
        );
        assert!(
            (result.content_top - 0.0).abs() < 0.001,
            "content_top must not go negative: {}",
            result.content_top
        );
        assert!((result.host_width - 1000.0).abs() < 0.001);
        assert!((result.host_height - 1200.0).abs() < 0.001);
    }

    #[test]
    fn viewport_layout_centers_when_display_smaller_than_viewport() {
        // When display < viewport, content is centered.
        let result = compute_viewport_layout_result(595.0, 842.0, 800.0, 900.0);
        assert!((result.content_left - (800.0 - 595.0) * 0.5).abs() < 0.001);
        assert!((result.content_top - (900.0 - 842.0) * 0.5).abs() < 0.001);
    }

    /// CRITICAL: Verify content_left continuity across the display==viewport
    /// boundary. content_left must change smoothly (not jump) as display_width
    /// crosses viewport_width.
    #[test]
    fn content_left_continuous_across_viewport_boundary() {
        let viewport_w = 800.0;
        let viewport_h = 600.0;

        // Sweep display_width from below to above viewport_width
        let mut prev_left: Option<f32> = None;
        for i in 0..100 {
            let display_w = 750.0 + (i as f32) * 1.0; // 750 to 850, crossing 800
            let display_h = 562.5 + (i as f32) * 0.75; // maintain aspect ratio
            let result =
                compute_viewport_layout_result(display_w, display_h, viewport_w, viewport_h);
            if let Some(prev) = prev_left {
                let delta = (result.content_left - prev).abs();
                assert!(
                    delta < 0.6, // max change per 1px step
                    "JUMP in content_left at display_w={}: prev={} curr={} delta={}",
                    display_w,
                    prev,
                    result.content_left,
                    delta
                );
            }
            prev_left = Some(result.content_left);
        }
    }

    /// Cursor-anchored zoom: the page point under the cursor must stay at the
    /// same viewport position after the zoom change.
    #[test]
    fn anchor_keeps_cursor_page_point_fixed() {
        let viewport_w = 1000.0;
        let page_w = 600.0;
        let old_zoom = 1.0;
        let new_zoom = 2.0;
        // Page at old zoom is 600 wide, centered in 1000 → content_left = 200.
        // (display 600 <= viewport 1000 → centered: (1000-600)/2 = 200.)
        let old_left = 200.0;
        let cursor = 300.0; // 100px into the page at old zoom → page coord 100
        let display_w = page_w * new_zoom; // 1200 > viewport → anchor active
        let new_left =
            anchor_content_offset(cursor, old_left, old_zoom, new_zoom, display_w, viewport_w);

        // Page coord under cursor before: (300 - 200) / 1 = 100
        // After: (300 - new_left) / 2 should equal 100 → new_left = 100.
        let page_coord_after = (cursor - new_left) / new_zoom;
        assert!(
            (page_coord_after - 100.0).abs() < 0.01,
            "cursor page point drifted: {page_coord_after} (content_left={new_left})"
        );
    }

    #[test]
    fn anchor_falls_back_to_centered_when_page_smaller_than_viewport() {
        let viewport_w = 1000.0;
        let display_w = 400.0; // smaller than viewport
        let left = anchor_content_offset(500.0, 300.0, 1.0, 0.5, display_w, viewport_w);
        assert!(
            (left - 300.0).abs() < 0.01,
            "expected centered offset 300, got {left}"
        );
    }

    #[test]
    fn anchor_clamps_to_scrollable_range() {
        let viewport_w = 800.0;
        let display_w = 1600.0; // scrollable range 0..800
                                // Cursor far left would want negative content_left → clamp to 0.
        let left = anchor_content_offset(10.0, 0.0, 1.0, 0.5, display_w, viewport_w);
        assert!(
            (0.0..=viewport_w).contains(&left),
            "content_left out of range: {left}"
        );
        // Cursor far right would want > max → clamp to 800.
        let right = anchor_content_offset(790.0, 0.0, 1.0, 0.5, display_w, viewport_w);
        assert!(
            (0.0..=viewport_w).contains(&right),
            "content_left out of range: {right}"
        );
    }

    #[test]
    fn anchor_layout_compensates_with_scroll_when_clamped() {
        // Page 600 at old_zoom=1 fills 600 in a 1000 viewport → centered at 200.
        // Cursor at viewport x=100 → page coord = (100-200)/1 = -100 (off-page,
        // clamped to 0). Zoom to 3.0: display=1800, viewport=1000.
        // Desired origin = 100 - 0*3 = 100, but content_left must be in [0,800].
        // content_left=100, scroll_left=0 → cursor page point preserved.
        let viewport_w = 1000.0;
        let old_left = 200.0;
        let old_scroll = 0.0;
        let old_zoom = 1.0;
        let new_zoom = 3.0;
        let display_w = 600.0 * new_zoom; // 1800
        let cursor = 100.0;
        let (left, scroll) =
            anchor_layout(cursor, old_left, old_scroll, old_zoom, new_zoom, display_w, viewport_w);
        let page_coord_after = (cursor - left + scroll) / new_zoom;
        assert!(
            (page_coord_after - 0.0).abs() < 0.01,
            "cursor page point drifted: {page_coord_after} (left={left}, scroll={scroll})"
        );
        assert!(
            left >= 0.0 && (left + (display_w - viewport_w)).is_finite(),
            "content_left out of range"
        );

        // Second scenario: cursor near the right edge → desired_origin < 0,
        // content_left clamped to 0 and scroll_left absorbs the remainder.
        let cursor_far = 900.0; // near right edge of 1000 viewport
        let (left2, scroll2) = anchor_layout(
            cursor_far,
            old_left,
            old_scroll,
            old_zoom,
            new_zoom,
            display_w,
            viewport_w,
        );
        // Page coord under cursor before: (900-200)/1 = 700, clamped to page_max=600.
        // Desired origin = 900 - 600*3 = -900. content_left clamped to 0.
        // scroll_left = 0 - (-900) = 900 → cursor's page point now at
        // (900 - 0 + 900)/3 = 600 ✓
        let page_coord_after_far = (cursor_far - left2 + scroll2) / new_zoom;
        assert!(
            (page_coord_after_far - 600.0).abs() < 0.01,
            "cursor page point drifted at far cursor: {page_coord_after_far} (left={left2}, scroll={scroll2})"
        );
        assert!(scroll2 > 0.0, "expected positive scroll_left when origin clamped, got {scroll2}");
    }

    #[test]
    fn wheel_request_with_visual_layout_produces_anchor_offset() {
        // Zoom-out from 2.0 to 1.5 with the cursor inside a scrolled page.
        // delta_y = 332 → factor 2^(-332/800) = 0.75 → 2.0 * 0.75 = 1.5.
        let request = WheelZoomRequest {
            delta_y: 332.0,
            viewport_x: 300.0,
            viewport_y: 250.0,
            viewport_width: 500.0,
            viewport_height: 800.0,
            page_width: 600.0,
            page_height: 600.0,
            anchor_page_x: None,
            anchor_page_y: None,
            page_ratio_x: None,
            page_ratio_y: None,
            scroll_left: 0.0,
            scroll_top: 0.0,
            content_width: 1200.0,
            content_height: 1200.0,
            target_zoom: 2.0,
            min_zoom: 0.1,
            max_zoom: 30.0,
        };
        let prior = VisualLayoutState {
            display_zoom: 2.0,
            content_left: 200.0,
            content_top: 0.0,
        };
        let result = resolve_wheel_zoom_request(&request, Some(&prior));
        assert!(
            (result.target_zoom - 1.5).abs() < 0.01,
            "expected 1.5, got {}",
            result.target_zoom
        );
        // Page point under cursor before: (300 - 200) / 2 = 50 → after:
        // 300 - 50 * 1.5 = 225. Centered fallback would be 0 (page > viewport).
        let centered = centered_offset(600.0 * result.target_zoom, 500.0);
        assert!(
            (result.anchor_content_left - 225.0).abs() < 0.5,
            "expected anchored offset 225, got {} (centered {})",
            result.anchor_content_left,
            centered
        );
    }

    #[test]
    fn wheel_request_without_visual_layout_falls_back_to_centered() {
        let request = WheelZoomRequest {
            delta_y: -100.0,
            viewport_x: 300.0,
            viewport_y: 150.0,
            viewport_width: 1000.0,
            viewport_height: 800.0,
            page_width: 600.0,
            page_height: 600.0,
            anchor_page_x: None,
            anchor_page_y: None,
            page_ratio_x: None,
            page_ratio_y: None,
            scroll_left: 0.0,
            scroll_top: 0.0,
            content_width: 600.0,
            content_height: 600.0,
            target_zoom: 1.0,
            min_zoom: 0.1,
            max_zoom: 30.0,
        };
        let result = resolve_wheel_zoom_request(&request, None);
        let expected = centered_offset(600.0 * result.target_zoom, 1000.0);
        assert!(
            (result.anchor_content_left - expected).abs() < 0.01,
            "expected centered {expected}, got {}",
            result.anchor_content_left
        );
    }
}

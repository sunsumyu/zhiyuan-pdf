// Re-export pure data structures and functions from core.
pub use pdf_viewer_core::render::plan_builder::*;

use pdf_viewer_core::common::sanitize::sanitize_positive;
use pdf_viewer_core::render::present_plan::{preview_is_settled, quantize_cache_zoom, resolve_present_policy};
use pdf_viewer_core::render::layer_cache::{
    build_base_cache_key, build_detail_cache_key, detail_tile_render_zoom,
    find_reusable_base_layer, find_reusable_detail_tile, reusable_base_layer_is_displayed,
    BaseLayerCacheEntry, DetailTileCacheEntry, HostFrameCacheState, HostPresentState,
};
use crate::viewer::viewer_store::HostViewerSession;
use crate::zoom::zoom_store::HostZoomState;

pub fn build_frame_plan_result(
    request: &FramePlanRequest,
    zoom_state: &mut HostZoomState,
    viewer_session: &HostViewerSession,
    present_state: &HostPresentState,
    render_scene_key: &str,
    frame_cache: &HostFrameCacheState,
) -> FramePlanResult {
    // Head phase (ADR-0044): request → render_reason / stable frame / DPR
    // pixel budget / resolved render zooms. Extracted so the four named
    // responsibilities no longer sit inline in the 300-line orchestrator.
    let RenderInputs {
        render_reason,
        stable_document_frame,
        render,
        ..
    } = resolve_render_inputs(request, zoom_state);
    let display_width = request.page_width.max(1.0) * render.display_zoom.max(0.1);
    let display_height = request.page_height.max(1.0) * render.display_zoom.max(0.1);
    let viewport_width = request.viewport_width.max(0.0);
    let viewport_height = request.viewport_height.max(0.0);

    // Container offset: cursor-anchored when a wheel gesture wrote a matching
    // visual layout (on_wheel_event stores the anchor offset with the target
    // zoom). Falling back to the centered compute keeps non-zoom renders and
    // first-open unchanged, and guarantees the committed frame at settle
    // writes exactly the geometry the wheel path already put on screen.
    let layout = compute_viewport_layout_result(
        display_width,
        display_height,
        viewport_width,
        viewport_height,
    );
    let anchored = if render_reason == "zoom" {
        zoom_state
            .visual_layout
            .as_ref()
            .filter(|visual| (visual.display_zoom - render.display_zoom).abs() < 0.001)
    } else {
        None
    };
    let content_left = anchored
        .map(|visual| visual.content_left)
        .unwrap_or(layout.content_left);
    let content_top = anchored
        .map(|visual| visual.content_top)
        .unwrap_or(layout.content_top);

    if render_reason != "zoom" {
        zoom_state.visual_layout = Some(pdf_viewer_core::render::zoom::state::VisualLayoutState {
            display_zoom: render.display_zoom,
            content_left,
            content_top,
        });
    }
    let (host_width, host_height) = (layout.host_width, layout.host_height);
    let scroll_left = if display_width <= viewport_width { 0.0 } else { request.scroll_left.max(0.0) };
    let scroll_top = if display_height <= viewport_height { 0.0 } else { request.scroll_top.max(0.0) };

    let target_zoom = sanitize_positive(zoom_state.target_zoom, render.display_zoom);
    let visual_zoom = sanitize_positive(zoom_state.visual_zoom, render.display_zoom);
    let preview_settled = preview_is_settled(target_zoom, visual_zoom);

    let base_cache_zoom = quantize_cache_zoom(render.base_render_zoom, false);
    let detail_cache_zoom = quantize_cache_zoom(render.render_zoom, render.use_viewport_tile);
    let (visible_left, visible_top, visible_right, visible_bottom) = compute_visible_content_rect(
        display_width,
        display_height,
        viewport_width,
        viewport_height,
        scroll_left,
        scroll_top,
        content_left,
        content_top,
    );

    let reusable_detail_tile = if render.use_viewport_tile && !stable_document_frame {
        find_reusable_detail_tile(
            present_state,
            render_scene_key,
            detail_cache_zoom,
            render.display_zoom,
            visible_left,
            visible_top,
            visible_right,
            visible_bottom,
            preview_settled,
        )
    } else {
        None
    };

    let reusable_base_layer = find_reusable_base_layer(
        present_state,
        render_scene_key,
        base_cache_zoom,
        preview_settled,
    )
    // ADR-0023: a cached entry only counts if its bitmap actually exists in
    // the TS frame cache. Phantom entries (remembered for zooms whose base was
    // never rendered) used to match at settle, suppress the settle render, and
    // leave the initial-zoom bitmap CSS-upscaled on screen (persistent blur).
    .filter(|layer| frame_cache.stored_base_frame_keys.contains(&layer.key));

    let requires_preview_base_refresh = !preview_settled
        && !render.use_viewport_tile
        && reusable_base_layer
            .as_ref()
            .map(|layer| {
                cache_zoom_ratio_delta(layer.cache_zoom, base_cache_zoom)
                    > PREVIEW_BASE_REFRESH_RATIO
            })
            .unwrap_or(true);

    let effective_base_cache_zoom = if requires_preview_base_refresh {
        base_cache_zoom
    } else {
        reusable_base_layer
            .as_ref()
            .map(|layer| layer.cache_zoom)
            .unwrap_or(base_cache_zoom)
    };
    let effective_detail_cache_zoom = reusable_detail_tile
        .as_ref()
        .map(|tile| tile.cache_zoom)
        .unwrap_or(detail_cache_zoom);

    let tile = if let Some(active_tile) = reusable_detail_tile.as_ref() {
        ViewportTileResult {
            tile_left: active_tile.tile_left,
            tile_top: active_tile.tile_top,
            tile_width: active_tile.tile_width,
            tile_height: active_tile.tile_height,
        }
    } else if render.use_viewport_tile {
        compute_viewport_tile_result(
            display_width,
            display_height,
            viewport_width,
            viewport_height,
            scroll_left,
            scroll_top,
            content_left,
            content_top,
            resolve_tile_overscan(viewport_width, viewport_height, render.display_zoom),
        )
    } else {
        ViewportTileResult {
            tile_left: 0.0,
            tile_top: 0.0,
            tile_width: display_width.max(1.0),
            tile_height: display_height.max(1.0),
        }
    };

    // Only a hit on the layer already on screen spares the settle render. A
    // recent-but-inactive hit must still schedule a frame: the TS frame-cache
    // path presents it cheaply, otherwise the previous zoom's bitmap stays
    // scaled by the frozen preview ratio (persistent blur after zoom).
    let has_displayed_base_layer = reusable_base_layer_is_displayed(
        reusable_base_layer.as_ref(),
        present_state.active_base_layer.as_ref(),
    );
    let present_policy = resolve_present_policy(
        target_zoom,
        visual_zoom,
        render.use_viewport_tile,
        has_displayed_base_layer,
        reusable_detail_tile.is_some(),
    );

    let render_base_layer = if stable_document_frame {
        true
    } else {
        present_policy.render_base_layer || requires_preview_base_refresh
    };
    let allow_render_during_preview = if stable_document_frame {
        false
    } else {
        present_policy.allow_render_during_preview || requires_preview_base_refresh
    };
    let prefer_progressive_base = if stable_document_frame {
        false
    } else {
        present_policy.prefer_progressive_base || requires_preview_base_refresh
    };
    let show_detail_overlay = if stable_document_frame {
        false
    } else {
        present_policy.show_detail_overlay
    };
    let reuse_active_base_layer = if stable_document_frame {
        false
    } else {
        present_policy.reuse_active_base_layer
    };
    let reuse_active_detail_tile = if stable_document_frame {
        false
    } else {
        present_policy.reuse_active_detail_tile
    };
    let render_detail_layer = if stable_document_frame {
        false
    } else {
        present_policy.render_detail_layer
    };
    let prefer_progressive_detail = if stable_document_frame {
        false
    } else {
        present_policy.prefer_progressive_detail
    };

    // Tail phase (ADR-0044): resolved state → the two frame-cache keys. A
    // reusable layer/tile keeps the key it was painted under; otherwise the
    // key is rebuilt from the session + scene + effective cache zoom.
    let session_path = viewer_session
        .path
        .clone()
        .unwrap_or_else(|| "__unknown__".to_string());
    let (base_cache_key, detail_cache_key) = resolve_cache_keys(CacheKeyInputs {
        session_path: &session_path,
        session_page: viewer_session.current_page,
        render_scene_key,
        device_pixel_ratio: request.device_pixel_ratio,
        requires_preview_base_refresh,
        effective_base_cache_zoom,
        effective_detail_cache_zoom,
        reusable_base_layer: reusable_base_layer.as_ref(),
        reusable_detail_tile: reusable_detail_tile.as_ref(),
        tile: &tile,
    });

    // The bitmap this plan presents: a reused tile keeps the zoom it was
    // actually painted at; a fresh render paints at render_zoom (exact visual
    // on the direct-render path). Reuse chains preserve the original raw zoom.
    let effective_detail_render_zoom = reusable_detail_tile
        .as_ref()
        .map(detail_tile_render_zoom)
        .unwrap_or(render.render_zoom);

    FramePlanResult {
        render_scene_key: render_scene_key.to_string(),
        prepare_visible_layout: should_prepare_layout(&render_reason),
        render_reason,
        display_zoom: render.display_zoom,
        render_zoom: render.render_zoom,
        base_render_zoom: render.base_render_zoom,
        base_cache_zoom: effective_base_cache_zoom,
        detail_cache_zoom: effective_detail_cache_zoom,
        detail_render_zoom: effective_detail_render_zoom,
        base_cache_key,
        detail_cache_key,
        css_scale: render.css_scale,
        use_viewport_tile: render.use_viewport_tile,
        preview_settled: present_policy.preview_settled,
        allow_render_during_preview,
        show_detail_overlay,
        reuse_active_base_layer,
        render_base_layer,
        prefer_progressive_base,
        reuse_active_detail_tile,
        render_detail_layer,
        prefer_progressive_detail,
        display_width,
        display_height,
        host_width,
        host_height,
        content_left,
        content_top,
        scroll_left,
        scroll_top,
        tile_left: tile.tile_left,
        tile_top: tile.tile_top,
        tile_width: tile.tile_width,
        tile_height: tile.tile_height,
    }
}

/// ADR-0044: the head-phase products of a frame plan — everything derived
/// from the request + live zoom state before any geometry or cache lookup.
pub(crate) struct RenderInputs {
    /// Normalized render reason ("default" when the request left it blank).
    pub render_reason: String,
    /// ADR-0001/0013: `editorVisibility` / `documentMutation` force a full,
    /// synchronous document-frame render; zoom/scroll reasons do not.
    pub stable_document_frame: bool,
    /// The resolved render zooms (display/render/base + viewport-tile flag).
    /// The DPR pixel budget is folded in here as the viewport-tile flip.
    pub render: RenderZoomResult,
}

/// Head phase (ADR-0044): normalize the render reason, decide whether this is
/// a stable document frame, derive the DPR-aware pixel budget, and resolve the
/// render zooms. Pure — reads `zoom_state`, never writes it (ADR-0019).
pub(crate) fn resolve_render_inputs(
    request: &FramePlanRequest,
    zoom_state: &HostZoomState,
) -> RenderInputs {
    // ADR-0013: peek/schedule/followUp each build a plan per render, so an
    // unconditional log here fires several times per wheel step. Page-size
    // changes belong to the document-open/page-turn events, not this path.
    let render_reason = if request.render_reason.trim().is_empty() {
        "default".to_string()
    } else {
        request.render_reason.clone()
    };
    let stable_document_frame = is_stable_document_frame(&render_reason);
    // ADR-0012: the reknock dispatches at `visual_zoom` while the animation
    // keeps moving, so by plan-build time `preview_settled` may already be
    // true and cannot distinguish "mid-gesture refresh" from "final render".
    // The request's captured display_zoom vs the live target can: they differ
    // while the gesture is still running, and are equal at the final render.
    let gesture_refresh = {
        use pdf_viewer_core::render::zoom::animation::ZOOM_SETTLED_THRESHOLD;
        let live_target = sanitize_positive(zoom_state.target_zoom, request.display_zoom);
        (request.display_zoom - live_target).abs() > ZOOM_SETTLED_THRESHOLD
    };
    // ADR-0016: cost budget for the full-page base bitmap. Two viewports'
    // worth of device pixels is the empirical ceiling — the visible region is
    // covered at native resolution by the detail tile anyway, so the base only
    // needs to stay cheap to allocate and copy. Derived here (not in TS) so the
    // budget adapts to screen size and DPR with no bridge change.
    let dpr = if request.device_pixel_ratio.is_finite() && request.device_pixel_ratio > 0.0 {
        request.device_pixel_ratio
    } else {
        1.0
    };
    let viewport_px = request.viewport_width.max(0.0)
        * request.viewport_height.max(0.0)
        * dpr
        * dpr;
    let max_render_pixels = (viewport_px * 2.0).max(1_000_000.0);
    let render = resolve_render_zoom_result(&RenderZoomRequest {
        display_zoom: request.display_zoom,
        page_width: request.page_width,
        page_height: request.page_height,
        device_pixel_ratio: request.device_pixel_ratio,
        max_zoom: request.max_zoom,
        max_canvas_dim: request.max_canvas_dim,
        prefer_viewport_tile: gesture_refresh,
        max_render_pixels,
    });
    RenderInputs {
        render_reason,
        stable_document_frame,
        render,
    }
}

/// ADR-0044: the tail-phase inputs to cache-key resolution — the resolved
/// session/scene identity, the effective cache zooms, and any reusable
/// layer/tile the frame will present.
pub(crate) struct CacheKeyInputs<'a> {
    pub session_path: &'a str,
    pub session_page: u16,
    pub render_scene_key: &'a str,
    pub device_pixel_ratio: f32,
    /// ADR-0023: when the preview base must refresh, the reusable key is stale
    /// (its bitmap is being replaced) and the key is rebuilt.
    pub requires_preview_base_refresh: bool,
    pub effective_base_cache_zoom: f32,
    pub effective_detail_cache_zoom: f32,
    pub reusable_base_layer: Option<&'a BaseLayerCacheEntry>,
    pub reusable_detail_tile: Option<&'a DetailTileCacheEntry>,
    pub tile: &'a ViewportTileResult,
}

/// Tail phase (ADR-0044): resolve the base and detail frame-cache keys. A
/// reusable layer/tile keeps the key it was painted under; otherwise the key
/// is rebuilt from the session + scene + effective cache zoom.
pub(crate) fn resolve_cache_keys(inputs: CacheKeyInputs<'_>) -> (String, String) {
    let CacheKeyInputs {
        session_path,
        session_page,
        render_scene_key,
        device_pixel_ratio,
        requires_preview_base_refresh,
        effective_base_cache_zoom,
        effective_detail_cache_zoom,
        reusable_base_layer,
        reusable_detail_tile,
        tile,
    } = inputs;
    let base_cache_key = if requires_preview_base_refresh {
        build_base_cache_key(
            session_path,
            session_page,
            render_scene_key,
            effective_base_cache_zoom,
            device_pixel_ratio,
        )
    } else {
        reusable_base_layer
            .map(|layer| layer.key.clone())
            .unwrap_or_else(|| {
                build_base_cache_key(
                    session_path,
                    session_page,
                    render_scene_key,
                    effective_base_cache_zoom,
                    device_pixel_ratio,
                )
            })
    };
    let detail_cache_key = reusable_detail_tile
        .map(|tile| tile.key.clone())
        .unwrap_or_else(|| {
            build_detail_cache_key(
                session_path,
                session_page,
                render_scene_key,
                effective_detail_cache_zoom,
                device_pixel_ratio,
                tile.tile_left,
                tile.tile_top,
                tile.tile_width,
                tile.tile_height,
            )
        });
    (base_cache_key, detail_cache_key)
}

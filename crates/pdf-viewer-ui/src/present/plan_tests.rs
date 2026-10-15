// ADR-0012 contract tests — a zoom-gesture refresh must render only the
// visible viewport tile, not the full page.
//
// Measured root cause (zoom_p2_probe, 2026-10-01): every wheel step knocked a
// full-page reknock render whose stage bitmap reached 3920×5546 (≈21.7M px),
// blocking the main thread 100–126ms per step and starving the tile stream
// (queue 15 / ready 0). The viewport-tile path exists and is proven at
// display_zoom > safe_render_zoom (9.73× here); the decision just never
// considered that a mid-gesture refresh only needs the viewport.

use crate::present::plan_builder::FramePlanRequest;
use crate::present::present_store::build_frame_plan_result;
use crate::zoom::zoom_store;

fn request(display_zoom: f32) -> FramePlanRequest {
    FramePlanRequest {
        display_zoom,
        render_reason: "zoom".to_string(),
        page_width: 595.0,
        page_height: 842.0,
        viewport_width: 1200.0,
        viewport_height: 800.0,
        scroll_left: 0.0,
        scroll_top: 0.0,
        device_pixel_ratio: 1.25,
        max_zoom: 30.0,
        max_canvas_dim: 10240.0,
        timestamp_ms: 0.0,
        force_static_render_scale: None,
    }
}

fn reset_zoom(target: f32, visual: f32) {
    zoom_store::with_zoom_state_mut(|state| {
        state.target_zoom = target;
        state.visual_zoom = visual;
    });
}

/// A mid-gesture refresh (the reknock captured display_zoom 2.30 while the
/// animation has already moved target to 2.50) must take the viewport-tile
/// path: full-page stage bitmaps are O(page × zoom²) main-thread cost.
#[wasm_bindgen_test::wasm_bindgen_test]
fn gesture_refresh_renders_viewport_tile_not_full_page() {
    reset_zoom(2.5, 2.42);
    let plan = build_frame_plan_result(&request(2.30));

    assert!(
        plan.use_viewport_tile,
        "a gesture refresh below the canvas-dim limit must still use the viewport tile (ADR-0012), got use_viewport_tile=false"
    );
    assert!(
        !plan.render_base_layer,
        "the full-page base must be reused while the gesture refreshes only the viewport"
    );
    assert!(
        plan.render_detail_layer,
        "the viewport detail tile must be the layer that renders"
    );
    assert!(
        (plan.render_zoom - 2.30).abs() < 0.001,
        "the viewport tile renders at native display zoom, got {}",
        plan.render_zoom
    );
}

/// Far below the canvas-dim limit the criterion must be the ONLY reason the
/// path flips — 1.3× is the range where the video still showed ~120ms stalls.
#[wasm_bindgen_test::wasm_bindgen_test]
fn low_zoom_gesture_refresh_also_uses_viewport_tile() {
    reset_zoom(1.5, 1.45);
    let plan = build_frame_plan_result(&request(1.30));

    assert!(
        plan.use_viewport_tile,
        "a low-zoom gesture refresh must not re-render the full page either"
    );
}

/// ADR-0016 moves the settle boundary from the 10240px memory guard (9.73×)
/// down to the viewport pixel budget. Below the budget the settle render is
/// unchanged: full-page base, sharp.
#[wasm_bindgen_test::wasm_bindgen_test]
fn settle_render_within_pixel_budget_keeps_full_page() {
    // viewport 1200×800@1.25 → 1.5M px; budget = 2× = 3M px; the page is
    // 595×842@1.25 ≈ 0.78M px per zoom unit → budget_zoom ≈ 1.96.
    reset_zoom(1.5, 1.5);
    let plan = build_frame_plan_result(&request(1.5));

    assert!(
        !plan.use_viewport_tile,
        "1.5× (≈0.78M px·1.5² ≈ 1.76M < 3M budget) must keep the full-page path"
    );
    assert!(
        (plan.base_render_zoom - 1.5).abs() < 0.001,
        "within budget the base renders at the full display zoom, got {}",
        plan.base_render_zoom
    );
}

/// ADR-0016: the SETTLE render must also flip to the viewport-tile path once
/// the full-page bitmap exceeds the viewport-relative pixel budget — this is
/// the 190-264ms freeze the user feels when the wheel is released.
#[wasm_bindgen_test::wasm_bindgen_test]
fn settle_render_above_pixel_budget_uses_viewport_tile() {
    reset_zoom(3.0, 3.0);
    let plan = build_frame_plan_result(&request(3.0));

    assert!(
        plan.use_viewport_tile,
        "a settle render whose full-page bitmap exceeds the pixel budget must use the viewport tile (ADR-0016)"
    );
    assert!(
        (plan.render_zoom - 3.0).abs() < 0.001,
        "the detail tile renders at native display zoom, got {}",
        plan.render_zoom
    );
    assert!(
        plan.base_render_zoom < 3.0,
        "the base bitmap must be clamped to the budget, got {}",
        plan.base_render_zoom
    );
    assert!(
        (plan.css_scale - 1.0).abs() < 0.001,
        "the viewport-tile path must not CSS-scale the base (ADR-0004), got {}",
        plan.css_scale
    );
}

// ─── ADR-0023: base cache entries bind to real bitmaps ──────────────────────
// Root cause of the user-visible "zoomed text stays blurry / looks non-vector"
// report: mid-gesture frames remembered base-layer cache entries for zooms
// whose base bitmap was NEVER rendered (phantom entries). At settle those
// entries matched, the settle render was suppressed, and the initial-zoom
// bitmap stayed CSS-upscaled (measured R=0.812, edges 2x softer than native).

use crate::editor::session::render_scene_key;
use pdf_viewer_core::render::layer_cache::{BaseLayerCacheEntry, HostPresentState};
use crate::present::present_store::{
    reset_frame_cache, store_frame_cache_entry, PRESENT_STATE,
};

fn poison_active_base_layer(key: &str, cache_zoom: f32) {
    PRESENT_STATE.with(|state| {
        state.borrow_mut().active_base_layer = Some(BaseLayerCacheEntry {
            key: key.to_string(),
            cache_zoom,
            scene_key: render_scene_key(),
        });
    });
}

fn reset_present_and_frame_cache() {
    PRESENT_STATE.with(|state| {
        *state.borrow_mut() = HostPresentState::default();
    });
    reset_frame_cache();
}

/// A phantom entry (zoom whose base bitmap was never rendered) must NOT
/// suppress the settle render: the plan must demand a fresh base render.
#[wasm_bindgen_test::wasm_bindgen_test]
fn phantom_base_cache_entry_does_not_suppress_settle_render() {
    reset_present_and_frame_cache();
    reset_zoom(1.231, 1.231);
    poison_active_base_layer("doc|0|scene|base|1.2300|1.2500", 1.23);

    let plan = build_frame_plan_result(&request(1.231));

    println!(
        "{{\"seq\":1,\"event\":\"zoom.test.assertion\",\"case_id\":\"Z-PHANTOM-002\",\"method\":\"build_frame_plan_result\",\"actual\":{{\"renderBaseLayer\":{}}},\"outcome\":\"{}\"}}",
        plan.render_base_layer,
        if plan.render_base_layer { "PASS" } else { "FAIL" },
    );
    assert!(
        plan.render_base_layer,
        "a settle whose only cached base has no bitmap in the frame cache must re-render the base"
    );
    assert!(
        !plan.reuse_active_base_layer,
        "a phantom entry must not be reported as reusable"
    );
}

/// Control: when the bitmap for the cached entry REALLY exists in the frame
/// cache, the 2% settle reuse stays in place (no re-render storm).
#[wasm_bindgen_test::wasm_bindgen_test]
fn legitimate_base_reuse_still_works_when_bitmap_exists() {
    reset_present_and_frame_cache();
    reset_zoom(1.231, 1.231);
    poison_active_base_layer("doc|0|scene|base|1.2300|1.2500", 1.23);
    // The bitmap was really rendered and stored by the TS frame-cache path.
    store_frame_cache_entry(false, "doc|0|scene|base|1.2300|1.2500".to_string());

    let plan = build_frame_plan_result(&request(1.231));

    println!(
        "{{\"seq\":1,\"event\":\"zoom.test.assertion\",\"case_id\":\"Z-PHANTOM-003\",\"method\":\"build_frame_plan_result\",\"actual\":{{\"renderBaseLayer\":{}}},\"outcome\":\"{}\"}}",
        plan.render_base_layer,
        if !plan.render_base_layer { "PASS" } else { "FAIL" },
    );
    assert!(
        !plan.render_base_layer,
        "a cached base whose bitmap exists in the frame cache must be reused at settle"
    );
    assert!(
        plan.reuse_active_base_layer,
        "the reuse flag must reflect the legitimate reuse"
    );
}

// ─── ADR-0044: head/tail phase helpers extracted from build_frame_plan_result ─
// The 321-line orchestrator mixed the four concerns the refactoring review
// named. These two helpers own the head (request → RenderInputs: reason
// normalization + gesture/DPR budget + render-zoom resolution) and the tail
// (resolved state → cache keys). The geometry/present-policy middle stays
// inline — it is not one of the named responsibilities.
use crate::present::plan_builder::{
    resolve_cache_keys, resolve_render_inputs, CacheKeyInputs, ViewportTileResult,
};
use crate::zoom::zoom_store::HostZoomState;

/// Head phase: the request → reason/budget/render-zoom derivation must be
/// identical to what the orchestrator inlined before the split.
#[wasm_bindgen_test::wasm_bindgen_test]
fn resolve_render_inputs_derives_reason_budget_and_render_zoom() {
    // target == display → not a gesture refresh → the settle path.
    reset_zoom(2.0, 2.0);
    let state = zoom_store::read_zoom_state();
    let inputs = resolve_render_inputs(&request(2.0), &state);

    assert_eq!(inputs.render_reason, "zoom");
    assert!(!inputs.stable_document_frame);
    assert!((inputs.render.display_zoom - 2.0).abs() < 0.001);
    // The DPR pixel budget is observable as the viewport-tile flip:
    // viewport 1200×800@1.25 → 1.5M px; budget = 2× = 3M px; page
    // 595×842@1.25 ≈ 0.78M px·zoom²; 2.0² ≈ 3.13M > 3M budget → tile.
    assert!(
        inputs.render.use_viewport_tile,
        "2.0× exceeds the 3M px budget → viewport tile"
    );
}

/// An empty/whitespace reason must normalize to "default" (ADR-0013: this path
/// is not the page-size path, but it still must label the frame).
#[wasm_bindgen_test::wasm_bindgen_test]
fn resolve_render_inputs_normalizes_empty_reason() {
    let mut req = request(1.0);
    req.render_reason = "  ".to_string();
    let inputs = resolve_render_inputs(&req, &HostZoomState::default());
    assert_eq!(inputs.render_reason, "default");
    assert!(!inputs.stable_document_frame);
}

/// Tail phase: a reusable base layer's own key wins over a freshly built key,
/// so the settle plan presents the bitmap that is really on screen.
#[wasm_bindgen_test::wasm_bindgen_test]
fn resolve_cache_keys_prefers_reusable_layer_key() {
    let tile = ViewportTileResult {
        tile_left: 10.0,
        tile_top: 20.0,
        tile_width: 1190.0,
        tile_height: 1684.0,
    };
    let reusable_base = BaseLayerCacheEntry {
        key: "doc|0|scene|base|1.2300|1.2500".to_string(),
        cache_zoom: 1.23,
        scene_key: "scene".to_string(),
    };
    let (base_key, detail_key) = resolve_cache_keys(CacheKeyInputs {
        session_path: "doc.pdf",
        session_page: 0,
        render_scene_key: "scene",
        device_pixel_ratio: 1.25,
        requires_preview_base_refresh: false,
        effective_base_cache_zoom: 1.23,
        effective_detail_cache_zoom: 2.0,
        reusable_base_layer: Some(&reusable_base),
        reusable_detail_tile: None,
        tile: &tile,
    });
    assert_eq!(base_key, "doc|0|scene|base|1.2300|1.2500");
    // No reusable tile → the detail key is built from the tile geometry.
    assert!(
        detail_key.starts_with("doc.pdf|0|scene|detail|2.0000|1.2500|10|20|1190|1684"),
        "unexpected detail key: {detail_key}"
    );
}

/// When the preview base must refresh, the key must be rebuilt (never the
/// stale reusable key) so the TS frame cache stores a fresh bitmap.
#[wasm_bindgen_test::wasm_bindgen_test]
fn resolve_cache_keys_rebuilds_base_key_on_preview_refresh() {
    let tile = ViewportTileResult::default();
    let reusable_base = BaseLayerCacheEntry {
        key: "stale|key".to_string(),
        cache_zoom: 1.0,
        scene_key: "scene".to_string(),
    };
    let (base_key, _) = resolve_cache_keys(CacheKeyInputs {
        session_path: "doc.pdf",
        session_page: 0,
        render_scene_key: "scene",
        device_pixel_ratio: 1.25,
        requires_preview_base_refresh: true,
        effective_base_cache_zoom: 1.5,
        effective_detail_cache_zoom: 2.0,
        reusable_base_layer: Some(&reusable_base),
        reusable_detail_tile: None,
        tile: &tile,
    });
    assert_eq!(base_key, "doc.pdf|0|scene|base|1.5000|1.2500");
}

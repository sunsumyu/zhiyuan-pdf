//! Wasm-target pacing test: the sub-stepped ease must deliver its configured
//! tail pace in WALL CLOCK at slow frame rates (17fps), inside the browser
//! runtime — the native test only proves the algorithm, this one proves the
//! shipped wasm binary (2026-10-07 tail forensics).

use crate::zoom::zoom_store::ZOOM_STATE;
use pdf_viewer_core::render::zoom::animation::advance_zoom_animation_state;

#[wasm_bindgen_test::wasm_bindgen_test]
fn tail_pace_delivered_at_17fps_in_wasm() {
    ZOOM_STATE.with(|state| {
        let mut s = state.borrow_mut();
        s.target_zoom = 1.15;
        s.visual_zoom = 1.0;
        s.last_animation_timestamp_ms = 1000.0;
        let mut settled_at_ms: Option<f64> = None;
        for i in 0..40 {
            let ts = 1000.0 + (i as f64) * 60.0;
            let step = advance_zoom_animation_state(&mut s, Some(ts));
            if step.settled || (s.target_zoom - s.visual_zoom).abs() < 0.001 {
                settled_at_ms = Some(ts - 1000.0);
                break;
            }
        }
        let ms = settled_at_ms.expect("tail must converge in wasm at 17fps");
        assert!(ms <= 320.0, "wasm tail took {ms}ms wall clock at 17fps");
    });
}

//! FindSession — struct-based WASM API for in-document search (ADR-0051).
//!
//! Mirrors the `EditorSession` / `DocumentSession` pattern:
//!   - Zero-sized struct as handle.
//!   - `#[wasm_bindgen]` methods with camelCase `js_name`.
//!   - Thin delegation to `find::find_store` (single authoritative state store).

use serde_wasm_bindgen::{from_value, to_value};
use wasm_bindgen::prelude::*;

use crate::find::find_store as controller;

// ── FindSession ─────────────────────────────────────────────────

#[wasm_bindgen]
pub struct FindSession;

#[wasm_bindgen]
impl FindSession {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        FindSession
    }

    // ── Toolbar / lifecycle ─────────────────────────────────

    /// Open the find toolbar.
    #[wasm_bindgen(js_name = "open")]
    pub fn open(&self, current_page: u16, page_count: u16, path: String) -> JsValue {
        to_value(&controller::open_find(current_page, page_count, path)).unwrap_or(JsValue::NULL)
    }

    /// Close the find toolbar.
    #[wasm_bindgen(js_name = "close")]
    pub fn close(&self) -> JsValue {
        to_value(&controller::close_find()).unwrap_or(JsValue::NULL)
    }

    /// Toggle the find toolbar open/closed.
    #[wasm_bindgen(js_name = "toggle")]
    pub fn toggle(&self, current_page: u16, page_count: u16, path: String) -> JsValue {
        to_value(&controller::toggle_find(current_page, page_count, path)).unwrap_or(JsValue::NULL)
    }

    /// Clear the current search result (retains toolbar open state).
    #[wasm_bindgen(js_name = "clear")]
    pub fn clear(&self) -> JsValue {
        to_value(&controller::clear_search()).unwrap_or(JsValue::NULL)
    }

    /// Notify the controller of a page change.
    #[wasm_bindgen(js_name = "setCurrentPage")]
    pub fn set_current_page(&self, page: u16) -> JsValue {
        to_value(&controller::set_current_page(page)).unwrap_or(JsValue::NULL)
    }

    /// Set the latest search result and scope (`"page"` or `"document"`).
    #[wasm_bindgen(js_name = "setResult")]
    pub fn set_result(&self, result_js: JsValue, scope_js: String, current_page: u16) -> JsValue {
        let result: controller::SearchResult = from_value(result_js).unwrap_or_default();
        let scope = match scope_js.as_str() {
            "document" => controller::FindScope::Document,
            _ => controller::FindScope::Page,
        };
        to_value(&controller::set_search_result(result, scope, current_page))
            .unwrap_or(JsValue::NULL)
    }

    /// Advance the active match index by `step` (`1` for next, `-1` for prev).
    #[wasm_bindgen(js_name = "moveActive")]
    pub fn move_active(&self, step: i32) -> JsValue {
        to_value(&controller::move_active(step)).unwrap_or(JsValue::NULL)
    }

    /// Read the current find toolbar UI state (`isOpen`, `countText`, button enablement).
    #[wasm_bindgen(js_name = "readToolbarState")]
    pub fn read_toolbar_state(&self) -> JsValue {
        to_value(&controller::read_toolbar_state()).unwrap_or(JsValue::NULL)
    }

    /// Build region replace requests for the current match or all matches in scope.
    #[wasm_bindgen(js_name = "readReplaceRequests")]
    pub fn read_replace_requests(
        &self,
        replacement: String,
        replace_all: bool,
        scope_js: String,
    ) -> JsValue {
        let scope = match scope_js.as_str() {
            "document" => controller::FindScope::Document,
            _ => controller::FindScope::Page,
        };
        to_value(&controller::build_replace_requests(
            &replacement,
            replace_all,
            scope,
        ))
        .unwrap_or(JsValue::NULL)
    }

    /// Current session state (Closed / Open / Searching / Active).
    ///
    /// See `FindSessionState` in `find::find_store` for semantics. The
    /// value is derived from live controller data on every call — it is
    /// always in sync with the controller state, never stale.
    #[wasm_bindgen(js_name = "readState")]
    pub fn read_state(&self) -> JsValue {
        to_value(&controller::read_find_state()).unwrap_or(JsValue::NULL)
    }
}

impl Default for FindSession {
    fn default() -> Self {
        Self::new()
    }
}

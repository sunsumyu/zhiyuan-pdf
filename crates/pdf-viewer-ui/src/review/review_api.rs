//! ReviewSession — P2 struct-based WASM API for change-review (accept/reject patches & panel state).
//!
//! Mirrors the P0 `EditorSession` / P1 `DocumentSession` / P2 `FindSession` pattern.
//! Owns all change-review panel state (`panel_open`, `scope`, `query`, `selected_patch_key`),
//! filtering (`build_review_panel_view`), text summarization, and patch location (`locate`).

use serde::{Deserialize, Serialize};
use serde_wasm_bindgen::to_value;
use wasm_bindgen::prelude::*;

use pdf_viewer_core::persistence::review_types::{
    build_review_panel_view, ReviewFeedResult, ReviewPanelScope, ReviewPanelView,
};

use crate::review::review_store::{
    clear_change_review_panel_state, clear_selected_patch_if_matches,
    read_change_review_panel_state, select_change_review_patch, set_change_review_panel_open,
    set_change_review_query, set_change_review_scope, toggle_change_review_panel,
};
use crate::ui_state_store::{
    accept_all_review_changes, accept_review_change, collect_review_changes,
    current_patch_revision, locate_review_change, reject_all_review_changes, reject_review_change,
};

fn read_review_feed() -> ReviewFeedResult {
    let changes = collect_review_changes();
    ReviewFeedResult {
        revision: current_patch_revision(),
        pending_count: changes.len(),
        changes,
    }
}

fn snapshot_panel_view(current_page: u16) -> ReviewPanelView {
    let feed = read_review_feed();
    let state = read_change_review_panel_state();
    build_review_panel_view(&feed, &state, current_page)
}

// ── ReviewSessionState (Batch 2 sec 4) ──────────────────────────
//
// Explicit enum for the Review session, complementing EditorSession's
// SessionState and FindSession's FindSessionState. Like FindSessionState,
// ReviewSessionState is **derived** from existing data — specifically
// `collect_review_changes().len()` — rather than stored redundantly.
//
// Semantics
//
//   Idle        no pending review changes
//   HasPending  one or more patches awaiting accept/reject

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ReviewSessionState {
    Idle,
    HasPending,
}

impl ReviewSessionState {
    pub fn as_str(&self) -> &'static str {
        match self {
            ReviewSessionState::Idle => "Idle",
            ReviewSessionState::HasPending => "HasPending",
        }
    }

    fn derive(pending_count: usize) -> Self {
        if pending_count == 0 {
            ReviewSessionState::Idle
        } else {
            ReviewSessionState::HasPending
        }
    }
}

/// Snapshot of the current review session state.
pub fn read_review_state() -> ReviewSessionState {
    ReviewSessionState::derive(collect_review_changes().len())
}

// ── ReviewSession ───────────────────────────────────────────────

#[wasm_bindgen]
pub struct ReviewSession;

#[wasm_bindgen]
impl ReviewSession {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        ReviewSession
    }

    /// Read the current review feed (all pending change patches).
    #[wasm_bindgen(js_name = "readFeed")]
    pub fn read_feed(&self) -> JsValue {
        to_value(&read_review_feed()).unwrap_or(JsValue::NULL)
    }

    /// Accept a single change identified by `patch_key`.
    #[wasm_bindgen(js_name = "accept")]
    pub fn accept(&self, patch_key: String) -> JsValue {
        let result = accept_review_change(&patch_key);
        if result.changed {
            clear_selected_patch_if_matches(&patch_key);
        }
        to_value(&result).unwrap_or(JsValue::NULL)
    }

    /// Reject (revert) a single change identified by `patch_key`.
    #[wasm_bindgen(js_name = "reject")]
    pub fn reject(&self, patch_key: String) -> JsValue {
        let result = reject_review_change(&patch_key);
        if result.changed {
            clear_selected_patch_if_matches(&patch_key);
        }
        to_value(&result).unwrap_or(JsValue::NULL)
    }

    /// Accept all pending changes.
    #[wasm_bindgen(js_name = "acceptAll")]
    pub fn accept_all(&self) -> JsValue {
        let result = accept_all_review_changes();
        if result.changed {
            let _ = select_change_review_patch(None);
        }
        to_value(&result).unwrap_or(JsValue::NULL)
    }

    /// Reject all pending changes.
    #[wasm_bindgen(js_name = "rejectAll")]
    pub fn reject_all(&self) -> JsValue {
        let result = reject_all_review_changes();
        if result.changed {
            let _ = select_change_review_patch(None);
        }
        to_value(&result).unwrap_or(JsValue::NULL)
    }

    /// Locate a pending review change by `patch_key`.
    #[wasm_bindgen(js_name = "locate")]
    pub fn locate(&self, patch_key: String) -> JsValue {
        match locate_review_change(&patch_key) {
            Some(loc) => to_value(&loc).unwrap_or(JsValue::NULL),
            None => JsValue::NULL,
        }
    }

    /// Current session state (Idle / HasPending).
    #[wasm_bindgen(js_name = "readState")]
    pub fn read_state(&self) -> JsValue {
        to_value(&read_review_state()).unwrap_or(JsValue::NULL)
    }

    /// Read the filtered, formatted review panel view for `current_page`.
    #[wasm_bindgen(js_name = "readPanelView")]
    pub fn read_panel_view(&self, current_page: u16) -> JsValue {
        to_value(&snapshot_panel_view(current_page)).unwrap_or(JsValue::NULL)
    }

    /// Toggle the review panel open/closed state and return the updated view.
    #[wasm_bindgen(js_name = "togglePanel")]
    pub fn toggle_panel(&self, current_page: u16) -> JsValue {
        let _ = toggle_change_review_panel();
        to_value(&snapshot_panel_view(current_page)).unwrap_or(JsValue::NULL)
    }

    /// Set the review panel open/closed state and return the updated view.
    #[wasm_bindgen(js_name = "setPanelOpen")]
    pub fn set_panel_open(&self, panel_open: bool, current_page: u16) -> JsValue {
        let _ = set_change_review_panel_open(panel_open);
        to_value(&snapshot_panel_view(current_page)).unwrap_or(JsValue::NULL)
    }

    /// Set the review filter scope ("page" or "document") and return the updated view.
    #[wasm_bindgen(js_name = "setScope")]
    pub fn set_scope(&self, scope: String, current_page: u16) -> JsValue {
        let _ = set_change_review_scope(ReviewPanelScope::from_str_lossy(&scope));
        to_value(&snapshot_panel_view(current_page)).unwrap_or(JsValue::NULL)
    }

    /// Set the review search query and return the updated view.
    #[wasm_bindgen(js_name = "setQuery")]
    pub fn set_query(&self, query: String, current_page: u16) -> JsValue {
        let _ = set_change_review_query(query);
        to_value(&snapshot_panel_view(current_page)).unwrap_or(JsValue::NULL)
    }

    /// Select or deselect a patch card and return the updated view.
    #[wasm_bindgen(js_name = "selectPatch")]
    pub fn select_patch(&self, selected_patch_key: Option<String>, current_page: u16) -> JsValue {
        let _ = select_change_review_patch(selected_patch_key);
        to_value(&snapshot_panel_view(current_page)).unwrap_or(JsValue::NULL)
    }

    /// Reset the review panel state to default and return the updated view.
    #[wasm_bindgen(js_name = "clearPanel")]
    pub fn clear_panel(&self, current_page: u16) -> JsValue {
        let _ = clear_change_review_panel_state();
        to_value(&snapshot_panel_view(current_page)).unwrap_or(JsValue::NULL)
    }
}

impl Default for ReviewSession {
    fn default() -> Self {
        Self::new()
    }
}

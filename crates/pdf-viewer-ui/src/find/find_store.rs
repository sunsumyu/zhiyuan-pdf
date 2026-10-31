use serde::{Deserialize, Serialize};
use std::cell::RefCell;

// ─── Types ───────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    pub id: String,
    pub kind: String,
    pub page_index: u16,
    pub page_width: f32,
    pub page_height: f32,
    pub line_index: usize,
    pub source_text: String,
    pub preview_text: String,
    pub matched_text: String,
    pub object_indices: Vec<usize>,
    pub box_rect: SearchBox,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SearchBox {
    pub left: f32,
    pub top: f32,
    pub width: f32,
    pub height: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub query: String,
    pub total_matches: usize,
    pub matches: Vec<SearchMatch>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum FindScope {
    #[default]
    Page,
    Document,
}

// ─── FindSessionState (Batch 2 sec 4) ────────────────────────────
//
// Explicit enum for the Find toolbar state machine, complementing the
// `SessionState` enum on `EditorSession`. Like `EditorSession` (ADR-0050),
// Find's state is fully **derivable** from already-stored data (`is_open` +
// `query` + `matches`). Storing a redundant copy would invite drift, so we
// compute the enum on demand via `derive()`.
//
// Semantics
//
//   Closed    toolbar not open (is_open == false)
//   Open      toolbar open, no active search (empty query)
//   Searching toolbar open, has query, zero matches (in-flight or no hits)
//   Active    toolbar open, has query, >= 1 match
//
// The UI can use the state to disable / gray out buttons, show empty
// state copy, etc. TS reads it via `FindSession::readState()`.

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FindSessionState {
    Closed,
    Open,
    Searching,
    Active,
}

impl FindSessionState {
    pub fn as_str(&self) -> &'static str {
        match self {
            FindSessionState::Closed => "Closed",
            FindSessionState::Open => "Open",
            FindSessionState::Searching => "Searching",
            FindSessionState::Active => "Active",
        }
    }

    fn derive(is_open: bool, query: &str, total_matches: usize) -> Self {
        if !is_open {
            return FindSessionState::Closed;
        }
        if query.is_empty() {
            return FindSessionState::Open;
        }
        if total_matches == 0 {
            return FindSessionState::Searching;
        }
        FindSessionState::Active
    }
}

/// Snapshot of the current find session state, suitable for TS consumption.
pub fn read_find_state() -> FindSessionState {
    CONTROLLER.with(|c| {
        let ctrl = c.borrow();
        FindSessionState::derive(
            ctrl.is_open,
            &ctrl.last_result.query,
            ctrl.last_result.total_matches,
        )
    })
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FindControllerState {
    pub is_open: bool,
    pub query: String,
    pub scope: FindScope,
    pub active_index: usize,
    pub total_matches: usize,
    pub matches: Vec<SearchMatch>,
    pub current_page: u16,
}

/// Result returned to TS after any state-mutating operation.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FindStateUpdate {
    pub state: FindControllerState,
    /// Matches on the current page with their global indices (for overlay rendering).
    pub current_page_matches: Vec<CurrentPageMatch>,
    /// If set, TS should navigate to this page.
    pub navigate_to_page: Option<u16>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CurrentPageMatch {
    pub global_index: usize,
    pub is_active: bool,
    pub is_editable: bool,
    pub box_rect: SearchBox,
    pub page_width: f32,
    pub page_height: f32,
    pub preview_text: String,
    pub id: String,
    pub kind: String,
    pub source_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceRequest {
    #[serde(default)]
    pub path: String,
    pub page_index: u16,
    pub region_id: String,
    pub kind: String,
    pub original_text: String,
    pub query: String,
    pub replacement: String,
    #[serde(default)]
    pub replace_all_occurrences: bool,
    #[serde(default)]
    pub case_sensitive: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FindToolbarState {
    pub is_open: bool,
    pub count_text: String,
    pub has_matches: bool,
    pub can_replace_current: bool,
    pub can_replace_all: bool,
}

// ─── Single Authoritative Find Controller State (ADR-0051) ───────────────────

thread_local! {
    static CONTROLLER: RefCell<FindControllerInner> = RefCell::new(FindControllerInner::default());
}

#[derive(Debug, Default)]
struct FindControllerInner {
    is_open: bool,
    last_result: SearchResult,
    scope: FindScope,
    active_index: usize,
    current_page: u16,
    page_count: u16,
    path: String,
}

// ─── Public API ──────────────────────────────────────────────────────────────

pub fn open_find(current_page: u16, page_count: u16, path: String) -> FindStateUpdate {
    CONTROLLER.with(|c| {
        let mut ctrl = c.borrow_mut();
        ctrl.is_open = true;
        ctrl.current_page = current_page;
        ctrl.page_count = page_count;
        ctrl.path = path;
        build_state_update(&ctrl)
    })
}

pub fn close_find() -> FindStateUpdate {
    CONTROLLER.with(|c| {
        let mut ctrl = c.borrow_mut();
        ctrl.is_open = false;
        ctrl.last_result = SearchResult::default();
        ctrl.scope = FindScope::Page;
        ctrl.active_index = 0;
        build_state_update(&ctrl)
    })
}

pub fn toggle_find(current_page: u16, page_count: u16, path: String) -> FindStateUpdate {
    let is_open = CONTROLLER.with(|c| c.borrow().is_open);
    if is_open {
        close_find()
    } else {
        open_find(current_page, page_count, path)
    }
}

pub fn set_search_result(
    result: SearchResult,
    scope: FindScope,
    current_page: u16,
) -> FindStateUpdate {
    CONTROLLER.with(|c| {
        let mut ctrl = c.borrow_mut();
        ctrl.current_page = current_page;
        ctrl.scope = scope;
        let active_index = resolve_initial_active_index(&result.matches, Some(current_page));
        ctrl.active_index = active_index;
        let target_page = result.matches.get(active_index).map(|m| m.page_index);
        ctrl.last_result = result;
        let mut update = build_state_update(&ctrl);
        if let Some(target_page) = target_page {
            if target_page != current_page {
                update.navigate_to_page = Some(target_page);
            }
        }
        update
    })
}

pub fn clear_search() -> FindStateUpdate {
    CONTROLLER.with(|c| {
        let mut ctrl = c.borrow_mut();
        ctrl.last_result = SearchResult::default();
        ctrl.active_index = 0;
        build_state_update(&ctrl)
    })
}

pub fn move_active(step: i32) -> FindStateUpdate {
    CONTROLLER.with(|c| {
        let mut ctrl = c.borrow_mut();
        let total = ctrl.last_result.matches.len() as i32;
        let target_page = if total > 0 {
            let next_index = (ctrl.active_index as i32 + step).rem_euclid(total) as usize;
            ctrl.active_index = next_index;
            ctrl.last_result.matches.get(next_index).map(|m| m.page_index)
        } else {
            ctrl.active_index = 0;
            None
        };

        let mut update = build_state_update(&ctrl);
        if let Some(target_page) = target_page {
            if target_page != ctrl.current_page {
                update.navigate_to_page = Some(target_page);
            }
        }
        update
    })
}

pub fn set_current_page(page: u16) -> FindStateUpdate {
    CONTROLLER.with(|c| {
        let mut ctrl = c.borrow_mut();
        ctrl.current_page = page;
        build_state_update(&ctrl)
    })
}

pub fn read_toolbar_state() -> FindToolbarState {
    CONTROLLER.with(|c| {
        let ctrl = c.borrow();
        build_toolbar_state(&ctrl)
    })
}

pub fn build_replace_requests(
    replacement: &str,
    replace_all: bool,
    scope: FindScope,
) -> Vec<ReplaceRequest> {
    CONTROLLER.with(|c| {
        let ctrl = c.borrow();
        let active_index = ctrl.active_index;

        if replace_all {
            let matches_to_replace = match scope {
                FindScope::Page => ctrl
                    .last_result
                    .matches
                    .iter()
                    .filter(|m| m.page_index == ctrl.current_page && is_editable_kind(&m.kind))
                    .collect::<Vec<_>>(),
                FindScope::Document => ctrl
                    .last_result
                    .matches
                    .iter()
                    .filter(|m| is_editable_kind(&m.kind))
                    .collect::<Vec<_>>(),
            };
            matches_to_replace
                .into_iter()
                .map(|m| ReplaceRequest {
                    page_index: m.page_index,
                    region_id: m.id.clone(),
                    kind: m.kind.clone(),
                    original_text: m.source_text.clone(),
                    query: ctrl.last_result.query.clone(),
                    replacement: replacement.to_string(),
                    replace_all_occurrences: true,
                    ..Default::default()
                })
                .collect()
        } else {
            let active_match = ctrl.last_result.matches.get(active_index);
            match active_match {
                Some(m) if is_editable_kind(&m.kind) => vec![ReplaceRequest {
                    page_index: m.page_index,
                    region_id: m.id.clone(),
                    kind: m.kind.clone(),
                    original_text: m.source_text.clone(),
                    query: ctrl.last_result.query.clone(),
                    replacement: replacement.to_string(),
                    replace_all_occurrences: false,
                    ..Default::default()
                }],
                _ => vec![],
            }
        }
    })
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

fn resolve_initial_active_index(
    matches: &[SearchMatch],
    preferred_active_page: Option<u16>,
) -> usize {
    let Some(page) = preferred_active_page else {
        return 0;
    };
    matches
        .iter()
        .position(|candidate| candidate.page_index == page)
        .unwrap_or(0)
}

fn is_editable_kind(kind: &str) -> bool {
    kind == "paragraph-region" || kind == "list-item-region"
}

fn build_state_update(ctrl: &FindControllerInner) -> FindStateUpdate {
    let active_index = ctrl.active_index;
    let current_page_matches =
        build_current_page_matches(&ctrl.last_result.matches, ctrl.current_page, active_index);

    FindStateUpdate {
        state: FindControllerState {
            is_open: ctrl.is_open,
            query: ctrl.last_result.query.clone(),
            scope: ctrl.scope,
            active_index,
            total_matches: ctrl.last_result.total_matches,
            matches: ctrl.last_result.matches.clone(),
            current_page: ctrl.current_page,
        },
        current_page_matches,
        navigate_to_page: None,
    }
}

fn build_current_page_matches(
    all_matches: &[SearchMatch],
    current_page: u16,
    active_index: usize,
) -> Vec<CurrentPageMatch> {
    all_matches
        .iter()
        .enumerate()
        .filter(|(_, m)| m.page_index == current_page)
        .map(|(global_index, m)| CurrentPageMatch {
            global_index,
            is_active: global_index == active_index,
            is_editable: is_editable_kind(&m.kind),
            box_rect: m.box_rect.clone(),
            page_width: m.page_width,
            page_height: m.page_height,
            preview_text: m.preview_text.clone(),
            id: m.id.clone(),
            kind: m.kind.clone(),
            source_text: m.source_text.clone(),
        })
        .collect()
}

fn build_toolbar_state(ctrl: &FindControllerInner) -> FindToolbarState {
    let active_index = ctrl.active_index;
    let has_matches = ctrl.last_result.total_matches > 0;
    let scope = ctrl.scope;

    let active_match = ctrl.last_result.matches.get(active_index);
    let can_replace_current = match (scope, active_match) {
        (FindScope::Page, Some(m)) => {
            m.page_index == ctrl.current_page && is_editable_kind(&m.kind)
        }
        (FindScope::Document, Some(m)) => is_editable_kind(&m.kind),
        _ => false,
    };

    let can_replace_all = match scope {
        FindScope::Page => ctrl
            .last_result
            .matches
            .iter()
            .any(|m| m.page_index == ctrl.current_page && is_editable_kind(&m.kind)),
        FindScope::Document => ctrl
            .last_result
            .matches
            .iter()
            .any(|m| is_editable_kind(&m.kind)),
    };

    let count_text = if has_matches {
        format!("{} / {}", active_index + 1, ctrl.last_result.total_matches)
    } else {
        "0 / 0".to_string()
    };

    FindToolbarState {
        is_open: ctrl.is_open,
        count_text,
        has_matches,
        can_replace_current,
        can_replace_all,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use wasm_bindgen_test::wasm_bindgen_test;

    #[wasm_bindgen_test]
    fn document_search_preserves_matches_and_active_index_across_page_turns() {
        let _ = close_find();
        assert_eq!(read_find_state(), FindSessionState::Closed);

        let _ = open_find(0, 3, "doc.pdf".to_string());
        assert_eq!(read_find_state(), FindSessionState::Open);

        let result = SearchResult {
            query: "rust".to_string(),
            total_matches: 2,
            matches: vec![
                SearchMatch {
                    id: "p0".to_string(),
                    kind: "paragraph-region".to_string(),
                    page_index: 0,
                    ..Default::default()
                },
                SearchMatch {
                    id: "p1".to_string(),
                    kind: "paragraph-region".to_string(),
                    page_index: 1,
                    ..Default::default()
                },
            ],
        };
        let update = set_search_result(result, FindScope::Document, 0);
        assert_eq!(read_find_state(), FindSessionState::Active);
        assert_eq!(update.state.active_index, 0);

        // Navigate to next match (page 1)
        let moved = move_active(1);
        assert_eq!(moved.state.active_index, 1);
        assert_eq!(moved.navigate_to_page, Some(1));

        // Page turn updates current_page without wiping active document search
        let after_turn = set_current_page(1);
        assert_eq!(after_turn.state.scope, FindScope::Document);
        assert_eq!(after_turn.state.active_index, 1);
        assert_eq!(after_turn.current_page_matches.len(), 1);
        assert!(after_turn.current_page_matches[0].is_active);

        // Closing find resets all state
        let _ = close_find();
        assert_eq!(read_find_state(), FindSessionState::Closed);
        assert!(!read_toolbar_state().has_matches);
    }

    #[wasm_bindgen_test]
    fn document_search_navigates_to_first_match_page_when_current_page_has_no_hits() {
        let _ = close_find();
        let _ = open_find(0, 4, "doc.pdf".to_string());

        // Result only has matches on page 2 (index 2)
        let result = SearchResult {
            query: "page 3".to_string(),
            total_matches: 1,
            matches: vec![
                SearchMatch {
                    id: "p2".to_string(),
                    kind: "paragraph-region".to_string(),
                    page_index: 2,
                    ..Default::default()
                },
            ],
        };
        let update = set_search_result(result, FindScope::Document, 0);
        assert_eq!(update.state.active_index, 0);
        // RED contract: when on page 0 and matches are on page 2, must navigate to page 2!
        assert_eq!(update.navigate_to_page, Some(2));
    }
}

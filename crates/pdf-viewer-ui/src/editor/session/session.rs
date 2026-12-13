use std::cell::RefCell;

use crate::editor::editor_types::SessionState;
use crate::editor::session::history::LocalEditHistory;
use crate::ui_state_store::{
    current_paragraph_patch, current_paragraph_patch_text, current_patch_revision,
};
use crate::viewer::viewer_store::current_document_revision;
use pdf_viewer_core::edit::debug_trace::{
    editor_debug_field as dbg_field, record_editor_debug_event as dbg_event,
};
use pdf_viewer_core::edit::engine_state::LiveEditorParagraphState;
use pdf_viewer_core::text::style_mapper::StyleMapper;
use serde::{Deserialize, Serialize};

// ActiveEditorTarget 数据结构已迁至 pdf_viewer_core::edit::active_target。
pub use pdf_viewer_core::edit::active_target::ActiveEditorTarget;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorModeState {
    pub text_edit_enabled: bool,
    pub active_paragraph_id: Option<String>,
    pub live_state: Option<LiveEditorParagraphState>,
    #[serde(skip)]
    pub history: LocalEditHistory,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ActiveEditorInputSyncResult {
    pub text_changed: bool,
    pub caret_changed: bool,
    pub scene_changed: bool,
    pub caret_index: usize,
    #[serde(default)]
    pub request_visibility_render: bool,
}

impl Default for EditorModeState {
    fn default() -> Self {
        Self {
            text_edit_enabled: false,
            active_paragraph_id: None,
            live_state: None,
            history: LocalEditHistory::new(),
        }
    }
}

impl EditorModeState {
    pub fn session_state(&self) -> SessionState {
        if !self.text_edit_enabled {
            SessionState::Viewing
        } else if self.active_paragraph_id.is_some() {
            SessionState::EditingBlock
        } else {
            SessionState::Editing
        }
    }
}

thread_local! {
    pub static EDITOR_MODE_STATE: RefCell<EditorModeState> =
        RefCell::new(EditorModeState::default());
}

pub fn derive_session_state() -> SessionState {
    EDITOR_MODE_STATE.with(|mode| mode.borrow().session_state())
}

pub fn reset_editor_mode() {
    let (prev_state, next_state, block_changed) = EDITOR_MODE_STATE.with(|mode| {
        let mut mode = mode.borrow_mut();
        let prev_state = mode.session_state();
        let block_changed = mode.active_paragraph_id.is_some();
        *mode = EditorModeState::default();
        (prev_state, mode.session_state(), block_changed)
    });
    crate::editor::editor_store::notify_transition(prev_state, next_state, block_changed);
}

pub fn is_text_edit_enabled() -> bool {
    EDITOR_MODE_STATE.with(|mode| mode.borrow().text_edit_enabled)
}

pub fn set_text_edit_enabled(enabled: bool) {
    let (prev_state, next_state, block_changed) = EDITOR_MODE_STATE.with(|mode| {
        let mut mode = mode.borrow_mut();
        let prev_state = mode.session_state();
        let had_active_block = mode.active_paragraph_id.is_some();
        mode.text_edit_enabled = enabled;
        if !enabled {
            // 不变量保护：到这一步 live_state 必须已经被上层 commit 过了
            // （见 host_mode.rs 的 set_text_edit_mode / toggle_text_edit_mode）。
            // 若仍有 live_state，说明有路径绕过了 commit，记录 warning 便于定位。
            if mode.live_state.is_some() {
                crate::chain_trace!(
                    "session.warn",
                    "msg" => "set_text_edit_enabled(false) with live_state present — edit will be lost",
                );
            }
            mode.active_paragraph_id = None;
            mode.live_state = None;
            mode.history.clear();
        }
        let block_changed = !enabled && had_active_block;
        (prev_state, mode.session_state(), block_changed)
    });
    crate::editor::editor_store::notify_transition(prev_state, next_state, block_changed);
}

pub fn active_edit_paragraph_id() -> Option<String> {
    EDITOR_MODE_STATE.with(|mode| mode.borrow().active_paragraph_id.clone())
}

pub fn active_editor_state() -> Option<LiveEditorParagraphState> {
    EDITOR_MODE_STATE.with(|mode| mode.borrow().live_state.clone())
}

pub fn active_editor_target() -> Option<ActiveEditorTarget> {
    active_editor_state().map(|state| state.target)
}

pub fn open_paragraph_editor(paragraph_id: String, target: ActiveEditorTarget) -> bool {
    let transition = EDITOR_MODE_STATE.with(|mode| {
        let mut mode = mode.borrow_mut();
        if !mode.text_edit_enabled {
            dbg_event(
                "session.open",
                "rejected-text-edit-disabled",
                vec![dbg_field("paragraphId", &paragraph_id)],
            );
            return None;
        }
        let prev_state = mode.session_state();
        let block_changed = mode.active_paragraph_id.as_deref() != Some(paragraph_id.as_str());
        let initial_caret = target.initial_body_caret_index();
        let source_text = target.source_body_text().to_string();
        let current_text = current_paragraph_patch_text(target.page_index, &paragraph_id);
        let current_patch = current_paragraph_patch(target.page_index, &paragraph_id);
        let mut live_state = LiveEditorParagraphState::new(target);
        if let Some(current_text) = current_text.as_ref() {
            let _ = live_state.set_draft_text(current_text.clone());
        }
        if let Some(patch) = current_patch.as_ref() {
            if let Some(new_runs) = patch.new_runs.as_ref() {
                live_state.style_mapper = StyleMapper {
                    spans: new_runs
                        .iter()
                        .map(|run| pdf_viewer_core::text::style_mapper::StyleSpan {
                            text: run.text.clone(),
                            style: run.style.clone(),
                            is_decorative: false,
                        })
                        .collect(),
                };
                live_state.sync_target_control_style();
            }
            if let Some(align) = patch.align {
                let _ = live_state.set_alignment(align);
            }
            if let Some(new_marker_text) = patch.new_marker_text.as_deref() {
                live_state.restore_list_kind_from_marker_text(new_marker_text);
            }
        }
        live_state.mark_session_clean();
        mode.history.clear();
        mode.active_paragraph_id = Some(paragraph_id);
        mode.live_state = Some(live_state);
        dbg_event(
            "session.open",
            "applied",
            vec![
                dbg_field(
                    "paragraphId",
                    mode.active_paragraph_id.as_deref().unwrap_or_default(),
                ),
                dbg_field("initialCaretIndex", initial_caret),
                dbg_field("sourceText", source_text),
                dbg_field(
                    "currentText",
                    current_text.unwrap_or_else(|| "source".to_string()),
                ),
                dbg_field(
                    "liveColor",
                    mode.live_state
                        .as_ref()
                        .map(|state| state.target.color.as_str())
                        .unwrap_or_default(),
                ),
                dbg_field(
                    "liveTextDecoration",
                    mode.live_state
                        .as_ref()
                        .map(|state| state.target.text_decoration.as_str())
                        .unwrap_or_default(),
                ),
                dbg_field(
                    "liveUnderline",
                    mode.live_state
                        .as_ref()
                        .map(|state| state.is_underline_active())
                        .unwrap_or(false),
                ),
            ],
        );
        Some((prev_state, mode.session_state(), block_changed))
    });
    if let Some((prev_state, next_state, block_changed)) = transition {
        crate::editor::editor_store::notify_transition(prev_state, next_state, block_changed);
        true
    } else {
        false
    }
}

pub fn close_active_editor() {
    let (prev_state, next_state, block_changed) = EDITOR_MODE_STATE.with(|mode| {
        let mut mode = mode.borrow_mut();
        let prev_state = mode.session_state();
        let block_changed = mode.active_paragraph_id.is_some();
        mode.active_paragraph_id = None;
        mode.live_state = None;
        mode.history.clear();
        (prev_state, mode.session_state(), block_changed)
    });
    crate::editor::editor_store::notify_transition(prev_state, next_state, block_changed);
}

pub fn active_editor_draft_text() -> Option<String> {
    active_editor_state().map(|state| state.current_text().to_string())
}

pub fn active_editor_has_session_changes() -> bool {
    EDITOR_MODE_STATE.with(|mode| {
        mode.borrow()
            .live_state
            .as_ref()
            .map(|state| state.has_session_changes())
            .unwrap_or(false)
    })
}

pub fn active_editor_caret_index() -> usize {
    active_editor_state()
        .map(|state| state.caret_index)
        .unwrap_or(0)
}

pub fn set_active_editor_caret_index(caret_index: usize) -> bool {
    EDITOR_MODE_STATE.with(|mode| {
        let mut mode = mode.borrow_mut();
        let Some(live_state) = mode.live_state.as_mut() else {
            dbg_event(
                "session.caret",
                "set-missed-no-live-state",
                vec![dbg_field("requestedCaretIndex", caret_index)],
            );
            return false;
        };
        let before = live_state.caret_index;
        let changed = live_state.set_caret_index(caret_index);
        dbg_event(
            "session.caret",
            "set",
            vec![
                dbg_field("paragraphId", live_state.paragraph_id()),
                dbg_field("requestedCaretIndex", caret_index),
                dbg_field("beforeCaretIndex", before),
                dbg_field("afterCaretIndex", live_state.caret_index),
                dbg_field("textCharCount", live_state.text_char_count()),
                dbg_field("changed", changed),
            ],
        );
        changed
    })
}

pub fn set_active_editor_selection(start: usize, end: usize) -> bool {
    EDITOR_MODE_STATE.with(|mode| {
        let mut mode = mode.borrow_mut();
        let Some(live_state) = mode.live_state.as_mut() else {
            return false;
        };
        live_state.set_selection_range(start, end)
    })
}

pub fn clear_active_editor_selection() -> bool {
    EDITOR_MODE_STATE.with(|mode| {
        let mut mode = mode.borrow_mut();
        let Some(live_state) = mode.live_state.as_mut() else {
            return false;
        };
        live_state.clear_selection()
    })
}

pub fn active_editor_selection() -> Option<(usize, usize, String)> {
    EDITOR_MODE_STATE.with(|mode| {
        let mode = mode.borrow();
        let live_state = mode.live_state.as_ref()?;
        let range = live_state.selection_range()?;
        let text = live_state.selection_text().unwrap_or_default();
        Some((range.0, range.1, text))
    })
}

pub fn sync_active_editor_input(
    new_text: String,
    caret_index: usize,
) -> ActiveEditorInputSyncResult {
    EDITOR_MODE_STATE.with(|mode| {
        let mut mode = mode.borrow_mut();
        let mode_ref = &mut *mode;
        let Some(live_state) = mode_ref.live_state.as_mut() else {
            dbg_event(
                "session.sync",
                "missed-no-live-state",
                vec![
                    dbg_field("requestedText", &new_text),
                    dbg_field("requestedCaretIndex", caret_index),
                ],
            );
            return ActiveEditorInputSyncResult::default();
        };

        let before_text = live_state.current_text().to_string();
        let before_caret = live_state.caret_index;
        if new_text != before_text {
            mode_ref.history.push_snapshot(live_state);
        }
        let text_changed = live_state.set_draft_text(new_text.clone());

        let normalized_caret = caret_index.min(live_state.text_char_count());
        let caret_changed = live_state.set_caret_index(normalized_caret);

        dbg_event(
            "session.sync",
            "applied",
            vec![
                dbg_field("paragraphId", live_state.paragraph_id()),
                dbg_field("beforeText", before_text),
                dbg_field("beforeCaretIndex", before_caret),
                dbg_field("requestedText", &new_text),
                dbg_field("requestedCaretIndex", caret_index),
                dbg_field("normalizedCaretIndex", normalized_caret),
                dbg_field("afterText", live_state.current_text()),
                dbg_field("afterCaretIndex", live_state.caret_index),
                dbg_field("textChanged", text_changed),
                dbg_field("caretChanged", caret_changed),
            ],
        );

        ActiveEditorInputSyncResult {
            text_changed,
            caret_changed,
            scene_changed: text_changed,
            caret_index: live_state.normalized_caret_index(),
            request_visibility_render: text_changed,
        }
    })
}

pub fn undo_active_editor() -> Option<ActiveEditorInputSyncResult> {
    EDITOR_MODE_STATE.with(|mode| {
        let mut mode = mode.borrow_mut();
        let mode_ref = &mut *mode;
        let live_state = mode_ref.live_state.as_mut()?;
        let prev = mode_ref.history.undo(live_state)?;
        *live_state = prev;

        Some(ActiveEditorInputSyncResult {
            text_changed: true,
            caret_changed: true,
            scene_changed: true,
            caret_index: live_state.normalized_caret_index(),
            request_visibility_render: true,
        })
    })
}

pub fn redo_active_editor() -> Option<ActiveEditorInputSyncResult> {
    EDITOR_MODE_STATE.with(|mode| {
        let mut mode = mode.borrow_mut();
        let mode_ref = &mut *mode;
        let live_state = mode_ref.live_state.as_mut()?;
        let next = mode_ref.history.redo(live_state)?;
        *live_state = next;

        Some(ActiveEditorInputSyncResult {
            text_changed: true,
            caret_changed: true,
            scene_changed: true,
            caret_index: live_state.normalized_caret_index(),
            request_visibility_render: true,
        })
    })
}

pub fn can_undo() -> bool {
    EDITOR_MODE_STATE.with(|mode| mode.borrow().history.can_undo())
}

pub fn can_redo() -> bool {
    EDITOR_MODE_STATE.with(|mode| mode.borrow().history.can_redo())
}

pub fn render_scene_key() -> String {
    let document_revision = current_document_revision();
    let patch_revision = current_patch_revision();
    EDITOR_MODE_STATE.with(|mode| {
        let mode = mode.borrow();
        match mode.live_state.as_ref() {
            Some(live_state) if !live_state.paragraph_id().is_empty() => {
                format!(
                    "doc:rev{}|patch:rev{}|edit:{}:rev{}",
                    document_revision,
                    patch_revision,
                    live_state.paragraph_id(),
                    live_state.scene_revision
                )
            }
            _ => format!(
                "doc:rev{}|patch:rev{}|edit:none:rev0",
                document_revision, patch_revision
            ),
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::editor::editor_store::{read_active_block_id, read_state};

    #[test]
    fn starts_disabled_and_syncs_derived_session_state() {
        reset_editor_mode();
        assert!(!is_text_edit_enabled());
        assert_eq!(read_state(), SessionState::Viewing);
        assert_eq!(read_active_block_id(), None);

        set_text_edit_enabled(true);
        assert!(is_text_edit_enabled());
        assert_eq!(read_state(), SessionState::Editing);
        assert_eq!(read_active_block_id(), None);

        let target = ActiveEditorTarget {
            paragraph_id: "p-1".to_string(),
            ..Default::default()
        };
        assert!(open_paragraph_editor("p-1".to_string(), target));
        assert_eq!(read_state(), SessionState::EditingBlock);
        assert_eq!(read_active_block_id().as_deref(), Some("p-1"));

        // Page-turn reset path (close_active_editor keeps edit mode enabled)
        close_active_editor();
        assert!(is_text_edit_enabled());
        assert_eq!(read_state(), SessionState::Editing);
        assert_eq!(read_active_block_id(), None);

        // Full runtime reset path (reset_editor_mode returns to Viewing)
        let target2 = ActiveEditorTarget {
            paragraph_id: "p-2".to_string(),
            ..Default::default()
        };
        assert!(open_paragraph_editor("p-2".to_string(), target2));
        assert_eq!(read_state(), SessionState::EditingBlock);
        reset_editor_mode();
        assert!(!is_text_edit_enabled());
        assert_eq!(read_state(), SessionState::Viewing);
        assert_eq!(read_active_block_id(), None);
    }
}

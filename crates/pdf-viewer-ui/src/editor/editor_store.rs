#[cfg(target_arch = "wasm32")]
use std::cell::RefCell;

use crate::editor::editor_types::SessionState;

// ── Thread-local callback slots (§14.7) ─────────────────────────
//
// Authoritative editor state (`text_edit_enabled`, `active_paragraph_id`,
// `live_state`) lives exclusively in `crate::editor::session::EDITOR_MODE_STATE`
// (ADR-0050). `SessionState` and `active_block_id` are derived projections from
// that single source of truth — matching `FindSessionState`, `ReviewSessionState`,
// `ViewerSessionState`, and `ZoomSessionState`.

#[cfg(target_arch = "wasm32")]
thread_local! {
    // `STATE_CHANGE_CB` fires only on `SessionState` transitions.
    // `CHANGE_CB` fires on any session-relevant mutation (state OR active block).
    // Both are optional and replace any previously registered callback.
    static STATE_CHANGE_CB: RefCell<Option<js_sys::Function>> = const { RefCell::new(None) };
    static CHANGE_CB: RefCell<Option<js_sys::Function>> = const { RefCell::new(None) };
}

// ── Derived public accessors ────────────────────────────────────

pub fn read_state() -> SessionState {
    crate::editor::session::derive_session_state()
}

pub fn read_active_block_id() -> Option<String> {
    crate::editor::session::active_edit_paragraph_id()
}

/// Notify listeners after `EDITOR_MODE_STATE` has mutated and released its
/// `RefMut` borrow (so re-entrant `readSnapshot()` inside JS callbacks cannot
/// trigger a `RefCell` borrow panic).
pub(crate) fn notify_transition(
    prev_state: SessionState,
    next_state: SessionState,
    block_changed: bool,
) {
    if prev_state != next_state {
        notify_state_change(next_state);
        notify_change();
    } else if block_changed {
        notify_change();
    }
}

// ── §14.7 callback registration / dispatch ──────────────────────

/// Install a callback fired on every `SessionState` transition.
/// Argument received by JS: the new state as a camelCase string
/// (`"viewing"` / `"editing"` / `"editingBlock"` / `"saving"`).
#[cfg(target_arch = "wasm32")]
pub fn set_state_change_callback(cb: Option<js_sys::Function>) {
    STATE_CHANGE_CB.with(|slot| *slot.borrow_mut() = cb);
}

/// Install a callback fired on any session mutation (state OR active block).
/// Arity-0; JS reads fresh state via `EditorSession.readSnapshot()` if needed.
#[cfg(target_arch = "wasm32")]
pub fn set_change_callback(cb: Option<js_sys::Function>) {
    CHANGE_CB.with(|slot| *slot.borrow_mut() = cb);
}

// Native 存根（对称下方 notify_* 的 not-wasm 桩惯例）：回调注册在 native 下
// 无消费者（通知均为 no-op）；为双目标 clippy 门禁保持 API 面完整（2026-11-22）。
#[cfg(not(target_arch = "wasm32"))]
pub fn set_state_change_callback(_cb: Option<js_sys::Function>) {}

#[cfg(not(target_arch = "wasm32"))]
pub fn set_change_callback(_cb: Option<js_sys::Function>) {}

#[cfg(target_arch = "wasm32")]
fn notify_state_change(state: SessionState) {
    let arg = wasm_bindgen::JsValue::from_str(state_camel_case(state));
    // Legacy single-slot callback (backward compat)
    let cb = STATE_CHANGE_CB.with(|slot| slot.borrow().clone());
    if let Some(cb) = cb {
        let _ = cb.call1(&wasm_bindgen::JsValue::NULL, &arg);
    }
    // Unified EventBus (Nutrient borrowing #1)
    crate::events::emit(crate::events::event_names::EDITOR_STATE_CHANGE, &arg);
}

#[cfg(target_arch = "wasm32")]
fn notify_change() {
    // Legacy single-slot callback (backward compat)
    let cb = CHANGE_CB.with(|slot| slot.borrow().clone());
    if let Some(cb) = cb {
        let _ = cb.call0(&wasm_bindgen::JsValue::NULL);
    }
    // Unified EventBus (Nutrient borrowing #1)
    crate::events::emit(
        crate::events::event_names::EDITOR_CHANGE,
        &wasm_bindgen::JsValue::UNDEFINED,
    );
}

#[cfg(not(target_arch = "wasm32"))]
fn notify_state_change(_state: SessionState) {}

#[cfg(not(target_arch = "wasm32"))]
fn notify_change() {}

#[cfg(target_arch = "wasm32")]
fn state_camel_case(state: SessionState) -> &'static str {
    // Matches `serde(rename_all = "camelCase")` on `SessionState` so JS
    // observers see the same string that `readSnapshot().state` produces.
    match state {
        SessionState::Viewing => "viewing",
        SessionState::Editing => "editing",
        SessionState::EditingBlock => "editingBlock",
        SessionState::Saving => "saving",
    }
}

// ── guard_state! macro ──────────────────────────────────────────

/// State guard macro. Returns an error JsValue if the current state
/// does not match the expected pattern.
///
/// Usage:
/// ```ignore
/// guard_state!(SessionState::EditingBlock, "commit");
/// ```
#[macro_export]
macro_rules! guard_state {
    ($expected:pat, $fn_name:expr) => {
        let current = $crate::editor::editor_store::read_state();
        if !matches!(current, $expected) {
            log::warn!(
                "[EditorSession::{}] invalid state: expected {}, got {}",
                $fn_name,
                stringify!($expected),
                current.as_str(),
            );
            return $crate::editor::editor_types::err_response(
                $crate::editor::editor_types::EditorError::InvalidState {
                    expected: stringify!($expected).to_string(),
                    actual: current.as_str().to_string(),
                },
            );
        }
    };
}

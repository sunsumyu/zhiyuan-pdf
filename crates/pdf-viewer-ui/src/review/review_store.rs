//! Comment & Change-Review session host snapshot store.
//!
//! 服务对象：
//! - `comment::comment_api::CommentManager` 读写评论目标快照 (`COMMENT_REVIEW_SESSION`)
//! - `review::review_api::ReviewSession` 读写待审变更面板状态 (`CHANGE_REVIEW_PANEL_STATE`)

use std::cell::RefCell;

pub use pdf_viewer_core::persistence::review_types::{ReviewPanelScope, ReviewPanelState};
pub use pdf_viewer_core::render::comment_review_state::*;

thread_local! {
    pub static COMMENT_REVIEW_SESSION: RefCell<HostCommentReviewSession> =
        RefCell::new(HostCommentReviewSession::default());
    pub static CHANGE_REVIEW_PANEL_STATE: RefCell<ReviewPanelState> =
        RefCell::new(ReviewPanelState::default());
}

pub fn clear_comment_review_session() {
    replace_comment_review_session(HostCommentReviewSession::default());
}

pub fn read_comment_review_session() -> HostCommentReviewSession {
    COMMENT_REVIEW_SESSION.with(|session| session.borrow().clone())
}

fn replace_comment_review_session(next: HostCommentReviewSession) -> HostCommentReviewSession {
    COMMENT_REVIEW_SESSION.with(|session| {
        *session.borrow_mut() = next.clone();
    });
    next
}

fn update_comment_review_session(
    update: impl FnOnce(&mut HostCommentReviewSession),
) -> HostCommentReviewSession {
    let mut next = read_comment_review_session();
    update(&mut next);
    replace_comment_review_session(next)
}

pub fn set_comment_review_panel_open(panel_open: bool) -> HostCommentReviewSession {
    update_comment_review_session(|session| {
        session.panel_open = panel_open;
    })
}

pub fn toggle_comment_review_panel() -> HostCommentReviewSession {
    update_comment_review_session(|session| {
        session.panel_open = !session.panel_open;
    })
}

pub fn set_comment_review_scope(scope: HostCommentReviewScope) -> HostCommentReviewSession {
    update_comment_review_session(|session| {
        session.scope = scope;
    })
}

pub fn set_comment_review_query(query: String) -> HostCommentReviewSession {
    update_comment_review_session(|session| {
        session.query = query;
    })
}

pub fn select_comment_review_comment(
    selected_comment_id: Option<String>,
) -> HostCommentReviewSession {
    update_comment_review_session(|session| {
        session.selected_comment_id = selected_comment_id;
    })
}

// ── Change-Review Panel State (ReviewSession) ───────────────────

pub fn clear_change_review_panel_state() -> ReviewPanelState {
    let next = ReviewPanelState::default();
    CHANGE_REVIEW_PANEL_STATE.with(|state| {
        *state.borrow_mut() = next.clone();
    });
    next
}

pub fn read_change_review_panel_state() -> ReviewPanelState {
    CHANGE_REVIEW_PANEL_STATE.with(|state| state.borrow().clone())
}

fn update_change_review_panel_state(
    update: impl FnOnce(&mut ReviewPanelState),
) -> ReviewPanelState {
    CHANGE_REVIEW_PANEL_STATE.with(|state| {
        let mut s = state.borrow_mut();
        update(&mut s);
        s.clone()
    })
}

pub fn set_change_review_panel_open(panel_open: bool) -> ReviewPanelState {
    update_change_review_panel_state(|state| {
        state.panel_open = panel_open;
    })
}

pub fn toggle_change_review_panel() -> ReviewPanelState {
    update_change_review_panel_state(|state| {
        state.panel_open = !state.panel_open;
    })
}

pub fn set_change_review_scope(scope: ReviewPanelScope) -> ReviewPanelState {
    update_change_review_panel_state(|state| {
        state.scope = scope;
    })
}

pub fn set_change_review_query(query: String) -> ReviewPanelState {
    update_change_review_panel_state(|state| {
        state.query = query.trim().to_string();
    })
}

pub fn select_change_review_patch(selected_patch_key: Option<String>) -> ReviewPanelState {
    update_change_review_panel_state(|state| {
        state.selected_patch_key = selected_patch_key;
    })
}

pub fn clear_selected_patch_if_matches(patch_key: &str) {
    let _ = update_change_review_panel_state(|state| {
        if state.selected_patch_key.as_deref() == Some(patch_key) {
            state.selected_patch_key = None;
        }
    });
}

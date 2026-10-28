/**
 * ADR-0050 Contract — Single Editor State Authority (`EDITOR_MODE_STATE`).
 *
 * Enforces:
 * 1. `crates/pdf-viewer-ui/src/editor/editor_store.rs` must NOT store redundant
 *    `SESSION_STATE: Cell<SessionState>` or `ACTIVE_BLOCK_ID: RefCell<Option<String>>`
 *    or manual dual-write helpers (`set_state`, `set_active_block_id`,
 *    `transition_to_*`, `transition_switch_block`, `transition_save_complete`).
 *    Instead, `read_state()` and `read_active_block_id()` must be derived projections
 *    of `crate::editor::session::EDITOR_MODE_STATE` (matching `FindSessionState`,
 *    `ReviewSessionState`, `ViewerSessionState`, and `ZoomSessionState`).
 * 2. `crates/pdf-viewer-ui/src/editor/session/session.rs` is the single writer for
 *    editor mode and active block lifecycle (`reset_editor_mode`,
 *    `set_text_edit_enabled`, `open_paragraph_editor`, `close_active_editor`),
 *    notifying `editor_store::notify_transition` after releasing the `RefMut` borrow,
 *    and must not expose the unreferenced `set_active_edit_paragraph` bypass writer.
 * 3. `crates/pdf-viewer-ui/src/editor/editor_api/session.rs` must not manually
 *    call `editor_store::set_state` or `editor_store::transition_to_*`.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '../..');

describe('ADR-0050: single editor state authority (no dual state-machine drift)', () => {
    it('editor_store.rs derives state and active_block_id from session::EDITOR_MODE_STATE without redundant cells', () => {
        const src = readFileSync(
            resolve(REPO_ROOT, 'crates/pdf-viewer-ui/src/editor/editor_store.rs'),
            'utf8',
        );

        expect(src).not.toMatch(/\bstatic\s+SESSION_STATE\b/);
        expect(src).not.toMatch(/\bstatic\s+ACTIVE_BLOCK_ID\b/);
        expect(src).not.toMatch(/\bpub\s+fn\s+set_state\b/);
        expect(src).not.toMatch(/\bpub\s+fn\s+set_active_block_id\b/);
        expect(src).not.toMatch(/\bpub\s+fn\s+transition_to_/);
        expect(src).not.toMatch(/\bpub\s+fn\s+transition_switch_block\b/);
        expect(src).not.toMatch(/\bpub\s+fn\s+transition_save_complete\b/);
        expect(src).toMatch(/\bpub\s+fn\s+read_state\s*\(\)\s*->\s*SessionState\b/);
        expect(src).toMatch(/\bpub\s+fn\s+read_active_block_id\s*\(\)\s*->\s*Option<String>/);
        expect(src).toMatch(/\bnotify_transition\b/);
    });

    it('session.rs removes dead set_active_edit_paragraph bypass and notifies editor_store on transitions', () => {
        const src = readFileSync(
            resolve(REPO_ROOT, 'crates/pdf-viewer-ui/src/editor/session/session.rs'),
            'utf8',
        );

        expect(src).not.toMatch(/\bpub\s+fn\s+set_active_edit_paragraph\b/);
        expect(src).toMatch(/\bpub\s+fn\s+derive_session_state\b/);
        expect(src).toMatch(/\bnotify_transition\b/);
    });

    it('editor_api/session.rs does not manually dual-write editor_store state transitions', () => {
        const src = readFileSync(
            resolve(REPO_ROOT, 'crates/pdf-viewer-ui/src/editor/editor_api/session.rs'),
            'utf8',
        );

        expect(src).not.toMatch(/editor_store::set_state\b/);
        expect(src).not.toMatch(/editor_store::set_active_block_id\b/);
        expect(src).not.toMatch(/editor_store::transition_to_/);
        expect(src).not.toMatch(/editor_store::transition_switch_block\b/);
        expect(src).not.toMatch(/editor_store::transition_save_complete\b/);
    });
});

/**
 * Contract — the zoom state write entry is crate-private.
 *
 * ADR-0001 makes `ZOOM_STATE` the single zoom authority; ADR-0019 forbids the
 * render-side actor from writing it. That invariant is currently held by
 * discipline (code review), not structure: `ZOOM_STATE` and its write helpers
 * (`with_zoom_state_mut`, `reset_zoom_state`) were declared `pub`, so the
 * authority could be reached by any future Rust consumer without review.
 *
 * `pdf-viewer-ui` is a cdylib with zero Rust consumers (workspace
 * `default-members` excludes it; `src-tauri` does not depend on it). Every
 * accessor's callers are crate-internal, so the write entry belongs at
 * `pub(crate)`: it keeps the door shut against a future `pub` widening while
 * read accessors stay reachable. This is the §六 第三批 "ZOOM_STATE 写入口
 * pub(crate) 化" item, guarded by the repo's established source-contract
 * style (hot_path_logging / zoom_raf_contract).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ZOOM_STORE = resolve(
    __dirname,
    '../../crates/pdf-viewer-ui/src/zoom/zoom_store.rs',
);

const src = readFileSync(ZOOM_STORE, 'utf8');

describe('ZOOM_STATE write entry is crate-private (refactor §六 第三批)', () => {
    it('the ZOOM_STATE static is not part of the public surface', () => {
        // A bare `pub static ZOOM_STATE` exposes the raw RefCell authority;
        // `pub(crate)` keeps it reachable in-crate but off the public API.
        expect(src).not.toMatch(/\bpub static ZOOM_STATE\b/);
        expect(src).toMatch(/\bpub\(crate\) static ZOOM_STATE\b/);
    });

    it('the mutable write helper is crate-private', () => {
        expect(src).not.toMatch(/\bpub fn with_zoom_state_mut\b/);
        expect(src).toMatch(/\bpub\(crate\) fn with_zoom_state_mut\b/);
    });

    it('the reset write entry is crate-private', () => {
        expect(src).not.toMatch(/\bpub fn reset_zoom_state\b/);
        expect(src).toMatch(/\bpub\(crate\) fn reset_zoom_state\b/);
    });

    it('read accessors remain crate-reachable (reads are not the risk)', () => {
        // The read helpers must stay usable by the editor/present layers that
        // legitimately project zoom state.
        expect(src).toMatch(/\bpub\(crate\) fn read_zoom_state\b/);
        expect(src).toMatch(/\bpub\(crate\) fn with_zoom_state\b/);
        expect(src).toMatch(/\bpub\(crate\) fn read_zoom_session_state\b/);
    });

    it('no bare `pub fn` remains in the store (single visibility regime)', () => {
        const bare = src.match(/^\s*pub fn /gm) ?? [];
        expect(bare).toEqual([]);
    });
});

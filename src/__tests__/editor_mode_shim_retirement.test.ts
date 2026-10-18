/**
 * Contract — retire three edge dead/shallow surfaces (architecture-review-2026-10-18 §A).
 *
 * Deletion test (codebase-design: delete the module; if complexity vanishes it
 * was a pass-through): these three carry zero behaviour of their own.
 *
 *   A1 `crates/pdf-viewer-ui/src/commands.rs`
 *        Not wired into any `mod` tree; `PdfEditCommand` has zero callers.
 *   A2 `crates/pdf-viewer-core/src/render/facade_types.rs`
 *        `ViewportLayoutRequest` / `ViewportTileRequest` have zero callers.
 *   A3 `crates/pdf-viewer-ui/src/editor/mode.rs`
 *        Eight `pub fn`s that are same-signature renames of `editor::session::*`
 *        (interface == implementation, depth ≈ 0). `read_active_edit_paragraph`
 *        and `read_active_editor_target` are additionally zero-caller. Callers
 *        move to the canonical `crate::editor::session::*` paths, which
 *        `editor/session/mod.rs` already `pub use session::*`-re-exports.
 *
 * Source-scan (the wasm edge has no runtime harness for these). Written
 * TDD-red before removal (files present / mode referenced → red).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';

const UI_SRC = resolve(__dirname, '../../crates/pdf-viewer-ui/src');
const CORE_SRC = resolve(__dirname, '../../crates/pdf-viewer-core/src');

function rustFiles(dir: string, acc: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
        const p = join(dir, entry);
        if (statSync(p).isDirectory()) rustFiles(p, acc);
        else if (entry.endsWith('.rs')) acc.push(p);
    }
    return acc;
}

const UI_SOURCES = () => rustFiles(UI_SRC).map((f) => readFileSync(f, 'utf8')).join('\n');
const CORE_SOURCES = () => rustFiles(CORE_SRC).map((f) => readFileSync(f, 'utf8')).join('\n');

describe('edge dead/shallow surfaces are retired (review §A1/A2/A3)', () => {
    // ── A1: orphan commands.rs ──────────────────────────────────────────
    it('A1: commands.rs is gone and PdfEditCommand is unreferenced', () => {
        expect(existsSync(resolve(UI_SRC, 'commands.rs'))).toBe(false);
        expect(UI_SOURCES()).not.toMatch(/\bPdfEditCommand\b/);
        const lib = readFileSync(resolve(UI_SRC, 'lib.rs'), 'utf8');
        expect(lib).not.toMatch(/pub mod commands\b/);
    });

    // ── A2: zero-caller facade_types.rs ─────────────────────────────────
    it('A2: facade_types.rs is gone and its DTOs are unreferenced', () => {
        expect(existsSync(resolve(CORE_SRC, 'render/facade_types.rs'))).toBe(false);
        const core = CORE_SOURCES();
        expect(core).not.toMatch(/\bViewportLayoutRequest\b/);
        expect(core).not.toMatch(/\bViewportTileRequest\b/);
        const renderMod = readFileSync(resolve(CORE_SRC, 'render/mod.rs'), 'utf8');
        expect(renderMod).not.toMatch(/pub mod facade_types\b/);
    });

    // ── A3: pure rename-forwarding layer editor/mode.rs ─────────────────
    it('A3: editor/mode.rs is gone and no source references editor::mode', () => {
        expect(existsSync(resolve(UI_SRC, 'editor/mode.rs'))).toBe(false);
        expect(UI_SOURCES()).not.toMatch(/crate::editor::mode\b/);
        const editorMod = readFileSync(resolve(UI_SRC, 'editor/mod.rs'), 'utf8');
        expect(editorMod).not.toMatch(/pub mod mode\b/);
    });

    it('A3: the canonical editor::session symbols survive and are used', () => {
        const session = readFileSync(resolve(UI_SRC, 'editor/session/session.rs'), 'utf8');
        for (const fn of [
            'active_editor_state',
            'is_text_edit_enabled',
            'set_text_edit_enabled',
            'close_active_editor',
            'set_active_edit_paragraph',
            'reset_editor_mode',
        ]) {
            expect(session).toMatch(new RegExp(`pub fn ${fn}\\b`));
        }
        // Callers now cross the canonical seam, not the removed rename layer.
        expect(UI_SOURCES()).toMatch(/crate::editor::session::/);
    });

    it('A3: the two zero-caller rename functions are not resurrected anywhere', () => {
        const ui = UI_SOURCES();
        expect(ui).not.toMatch(/\bread_active_edit_paragraph\b/);
        expect(ui).not.toMatch(/\bread_active_editor_target\b/);
    });
});

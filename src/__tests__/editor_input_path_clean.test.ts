/**
 * Contract — the editor input path carries no unconditional diagnostic debris
 * (AGENTS.md §〇.5 热路径洁净; ADR-0013/0022 precedent: the error stream is
 * reserved for real faults, tracing is Rust-side structured logging).
 *
 * Two `console.log('[CARET-DIAG]', …)` sites survived from the caret
 * misalignment fix (commit 6281199, 2026-05-18) and were never retired:
 *
 *   - `editor/index.ts` `onBeforeInputRequested` — fires on EVERY keystroke,
 *     unconditionally allocating a 5-field diagnostic object before the
 *     command is applied. This is the editor hot path: every keystroke also
 *     drives `renderActiveEditor` and can trigger `renderCurrentPage`.
 *   - `editor/index.ts` `setupActiveEditor` — fires on editor open.
 *
 * The file's own policy (its `logNode` handler) states: "Diagnostics removed —
 * Rust structured logging handles this". The caret state these logs carried is
 * already traceable via `chain_trace!` on the Rust side (`cmd.backspace` et
 * al.) and via the gated `emitPdfDiagnostic` channels if ever needed again.
 *
 * The caret-sync FIX itself (`api.syncInput` before `api.applyCommand`) is
 * behavior and stays untouched — only the debris goes.
 *
 * Source-scan. Written TDD-red before removal (debris present → red).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';

const EDITOR_BRIDGE = resolve(__dirname, '../bridge/editor');

function tsFiles(dir: string, acc: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
        const p = join(dir, entry);
        if (statSync(p).isDirectory()) tsFiles(p, acc);
        else if (entry.endsWith('.ts')) acc.push(p);
    }
    return acc;
}

const EDITOR_SOURCES = () =>
    tsFiles(EDITOR_BRIDGE).map((f) => readFileSync(f, 'utf8')).join('\n');

describe('editor input path is free of unconditional diagnostics (gate §〇.5)', () => {
    it('the CARET-DIAG debris marker is gone from the editor bridge', () => {
        expect(EDITOR_SOURCES()).not.toMatch(/CARET-DIAG/);
    });

    it('no unconditional console logging exists in the editor input path', () => {
        // The editor bridge's stated policy: Rust structured logging handles
        // diagnostics. The error stream stays reserved for real faults —
        // anything of that kind must go through the gated emitPdfDiagnostic.
        expect(EDITOR_SOURCES()).not.toMatch(/\bconsole\.(log|debug|info)\s*\(/);
    });
});

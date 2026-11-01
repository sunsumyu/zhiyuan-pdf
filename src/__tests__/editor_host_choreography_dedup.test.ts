/**
 * Contract — the editor host's command-forwarding choreography must be written
 * once (audit §B1 first slice; Fowler Duplicated Code).
 *
 * 2026-11-01 forensics on `src/bridge/editor/index.ts` (887 lines):
 *
 *   N1  "caret-sync → applyCommand → caret write-back → renderActiveEditor"
 *       appears twice, byte-identical except the `insertedText` argument:
 *       `onNavigationRequested` (:148) and `onBeforeInputRequested` (:163).
 *   N2  "suppressBlurCommitForRender → save selection → renderCurrentPage →
 *       refocus + restore selection" appears twice: the tail of
 *       `onBeforeInputRequested` (:184) and `applyFormatAction` (:778).
 *   N3  `snapshotHostOverlays` (editor_host_view.ts) is a diagnostic snapshot
 *       helper with zero callers since inception (2026-05-06), plus a dead
 *       import in index.ts.
 *
 * Each choreography must exist exactly once. Written TDD-red before extraction.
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

const index = () => readFileSync(resolve(EDITOR_BRIDGE, 'index.ts'), 'utf8');
const allSources = () =>
    tsFiles(EDITOR_BRIDGE).map((f) => readFileSync(f, 'utf8')).join('\n');

function occurrences(src: string, needle: string): number {
    return src.split(needle).length - 1;
}

describe('editor host choreography is written once (review §B1 slice 1)', () => {
    it('applyCommandWithCaretSync exists and api.applyCommand is called exactly once', () => {
        const src = index();
        expect(src).toMatch(/function applyCommandWithCaretSync\b/);
        expect(occurrences(src, 'api.applyCommand(')).toBe(1);
    });

    it('renderCurrentPagePreservingEditorFocus exists and is the single blur-suppress site', () => {
        const src = index();
        expect(src).toMatch(/function renderCurrentPagePreservingEditorFocus\b/);
        expect(occurrences(src, 'suppressBlurCommitForRender = true')).toBe(1);
        expect(occurrences(src, "renderCurrentPage('editorVisibility')")).toBe(1);
    });

    it('both call sites delegate to the shared choreography', () => {
        const src = index();
        expect(occurrences(src, 'applyCommandWithCaretSync(')).toBeGreaterThanOrEqual(3); // def + 2 callers
        expect(occurrences(src, 'renderCurrentPagePreservingEditorFocus(')).toBe(3); // def + 2 callers
    });

    it('the caret-sync fix semantics survive the extraction', () => {
        // The 2026-05-18 fix (commit 6281199): sync the host caret to Rust
        // BEFORE applying the command — order is the behavior.
        const src = index();
        const helper = src.slice(
            src.indexOf('function applyCommandWithCaretSync'),
            src.indexOf('function renderCurrentPagePreservingEditorFocus'),
        );
        const syncIdx = helper.indexOf('api.syncInput(');
        const applyIdx = helper.indexOf('api.applyCommand(');
        expect(syncIdx).toBeGreaterThan(-1);
        expect(applyIdx).toBeGreaterThan(syncIdx);
    });

    it('the dead diagnostic probe snapshotHostOverlays is retired', () => {
        expect(allSources()).not.toMatch(/snapshotHostOverlays/);
    });
});

/**
 * ADR-0052 Contract — Rust Sovereignty over Review Panel State & Text Diff,
 * plus Zero-`NotImplemented` `EditorSession` Surface.
 *
 * Enforces:
 * 1. `src/bridge/review/pdf_review_controller.ts` and `review_wasm_facade.ts`
 *    no longer hold `ReviewUiState`, `matchesReviewQuery`, `computeVisibleChanges`,
 *    `summarizeText`, or broken `callRawWasm('locate_review_change')` in TS;
 *    all Review panel state, filtering, summary formatting, and `locate` live in
 *    Rust (`ReviewSession` in `crates/pdf-viewer-ui/src/review/review_api.rs`).
 * 2. `src/bridge/ai/resume_ai_diff_preview.ts` no longer implements CJK/ASCII
 *    regex tokenization (`tokenizeForDiff`) or the O(N*M) LCS diff table
 *    (`buildDiffTokens`) in TS; pure text diff lives in
 *    `crates/pdf-viewer-core/src/text/diff.rs` and is exposed via WASM.
 * 3. `EditorSession` (`crates/pdf-viewer-ui/src/editor/editor_api/session.rs`)
 *    has zero `EditorError::NotImplemented` stubs: `clientToPage`, `pageToClient`,
 *    `getTextContent`, `copy`, `cut`, `paste`, `exportPatch`, and `importPatch`
 *    have real Rust implementations, while the 6 unbacked freeform block/line
 *    stubs (`addTextBlock`, `deleteTextBlock`, `resizeTextBlock`, `moveTextBlock`,
 *    `getTextLines`, `getCharRects`) are retired.
 * 4. `NotImplemented` error variants are retired from `editor_types.rs`,
 *    `document_types.rs`, and `annotation_types.rs`.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '../..');

describe('ADR-0052: Rust sovereignty (Review & Diff) and EditorSession completion', () => {
    it('moves Review panel state, filtering, and locateChange from TS into Rust ReviewSession', () => {
        const reviewCtrl = readFileSync(
            resolve(REPO_ROOT, 'src/bridge/review/pdf_review_controller.ts'),
            'utf8',
        );
        expect(reviewCtrl).not.toMatch(/\bfunction matchesReviewQuery\b/);
        expect(reviewCtrl).not.toMatch(/\bfunction computeVisibleChanges\b/);
        expect(reviewCtrl).not.toMatch(/\bfunction summarizeText\b/);
        expect(reviewCtrl).not.toMatch(/\blet state:\s*ReviewUiState\b/);

        const reviewFacade = readFileSync(
            resolve(REPO_ROOT, 'src/bridge/review/review_wasm_facade.ts'),
            'utf8',
        );
        expect(reviewFacade).not.toContain('locate_review_change');
        expect(reviewFacade).not.toMatch(/\bfunction callRawWasm\b/);

        const reviewApi = readFileSync(
            resolve(REPO_ROOT, 'crates/pdf-viewer-ui/src/review/review_api.rs'),
            'utf8',
        );
        for (const jsName of [
            'locate',
            'readPanelView',
            'togglePanel',
            'setPanelOpen',
            'setScope',
            'setQuery',
            'selectPatch',
            'clearPanel',
        ]) {
            expect(reviewApi).toContain(`js_name = "${jsName}"`);
        }
    });

    it('moves CJK/ASCII tokenization and LCS diff computation from TS into pdf-viewer-core', () => {
        const coreDiffPath = resolve(
            REPO_ROOT,
            'crates/pdf-viewer-core/src/text/diff.rs',
        );
        expect(existsSync(coreDiffPath)).toBe(true);

        const coreDiff = readFileSync(coreDiffPath, 'utf8');
        expect(coreDiff).toMatch(/pub fn tokenize_for_diff\b/);
        expect(coreDiff).toMatch(/pub fn build_diff_tokens\b/);
        expect(coreDiff).toMatch(/pub fn count_diff_stats\b/);

        const tsDiff = readFileSync(
            resolve(REPO_ROOT, 'src/bridge/ai/resume_ai_diff_preview.ts'),
            'utf8',
        );
        expect(tsDiff).not.toMatch(/\bfunction tokenizeForDiff\b/);
        expect(tsDiff).not.toMatch(/\bfunction buildDiffTokens\b/);
    });

    it('implements real Rust methods on EditorSession and retires all 6 unbacked stubs', () => {
        const sessionRs = readFileSync(
            resolve(REPO_ROOT, 'crates/pdf-viewer-ui/src/editor/editor_api/session.rs'),
            'utf8',
        );
        expect(sessionRs).not.toContain('NotImplemented');

        for (const retiredStub of [
            'addTextBlock',
            'deleteTextBlock',
            'resizeTextBlock',
            'moveTextBlock',
            'getTextLines',
            'getCharRects',
        ]) {
            expect(sessionRs).not.toContain(retiredStub);
        }

        const tsEditorApi = readFileSync(
            resolve(REPO_ROOT, 'src/bridge/editor/api.ts'),
            'utf8',
        );
        for (const retiredStub of [
            'addTextBlock',
            'deleteTextBlock',
            'resizeTextBlock',
            'moveTextBlock',
            'getTextLines',
            'getCharRects',
        ]) {
            expect(tsEditorApi).not.toContain(retiredStub);
        }
    });

    it('retires NotImplemented error variants across core domain error enums', () => {
        for (const relPath of [
            'crates/pdf-viewer-core/src/edit/editor_types.rs',
            'crates/pdf-viewer-core/src/document/document_types.rs',
            'crates/pdf-viewer-core/src/annotation/annotation_types.rs',
        ]) {
            const content = readFileSync(resolve(REPO_ROOT, relPath), 'utf8');
            expect(content).not.toMatch(/\bNotImplemented\b/);
        }
    });
});

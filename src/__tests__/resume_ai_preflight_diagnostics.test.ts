/**
 * TDD contract tests for structured `validateOnly` / `validatePatchPreflight`
 * diagnostics modeled on JiGuang PDF's `pageContent` error protocol (§3.3):
 * - Maps EditorError types into specific `failureCode`, `retryable`, and `nextAction`.
 */
import { describe, expect, it, vi } from 'vitest';

const mockValidatePatch = vi.fn();

vi.mock('../bridge/shared/session_singletons', () => ({
    getDocumentSession: () => null,
    getReviewSession: () => null,
}));

vi.mock('../bridge/shared/wasm_loader', () => ({
    getWasmApi: () => ({
        EditorSession: class {
            validatePatch(patch: unknown) {
                return mockValidatePatch(patch);
            }
        },
    }),
}));

import { validatePatchPreflight } from '../bridge/ai/resume_ai_planner';

describe('Structured validatePatchPreflight diagnostics', () => {
    it('maps notFound to TARGET_NOT_FOUND (non-retryable, refresh-page-content)', () => {
        mockValidatePatch.mockReturnValueOnce({
            ok: false,
            error: { type: 'notFound', message: 'region missing' },
            render: false,
        });

        const res = validatePatchPreflight({ patchKey: '0:r1' });
        expect(res.ok).toBe(false);
        expect(res.failureCode).toBe('TARGET_NOT_FOUND');
        expect(res.retryable).toBe(false);
        expect(res.nextAction).toBe('refresh-page-content');
    });

    it('maps invalidState originalText mismatch to ORIGINAL_TEXT_MISMATCH', () => {
        mockValidatePatch.mockReturnValueOnce({
            ok: false,
            error: { type: 'invalidState', message: 'originalText mismatch for r1' },
            render: false,
        });

        const res = validatePatchPreflight({ patchKey: '0:r1' });
        expect(res.ok).toBe(false);
        expect(res.failureCode).toBe('ORIGINAL_TEXT_MISMATCH');
        expect(res.retryable).toBe(false);
        expect(res.nextAction).toBe('refresh-page-content');
    });

    it('maps generic invalidState to EDIT_DENIED', () => {
        mockValidatePatch.mockReturnValueOnce({
            ok: false,
            error: { type: 'invalidState', message: 'session locked' },
            render: false,
        });

        const res = validatePatchPreflight({ patchKey: '0:r1' });
        expect(res.ok).toBe(false);
        expect(res.failureCode).toBe('EDIT_DENIED');
        expect(res.retryable).toBe(false);
        expect(res.nextAction).toBe('check-edit-state');
    });

    it('maps thrown exceptions to retryable PREFLIGHT_ERROR', () => {
        mockValidatePatch.mockImplementationOnce(() => {
            throw new Error('WASM not initialized yet');
        });

        const res = validatePatchPreflight({ patchKey: '0:r1' });
        expect(res.ok).toBe(false);
        expect(res.failureCode).toBe('PREFLIGHT_ERROR');
        expect(res.retryable).toBe(true);
        expect(res.nextAction).toBe('retry-after-init');
    });

    it('maps missing ToUnicode font errors to UNENCODABLE_FONT_MISSING_TOUNICODE (non-retryable)', () => {
        mockValidatePatch.mockReturnValueOnce({
            ok: false,
            error: {
                type: 'invalidState',
                message: 'UNENCODABLE_FONT_MISSING_TOUNICODE: font lacks ToUnicode CMap',
            },
            render: false,
        });

        const res = validatePatchPreflight({ patchKey: '0:r1' });
        expect(res.ok).toBe(false);
        expect(res.failureCode).toBe('UNENCODABLE_FONT_MISSING_TOUNICODE');
        expect(res.retryable).toBe(false);
        expect(res.nextAction).toBe('manual-edit-or-replace-font');
    });
});

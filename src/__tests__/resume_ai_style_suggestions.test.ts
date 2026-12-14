/**
 * TDD contract tests for AI rich-text `style` suggestions (bold/italic/underline/color/fontSize).
 * Modeled on JiGuang PDF's `style` op protocol (§3.1) and aligned with EditorFormatAction.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockDocumentSession = {
    readEditableRegions: vi.fn(),
    buildRegionPatch: vi.fn(),
    applyPatch: vi.fn(),
};
const mockEditorSession = {
    validatePatch: vi.fn(),
};

vi.mock('../bridge/shared/session_singletons', () => ({
    getDocumentSession: () => mockDocumentSession,
    getReviewSession: () => null,
}));

vi.mock('../bridge/shared/wasm_loader', () => ({
    getWasmApi: () => ({
        EditorSession: class {
            validatePatch(patch: unknown) {
                return mockEditorSession.validatePatch(patch);
            }
        },
    }),
}));

import { planResumeAiEditsWith } from '../bridge/ai/resume_ai_planner';

describe('AI rich-text style suggestions contract', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockDocumentSession.readEditableRegions.mockReturnValue([
            {
                pageIndex: 0,
                regionId: 'region-title',
                kind: 'paragraph-region',
                text: '核心技术栈',
            },
        ]);
        mockDocumentSession.buildRegionPatch.mockImplementation(
            (pageIndex: number, regionId: string, kind: string, originalText: string, newText: string) => ({
                patchKey: `${pageIndex}:${regionId}`,
                pageIndex,
                regionId,
                originalText,
                newText,
                source: kind,
                snapshot: {},
                targetIndices: [0],
            }),
        );
        mockEditorSession.validatePatch.mockReturnValue({ ok: true, data: null, render: false });
    });

    it('accepts style-only edits even when suggestedText equals originalText', async () => {
        const res = await planResumeAiEditsWith(
            {
                apiKey: 'k',
                currentPage: 0,
                history: [],
                path: 'C:\\resume.pdf',
                prompt: '把标题加粗改成深蓝色 14 号字',
                scope: 'current-page',
            },
            async () =>
                JSON.stringify({
                    reply: '已为标题生成样式建议',
                    edits: [
                        {
                            regionId: 'region-title',
                            originalText: '核心技术栈',
                            summary: '突出小标题层级',
                            style: {
                                bold: true,
                                color: '#1D4ED8',
                                fontSize: 14,
                            },
                        },
                    ],
                }),
        );

        expect(res.suggestions).toHaveLength(1);
        expect(res.suggestions[0].suggestedText).toBe('核心技术栈');
        expect(res.suggestions[0].style).toEqual({
            bold: true,
            color: '#1D4ED8',
            fontSize: 14,
        });
    });

    it('rejects invalid color hex and out-of-range fontSize with warnings', async () => {
        const res = await planResumeAiEditsWith(
            {
                apiKey: 'k',
                currentPage: 0,
                history: [],
                path: 'C:\\resume.pdf',
                prompt: '调整样式',
                scope: 'current-page',
            },
            async () =>
                JSON.stringify({
                    reply: '尝试调整样式',
                    edits: [
                        {
                            regionId: 'region-title',
                            originalText: '核心技术栈',
                            suggestedText: '核心技术栈（更新）',
                            style: {
                                italic: true,
                                color: 'not-a-color',
                                fontSize: 200,
                            },
                        },
                    ],
                }),
        );

        expect(res.suggestions).toHaveLength(1);
        expect(res.suggestions[0].style).toEqual({ italic: true });
        expect(res.warnings?.some((w) => w.includes('INVALID_STYLE_COLOR'))).toBe(true);
        expect(res.warnings?.some((w) => w.includes('INVALID_STYLE_FONT_SIZE'))).toBe(true);
    });
});

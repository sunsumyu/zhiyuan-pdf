/**
 * Phase 5 contract tests for whole-document multi-page AI PDF edit planning.
 *
 * Guarantees:
 * - Same `regionId` appearing on different pages never collides (`${pageIndex}:${regionId}`).
 * - Active-page edits are preflighted via `buildRegionPatch` + `validatePatch`.
 * - Off-page edits do NOT fail with PATCH_BUILD_FAILED when only the active page
 *   is cached in WASM; they carry a scoped placeholder patch for `resume_ai_apply.ts`
 *   to materialize via `editRegionText` after navigating to `suggestion.pageIndex`.
 * - Documents longer than 20 pages are capped with a `WHOLE_DOC_PAGE_CAP` warning.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import {
    planResumeAiEdits,
    submitResumeAiPrompt,
} from '../bridge/ai/resume_ai_client';

describe('Phase 5 whole-document AI PDF edit planning contract', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockDocumentSession.readEditableRegions.mockReturnValue([
            {
                pageIndex: 0,
                regionId: 'region-1',
                kind: 'paragraph-region',
                text: '第一页后端开发经验',
            },
        ]);
        mockDocumentSession.buildRegionPatch.mockImplementation(
            (pageIndex: number, regionId: string, kind: string, originalText: string, newText: string) => {
                if (pageIndex !== 0) {
                    // Simulates WASM single-page cache: only page 0 is currently loaded.
                    return null;
                }
                return {
                    patchKey: `${pageIndex}:${regionId}`,
                    pageIndex,
                    regionId,
                    originalText,
                    newText,
                    source: kind,
                    snapshot: {},
                    targetIndices: [0],
                };
            },
        );
        mockEditorSession.validatePatch.mockReturnValue({ ok: true, data: null, render: false });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('disambiguates identical regionIds across pages and creates suggestions for both pages', async () => {
        const loadPageRegions = vi.fn(async (pageIndex: number) => {
            if (pageIndex === 0) {
                return [
                    {
                        pageIndex: 0,
                        regionId: 'region-1',
                        kind: 'paragraph-region' as const,
                        text: '第一页后端开发经验',
                    },
                ];
            }
            return [
                {
                    pageIndex: 1,
                    regionId: 'region-1',
                    kind: 'paragraph-region' as const,
                    text: '第二页系统架构经验',
                },
            ];
        });

        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                candidates: [
                    {
                        content: {
                            parts: [
                                {
                                    text: JSON.stringify({
                                        reply: '已完成整份简历 2 页统一润色',
                                        edits: [
                                            {
                                                pageIndex: 0,
                                                regionId: 'region-1',
                                                originalText: '第一页后端开发经验',
                                                suggestedText: '主导高可用后端服务开发',
                                                summary: '强化第一页量化描述',
                                            },
                                            {
                                                pageIndex: 1,
                                                regionId: 'region-1',
                                                originalText: '第二页系统架构经验',
                                                suggestedText: '主导分布式系统架构演进',
                                                summary: '统一第二页表达风格',
                                            },
                                        ],
                                    }),
                                },
                            ],
                        },
                    },
                ],
            }),
        });
        vi.stubGlobal('fetch', fetchMock);

        const result = await planResumeAiEdits({
            apiKey: 'test-key',
            currentPage: 0,
            pageCount: 2,
            loadPageRegions,
            history: [],
            path: 'C:\\resume.pdf',
            prompt: '统一润色整份简历',
            scope: 'whole-document',
        });

        expect(loadPageRegions).toHaveBeenCalledTimes(2);
        expect(result.suggestions).toHaveLength(2);
        expect(result.suggestions[0].pageIndex).toBe(0);
        expect(result.suggestions[0].suggestedText).toBe('主导高可用后端服务开发');
        expect(result.suggestions[1].pageIndex).toBe(1);
        expect(result.suggestions[1].suggestedText).toBe('主导分布式系统架构演进');
        expect(result.suggestions[1].patch.patchKey).toBe('1:region-1');
        // Active page (0) preflighted via validatePatch; off-page (1) deferred safely.
        expect(mockEditorSession.validatePatch).toHaveBeenCalledTimes(1);
    });

    it('rejects off-page originalText mismatch with ORIGINAL_TEXT_MISMATCH warning', async () => {
        const loadPageRegions = vi.fn(async (pageIndex: number) => [
            {
                pageIndex,
                regionId: 'region-1',
                kind: 'paragraph-region' as const,
                text: pageIndex === 0 ? '第一页原文' : '第二页真实原文',
            },
        ]);

        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: async () => ({
                    candidates: [
                        {
                            content: {
                                parts: [
                                    {
                                        text: JSON.stringify({
                                            reply: '检查结果',
                                            edits: [
                                                {
                                                    pageIndex: 1,
                                                    regionId: 'region-1',
                                                    originalText: '第二页错误原文',
                                                    suggestedText: '改写',
                                                },
                                            ],
                                        }),
                                    },
                                ],
                            },
                        },
                    ],
                }),
            }),
        );

        const result = await planResumeAiEdits({
            apiKey: 'test-key',
            currentPage: 0,
            pageCount: 2,
            loadPageRegions,
            history: [],
            path: 'C:\\resume.pdf',
            prompt: '优化',
            scope: 'whole-document',
        });

        expect(result.suggestions).toHaveLength(0);
        expect(result.warnings?.some((w) => w.includes('ORIGINAL_TEXT_MISMATCH'))).toBe(true);
    });

    it('caps whole-document scan at 20 pages and emits WHOLE_DOC_PAGE_CAP warning', async () => {
        const loadPageRegions = vi.fn(async (pageIndex: number) => [
            {
                pageIndex,
                regionId: 'r0',
                kind: 'paragraph-region' as const,
                text: `第${pageIndex + 1}页内容`,
            },
        ]);

        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue({
                ok: true,
                status: 200,
                json: async () => ({
                    candidates: [
                        {
                            content: {
                                parts: [{ text: JSON.stringify({ reply: 'ok', edits: [] }) }],
                            },
                        },
                    ],
                }),
            }),
        );

        const view = await submitResumeAiPrompt({
            apiKey: 'test-key',
            currentPage: 0,
            pageCount: 25,
            loadPageRegions,
            path: 'C:\\big.pdf',
            prompt: '润色',
            scope: 'whole-document',
        });

        expect(loadPageRegions).toHaveBeenCalledTimes(20);
        expect(view.notice).toContain('WHOLE_DOC_PAGE_CAP');
    });
});

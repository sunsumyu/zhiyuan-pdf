/**
 * Phase 3 contract tests for end-to-end AI PDF editing (`resume_ai_client.ts`).
 *
 * Modeled on JiGuang PDF's transactional `pageContent` protocol:
 * - Current-page editable regions are injected into the Gemini prompt.
 * - Model suggestions are parsed strictly and validated against live regions
 *   and `validatePatch` preflight (`validateOnly`) before becoming pending.
 * - Mismatched `regionId` or `originalText` is rejected with structured warning
 *   rather than silently creating a corrupt patch.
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
    applyResumeAiEdits,
    planResumeAiEdits,
    submitResumeAiPrompt,
} from '../bridge/ai/resume_ai_client';

describe('Phase 3 AI PDF editing bridge contract', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockDocumentSession.readEditableRegions.mockReturnValue([
            {
                pageIndex: 0,
                regionId: 'region-1',
                kind: 'paragraph-region',
                text: '负责后端服务开发',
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

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('planResumeAiEdits injects page regions, parses JSON fenced response, and preflights with validatePatch', async () => {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                candidates: [
                    {
                        content: {
                            parts: [
                                {
                                    text: '```json\n{"reply":"已优化表述","edits":[{"regionId":"region-1","originalText":"负责后端服务开发","suggestedText":"主导高并发后端服务架构设计","summary":"强化技术影响力","confidence":0.92}]}\n```',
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
            history: [],
            path: 'C:\\resume.pdf',
            prompt: '帮我润色后端经历',
            scope: 'current-page',
        });

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body as string);
        expect(JSON.stringify(sentBody)).toContain('region-1');
        expect(JSON.stringify(sentBody)).toContain('负责后端服务开发');

        expect(result.reply).toBe('已优化表述');
        expect(result.suggestions).toHaveLength(1);
        expect(result.suggestions[0].regionId).toBe('region-1');
        expect(result.suggestions[0].suggestedText).toBe('主导高并发后端服务架构设计');
        expect(result.suggestions[0].state).toBe('pending');
        expect(mockEditorSession.validatePatch).toHaveBeenCalledTimes(1);
    });

    it('planResumeAiEdits rejects mismatched originalText and unknown regionId with warnings', async () => {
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
                                        reply: '尝试生成建议',
                                        edits: [
                                            {
                                                regionId: 'region-1',
                                                originalText: '错误原文',
                                                suggestedText: '新文本',
                                                summary: '原文不匹配',
                                            },
                                            {
                                                regionId: 'region-missing',
                                                originalText: '负责后端服务开发',
                                                suggestedText: '新文本2',
                                                summary: '区域不存在',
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
            history: [],
            path: 'C:\\resume.pdf',
            prompt: '优化',
            scope: 'current-page',
        });

        expect(result.suggestions).toHaveLength(0);
        expect(result.warnings?.length).toBe(2);
        expect(result.warnings?.some((w) => w.includes('ORIGINAL_TEXT_MISMATCH'))).toBe(true);
        expect(result.warnings?.some((w) => w.includes('REGION_NOT_FOUND'))).toBe(true);
    });

    it('submitResumeAiPrompt populates validated suggestions on the thread view', async () => {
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
                                            reply: '已为你生成 1 条修改建议',
                                            edits: [
                                                {
                                                    regionId: 'region-1',
                                                    originalText: '负责后端服务开发',
                                                    suggestedText: '主导核心后端服务开发',
                                                    summary: '更突出主导性',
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

        const view = await submitResumeAiPrompt({
            apiKey: 'test-key',
            path: 'C:\\resume.pdf',
            prompt: '优化一下这段',
            currentPage: 0,
            scope: 'current-page',
        });

        expect(view.suggestions).toHaveLength(1);
        expect(view.suggestions[0].suggestedText).toBe('主导核心后端服务开发');
        expect(view.turns.at(-1)?.text).toBe('已为你生成 1 条修改建议');
    });

    it('applyResumeAiEdits validates before calling applyPatch', async () => {
        mockEditorSession.validatePatch.mockReturnValueOnce({
            ok: false,
            error: { type: 'invalidState', message: 'originalText mismatch' },
            render: false,
        });

        const res = await applyResumeAiEdits({
            path: 'C:\\resume.pdf',
            suggestions: [
                {
                    id: 'sug-1',
                    path: 'C:\\resume.pdf',
                    pageIndex: 0,
                    regionId: 'region-1',
                    kind: 'paragraph-region',
                    summary: 'test',
                    originalText: '旧',
                    suggestedText: '新',
                    confidence: 0.9,
                    state: 'pending',
                    patch: {
                        patchKey: '0:region-1',
                        pageIndex: 0,
                        regionId: 'region-1',
                        originalText: '旧',
                        newText: '新',
                        source: 'paragraph-region',
                        snapshot: {},
                        targetIndices: [0],
                    },
                },
            ],
        });

        expect(mockDocumentSession.applyPatch).not.toHaveBeenCalled();
        expect(res.path).toBe('C:\\resume.pdf');
    });

    it('applyResumeAiEdits refuses deferred placeholder patches with empty targetIndices', async () => {
        const res = await applyResumeAiEdits({
            path: 'C:\\resume.pdf',
            suggestions: [
                {
                    id: 'sug-deferred-1',
                    path: 'C:\\resume.pdf',
                    pageIndex: 1,
                    regionId: 'region-1',
                    kind: 'paragraph-region',
                    summary: '跨页延迟建议',
                    originalText: '旧',
                    suggestedText: '新',
                    confidence: 0.9,
                    state: 'pending',
                    patch: {
                        patchKey: '1:region-1',
                        pageIndex: 1,
                        regionId: 'region-1',
                        originalText: '旧',
                        newText: '新',
                        source: 'paragraph-region',
                        snapshot: {},
                        targetIndices: [],
                    },
                },
            ],
        });

        expect(mockDocumentSession.applyPatch).not.toHaveBeenCalled();
        expect(mockEditorSession.validatePatch).not.toHaveBeenCalled();
        expect(res.failed).toHaveLength(1);
        expect(res.failed[0].failureCode).toBe('DEFERRED_PATCH_NOT_MATERIALIZED');
    });
});

/**
 * TDD contract tests for Ticket 02 — AI annotation suggestions (`[annot-ai]` MVP).
 */
import { describe, expect, it, vi } from 'vitest';
import type { PdfPageAnnotationTarget } from '../bridge/comment/pdf_comment_contracts';
import {
    applyResumeAiAnnotation,
    planResumeAiAnnotations,
} from '../bridge/ai/resume_ai_annotations';

const SAMPLE_TARGETS: PdfPageAnnotationTarget[] = [
    {
        id: 'target-1',
        kind: 'paragraph-region',
        pageIndex: 0,
        label: '后端架构经验',
    },
    {
        id: 'target-2',
        kind: 'paragraph-region',
        pageIndex: 0,
        label: '教育背景',
    },
];

describe('Ticket 02 — [annot-ai] annotation suggestions MVP', () => {
    it('plans valid comment and highlight suggestions referencing real targets', async () => {
        const result = await planResumeAiAnnotations(
            {
                apiKey: 'k',
                path: 'C:\\resume.pdf',
                currentPage: 0,
                prompt: '帮我标记需要补充数据的段落',
                targets: SAMPLE_TARGETS,
            },
            async (_apiKey, prompt) => {
                expect(prompt).toContain('target-1');
                expect(prompt).toContain('后端架构经验');
                return JSON.stringify({
                    reply: '已生成 2 条批注建议',
                    annotations: [
                        {
                            targetId: 'target-1',
                            annotationKind: 'comment',
                            contents: '建议补充 QPS 或延迟下降百分比',
                            summary: '量化项目成果',
                        },
                        {
                            targetId: 'target-2',
                            annotationKind: 'highlight',
                            contents: '重点突出院校与专业',
                            summary: '高亮教育背景',
                        },
                    ],
                });
            },
        );

        expect(result.reply).toBe('已生成 2 条批注建议');
        expect(result.suggestions).toHaveLength(2);
        expect(result.suggestions[0]).toMatchObject({
            targetId: 'target-1',
            targetLabel: '后端架构经验',
            annotationKind: 'comment',
            contents: '建议补充 QPS 或延迟下降百分比',
            state: 'pending',
        });
        expect(result.suggestions[1].annotationKind).toBe('highlight');
        expect(result.warnings).toHaveLength(0);
    });

    it('rejects missing targetId, unsupported kind, and empty contents with structured codes', async () => {
        const result = await planResumeAiAnnotations(
            {
                apiKey: 'k',
                path: 'C:\\resume.pdf',
                currentPage: 0,
                prompt: '审阅',
                targets: SAMPLE_TARGETS,
            },
            async () =>
                JSON.stringify({
                    reply: '审阅结果',
                    annotations: [
                        {
                            targetId: 'target-missing',
                            annotationKind: 'comment',
                            contents: '不存在的目标',
                        },
                        {
                            targetId: 'target-1',
                            annotationKind: 'stamp',
                            contents: '不支持的类型',
                        },
                        {
                            targetId: 'target-2',
                            annotationKind: 'comment',
                            contents: '   ',
                        },
                    ],
                }),
        );

        expect(result.suggestions).toHaveLength(0);
        expect(result.warnings.some((w) => w.includes('ANNOT_TARGET_NOT_FOUND'))).toBe(true);
        expect(result.warnings.some((w) => w.includes('UNSUPPORTED_ANNOT_KIND'))).toBe(true);
        expect(result.warnings.some((w) => w.includes('EMPTY_ANNOT_CONTENTS'))).toBe(true);
    });

    it('applyResumeAiAnnotation transitions to applied on success and failed on error', async () => {
        const suggestion = {
            id: 'annot-1',
            path: 'C:\\resume.pdf',
            pageIndex: 0,
            targetId: 'target-1',
            targetLabel: '后端架构经验',
            annotationKind: 'comment' as const,
            contents: '补充指标',
            summary: '量化',
            state: 'pending' as const,
        };

        const applyOk = vi.fn(async () => undefined);
        const applied = await applyResumeAiAnnotation(suggestion, applyOk);
        expect(applyOk).toHaveBeenCalledWith({
            pageIndex: 0,
            targetId: 'target-1',
            annotationKind: 'comment',
            contents: '补充指标',
        });
        expect(applied.state).toBe('applied');

        const failed = await applyResumeAiAnnotation(suggestion, async () => {
            throw new Error('批注写入失败');
        });
        expect(failed.state).toBe('failed');
        expect(failed.errorMessage).toBe('批注写入失败');
    });
});

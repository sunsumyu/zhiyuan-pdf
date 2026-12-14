/**
 * TDD contract tests for applying `suggestion.style` through `EditorSession`
 * (`openRegion` → `selectAll` → `readFormatState` → `applyFormat` → `closeBlock`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockOpenRegion = vi.fn();
const mockSelectAll = vi.fn();
const mockReadFormatState = vi.fn();
const mockApplyFormat = vi.fn();
const mockCloseBlock = vi.fn();
const mockMarkApplied = vi.fn();

vi.mock('../bridge/editor/api', () => ({
    openRegion: (...args: unknown[]) => mockOpenRegion(...args),
    selectAll: (...args: unknown[]) => mockSelectAll(...args),
    readFormatState: (...args: unknown[]) => mockReadFormatState(...args),
    applyFormat: (...args: unknown[]) => mockApplyFormat(...args),
    closeBlock: (...args: unknown[]) => mockCloseBlock(...args),
}));

vi.mock('../bridge/ai/resume_ai_client', () => ({
    applyResumeAiEdits: vi.fn(),
    markResumeAiSuggestionApplied: (...args: unknown[]) => mockMarkApplied(...args),
    markResumeAiSuggestionFailed: vi.fn(),
}));

import { applySingleSuggestion, type ApplyContext } from '../bridge/ai/resume_ai_apply';
import type { ResumeAiSuggestion } from '../bridge/ai/resume_ai_types';

function makeContext(): ApplyContext {
    return {
        getViewerSession: () => ({ path: 'C:\\resume.pdf', currentPage: 0, pageCount: 1, zoom: 1 } as never),
        documentEdits: {
            editRegionText: vi.fn(),
            saveEdits: vi.fn(async () => ({ saved: true })),
        } as never,
        setCurrentPage: vi.fn(),
        logAiChain: vi.fn(),
    };
}

describe('applySingleSuggestion style wiring contract', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockOpenRegion.mockReturnValue({ ok: true, render: false });
        mockReadFormatState.mockReturnValue({
            bold: false,
            italic: true,
            underline: false,
            color: '#000000',
            fontSize: 12,
        });
        mockMarkApplied.mockResolvedValue({
            path: 'C:\\resume.pdf',
            scope: 'current-page',
            turns: [],
            suggestions: [],
            phase: 'idle',
            busy: false,
        });
    });

    it('opens the region, toggles only changed booleans, applies color/fontSize, and closes the block', async () => {
        const ctx = makeContext();
        const suggestion: ResumeAiSuggestion = {
            id: 'sug-style-1',
            path: 'C:\\resume.pdf',
            pageIndex: 0,
            regionId: 'region-title',
            kind: 'paragraph-region',
            summary: '加粗标题并调蓝',
            originalText: '核心技术栈',
            suggestedText: '核心技术栈（精简）',
            style: {
                bold: true,
                italic: true, // already true → must NOT toggle
                color: '#1D4ED8',
                fontSize: 14,
            },
            confidence: 0.9,
            state: 'pending',
            patch: {
                patchKey: '0:region-title',
                pageIndex: 0,
                regionId: 'region-title',
                originalText: '核心技术栈',
                newText: '核心技术栈（精简）',
                source: 'paragraph-region',
                snapshot: {},
                targetIndices: [0],
            },
        };

        await applySingleSuggestion(ctx, suggestion);

        expect(mockOpenRegion).toHaveBeenCalledWith({
            pageIndex: 0,
            regionId: 'region-title',
            kind: 'paragraph-region',
            originalText: '核心技术栈（精简）',
        });
        expect(mockSelectAll).toHaveBeenCalledTimes(1);
        expect(mockApplyFormat).toHaveBeenCalledWith({ type: 'toggleBold' });
        expect(mockApplyFormat).not.toHaveBeenCalledWith({ type: 'toggleItalic' });
        expect(mockApplyFormat).toHaveBeenCalledWith({ type: 'setColor', color: '#1D4ED8' });
        expect(mockApplyFormat).toHaveBeenCalledWith({ type: 'setFontSize', fontSize: 14 });
        expect(mockCloseBlock).toHaveBeenCalledTimes(1);
    });
});

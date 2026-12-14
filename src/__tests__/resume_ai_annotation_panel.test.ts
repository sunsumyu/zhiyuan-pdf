/**
 * Phase B behavioral red-light tests (Ticket 02 closeout):
 * - AI panel distinguishes annotation suggestions from body text edits,
 *   renders "应用批注" / "重试批注" / "已应用" and failure `errorMessage`.
 * - Annotation apply helper delegates strictly to the existing `CommentManager`
 *   bridge (`addRegionCommentRequest`), with no second undo stack.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderResumeAiConversation } from '../bridge/ai/resume_ai_panel_view';
import {
    applyAnnotationViaCommentBridge,
    type ResumeAiAnnotationSuggestion,
} from '../bridge/ai/resume_ai_annotations';

class FakeElement {
    tagName: string;
    className = '';
    textContent = '';
    type = '';
    disabled = false;
    style: Record<string, string> = {};
    dataset: Record<string, string> = {};
    children: FakeElement[] = [];
    scrollTop = 0;
    scrollHeight = 100;
    onclick: ((e: { preventDefault(): void; stopPropagation(): void }) => void) | null = null;
    onpointerdown: ((e: { preventDefault(): void; stopPropagation(): void }) => void) | null = null;

    constructor(tagName: string) {
        this.tagName = tagName;
    }

    set innerHTML(_v: string) {
        this.children = [];
    }

    appendChild(child: FakeElement): FakeElement {
        this.children.push(child);
        return child;
    }

    findAll(pred: (el: FakeElement) => boolean): FakeElement[] {
        const out: FakeElement[] = [];
        const walk = (node: FakeElement) => {
            if (pred(node)) out.push(node);
            for (const c of node.children) walk(c);
        };
        walk(this);
        return out;
    }
}

describe('Phase B — [annot-ai] panel rendering and CommentManager bridge', () => {
    beforeEach(() => {
        vi.stubGlobal('document', {
            createElement: (tag: string) => new FakeElement(tag),
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('renders distinct annotation cards for pending, failed (with errorMessage & retry), and applied states', () => {
        const container = new FakeElement('div');
        const onApplyAnnot = vi.fn();
        const annotations: ResumeAiAnnotationSuggestion[] = [
            {
                id: 'a-pending',
                path: 'C:\\resume.pdf',
                pageIndex: 0,
                targetId: 't1',
                targetLabel: '项目经历',
                annotationKind: 'comment',
                contents: '补充量化数据',
                summary: '量化建议',
                state: 'pending',
            },
            {
                id: 'a-failed',
                path: 'C:\\resume.pdf',
                pageIndex: 0,
                targetId: 't2',
                targetLabel: '教育背景',
                annotationKind: 'highlight',
                contents: '高亮核心课程',
                summary: '高亮建议',
                state: 'failed',
                errorMessage: '目标区域已失效',
            },
            {
                id: 'a-applied',
                path: 'C:\\resume.pdf',
                pageIndex: 0,
                targetId: 't3',
                targetLabel: '技能清单',
                annotationKind: 'comment',
                contents: '精简关键词',
                summary: '已处理',
                state: 'applied',
            },
        ];

        renderResumeAiConversation({
            container: container as unknown as HTMLElement,
            turns: [],
            suggestions: [],
            annotationSuggestions: annotations,
            isBusy: false,
            onApplySuggestion: vi.fn(),
            onApplyAnnotationSuggestion: onApplyAnnot,
            onApplyPointerDownLog: vi.fn(),
        });

        const sections = container.findAll((el) => el.className === 'pdf-ai-thread-annotations');
        expect(sections).toHaveLength(1);

        const buttons = container.findAll((el) => el.dataset.aiAction === 'apply-annotation');
        expect(buttons).toHaveLength(3);
        expect(buttons[0].textContent).toBe('应用批注');
        expect(buttons[0].disabled).toBe(false);
        expect(buttons[1].textContent).toBe('重试批注');
        expect(buttons[1].disabled).toBe(false);
        expect(buttons[2].textContent).toBe('已应用');
        expect(buttons[2].disabled).toBe(true);

        const errors = container.findAll((el) => el.className === 'pdf-ai-suggestion-error');
        expect(errors.some((e) => e.textContent === '目标区域已失效')).toBe(true);

        buttons[1].onclick?.({ preventDefault: () => undefined, stopPropagation: () => undefined });
        expect(onApplyAnnot).toHaveBeenCalledWith('a-failed', 'button-click');
    });

    it('delegates annotation writes strictly to addRegionCommentRequest on CommentManager bridge', async () => {
        const addRegionCommentRequest = vi.fn(async () => undefined);
        const result = await applyAnnotationViaCommentBridge(
            {
                id: 'a-1',
                path: 'C:\\resume.pdf',
                pageIndex: 0,
                targetId: 't1',
                targetLabel: '后端经验',
                annotationKind: 'comment',
                contents: '请补充并发量',
                summary: '量化',
                state: 'pending',
            },
            { addRegionCommentRequest },
        );

        expect(addRegionCommentRequest).toHaveBeenCalledWith('C:\\resume.pdf', {
            pageIndex: 0,
            targetId: 't1',
            kind: 'comment',
            contents: '请补充并发量',
        });
        expect(result.state).toBe('applied');
    });
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../bridge/render/vector_host', () => ({
    VECTOR_CONTAINER_ID: 'pdf-page-container',
}));

import { syncTextEditButton } from '../bridge/viewer/pdf_viewer_dom';
import { ensureVectorCanvasHost } from '../bridge/render/vector_canvas_host';

const repoRoot = resolve(__dirname, '..', '..');

type FakeNode = {
    id: string;
    tagName: string;
    style: Record<string, string>;
    dataset: Record<string, string>;
    children: FakeNode[];
    classList: {
        classes: Set<string>;
        toggle: (cls: string, force?: boolean) => void;
        add: (cls: string) => void;
        remove: (cls: string) => void;
        contains: (cls: string) => boolean;
    };
    setAttribute: (k: string, v: string) => void;
    appendChild: (child: FakeNode) => FakeNode;
    getContext: () => null;
};

function installFakeDom(initialIds: string[]): Map<string, FakeNode> {
    const byId = new Map<string, FakeNode>();

    function makeNode(tagName: string, id = ''): FakeNode {
        const classes = new Set<string>();
        const node: FakeNode = {
            id,
            tagName: tagName.toUpperCase(),
            style: {},
            dataset: {},
            children: [],
            classList: {
                classes,
                toggle(cls: string, force?: boolean) {
                    const next = force !== undefined ? force : !classes.has(cls);
                    if (next) classes.add(cls);
                    else classes.delete(cls);
                },
                add(cls: string) {
                    classes.add(cls);
                },
                remove(cls: string) {
                    classes.delete(cls);
                },
                contains(cls: string) {
                    return classes.has(cls);
                },
            },
            setAttribute() {},
            appendChild(child: FakeNode) {
                node.children.push(child);
                if (child.id) byId.set(child.id, child);
                return child;
            },
            getContext: () => null,
        };
        if (id) byId.set(id, node);
        return node;
    }

    for (const id of initialIds) {
        makeNode('div', id);
    }

    (globalThis as any).window = globalThis;
    (globalThis as any).document = {
        getElementById: (id: string) => byId.get(id) ?? null,
        createElement: (tag: string) => makeNode(tag),
    };

    return byId;
}

describe('Desktop UI wiring & single-writer contracts (ADR-0053)', () => {
    it('src/main.ts delegates AI panel, Find bar, Zoom buttons, Page input, and Highlight tool to PdfViewerAPI without dual-writer DOM clobbering', () => {
        const mainTs = readFileSync(resolve(repoRoot, 'src/main.ts'), 'utf8');

        // Bug 1: main.ts must not directly toggle #pdf-ai-panel display (which cancels resume_ai_controller)
        expect(mainTs).not.toMatch(/aiPanel\.style\.display\s*=/);

        // Bug 2: main.ts must not overwrite zoomSelect.value with .toFixed(2) after api()?.setZoom(...)
        expect(mainTs).not.toMatch(/zoomSelect\.value\s*=\s*nextZoom/);
        expect(mainTs).toContain('stepZoom');

        // Bug 3: main.ts must delegate #pdf-search-btn to api()?.toggleFind() instead of mutating findContainer.style.display
        expect(mainTs).not.toMatch(/findContainer\.style\.display\s*=/);
        expect(mainTs).toContain('toggleFind()');

        // Bug 4 & 6: main.ts must delegate #pdf-highlight-btn to api()?.toggleAnnotation() and exit text edit mode when switching to Select/Hand
        expect(mainTs).not.toContain("alert('Highlight tool coming soon.')");
        expect(mainTs).toContain('toggleAnnotation()');
        expect(mainTs).toContain('exitTextEditMode()');

        // Bug 5: main.ts must bind #pdf-current-page-input to goToPage
        expect(mainTs).toContain('pdf-current-page-input');
        expect(mainTs).toContain('goToPage');
    });

    it('resume_ai_controller.ts renders clean Chinese page indicator without corrupted question mark', () => {
        const aiControllerTs = readFileSync(
            resolve(repoRoot, 'src/bridge/ai/resume_ai_controller.ts'),
            'utf8',
        );
        expect(aiControllerTs).not.toContain('· ? ${session.currentPage + 1}');
        expect(aiControllerTs).toContain('· 第 ${session.currentPage + 1} / ${session.pageCount} 页');
    });

    it('pdf_find_controller.ts supports index.html DOM IDs (#pdf-find-container, #pdf-find-results, #pdf-search-btn) and binds prev/next/close buttons', () => {
        const findControllerTs = readFileSync(
            resolve(repoRoot, 'src/bridge/find/pdf_find_controller.ts'),
            'utf8',
        );
        expect(findControllerTs).toContain('pdf-find-container');
        expect(findControllerTs).toContain('pdf-find-results');
        expect(findControllerTs).toContain('pdf-search-btn');
        expect(findControllerTs).toMatch(/nodes\.prev\?\.addEventListener\(['"]click['"]/);
        expect(findControllerTs).toMatch(/nodes\.next\?\.addEventListener\(['"]click['"]/);
        expect(findControllerTs).toMatch(/nodes\.close\?\.addEventListener\(['"]click['"]/);
    });

    it('ensureVectorCanvasHost creates search and annotation overlay containers inside #pdf-page-container', () => {
        const byId = installFakeDom(['pdf-content-wrapper']);
        const refs = ensureVectorCanvasHost();
        expect(refs).not.toBeNull();
        expect(byId.get('pdf-search-overlay')).toBeDefined();
        expect(byId.get('pdf-annotation-overlay')).toBeDefined();
        expect(byId.get('pdf-annotation-target-overlay')).toBeDefined();
    });

    it('syncTextEditButton synchronizes #format-toolbar interactivity and #pdf-select-mode-btn fallback state', () => {
        const byId = installFakeDom([
            'pdf-select-mode-btn',
            'pdf-hand-mode-btn',
            'pdf-add-text-btn',
            'format-toolbar',
        ]);
        const selectBtn = byId.get('pdf-select-mode-btn')!;
        const addTextBtn = byId.get('pdf-add-text-btn')!;
        const formatToolbar = byId.get('format-toolbar')!;
        selectBtn.classList.add('active');
        formatToolbar.style.opacity = '0.5';
        formatToolbar.style.pointerEvents = 'none';

        syncTextEditButton(true);
        expect(addTextBtn.classList.contains('active')).toBe(true);
        expect(selectBtn.classList.contains('active')).toBe(false);
        expect(formatToolbar.style.opacity).toBe('1');
        expect(formatToolbar.style.pointerEvents).toBe('auto');

        syncTextEditButton(false);
        expect(addTextBtn.classList.contains('active')).toBe(false);
        expect(selectBtn.classList.contains('active')).toBe(true);
        expect(formatToolbar.style.opacity).toBe('0.5');
        expect(formatToolbar.style.pointerEvents).toBe('none');
    });
});

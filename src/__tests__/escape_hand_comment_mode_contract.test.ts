import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setHandToolActive, isHandToolActive } from '../bridge/viewer/pdf_hand_tool';
import { updateTextLayer } from '../bridge/render/text_layer';
import { createPdfKeyboardShortcutHandler } from '../bridge/viewer/pdf_keyboard';
import { createPdfCommentController } from '../bridge/comment/pdf_comment_controller';
import { PdfViewerAPI, type PdfViewerApiDeps } from '../bridge/viewer/pdf_viewer_api';

function createMockDomElement(id: string) {
    const classes = new Set<string>();
    const listeners = new Map<string, ((...args: any[]) => void)[]>();
    const el: any = {
        id,
        innerHTML: '',
        children: [] as any[],
        get childElementCount() {
            return el.children.length;
        },
        dataset: {} as Record<string, string>,
        style: {
            cursor: '',
            userSelect: '',
            pointerEvents: 'auto',
            opacity: '1',
            display: 'block',
        },
        scrollLeft: 100,
        scrollTop: 200,
        classList: {
            contains: (c: string) => classes.has(c),
            add: (c: string) => classes.add(c),
            remove: (c: string) => classes.delete(c),
            toggle: (c: string, force?: boolean) => {
                const next = force !== undefined ? force : !classes.has(c);
                if (next) classes.add(c); else classes.delete(c);
                return next;
            },
        },
        setAttribute: vi.fn(),
        removeAttribute: vi.fn(),
        appendChild: (child: any) => {
            el.children.push(child);
        },
        addEventListener: vi.fn((type: string, fn: any) => {
            const list = listeners.get(type) ?? [];
            list.push(fn);
            listeners.set(type, list);
        }),
        removeEventListener: vi.fn((type: string, fn: any) => {
            const list = listeners.get(type) ?? [];
            listeners.set(type, list.filter((item) => item !== fn));
        }),
        dispatchEvent: (event: any) => {
            const list = listeners.get(event.type) ?? [];
            for (const fn of [...list]) fn(event);
            return true;
        },
    };
    return el;
}

describe('Escape Reset, Hand Tool Text-Layer Shield & Comment Mode Mutual Exclusion Contract', () => {
    let domMap: Record<string, any>;
    let windowListeners: Map<string, ((...args: any[]) => void)[]>;

    beforeEach(() => {
        domMap = {
            'pdf-scroll-container': createMockDomElement('pdf-scroll-container'),
            'pdf-text-layer': createMockDomElement('pdf-text-layer'),
            'pdf-select-mode-btn': createMockDomElement('pdf-select-mode-btn'),
            'pdf-hand-mode-btn': createMockDomElement('pdf-hand-mode-btn'),
            'pdf-add-text-btn': createMockDomElement('pdf-add-text-btn'),
            'pdf-draw-btn': createMockDomElement('pdf-draw-btn'),
            'pdf-highlight-btn': createMockDomElement('pdf-highlight-btn'),
            'pdf-comment-btn': createMockDomElement('pdf-comment-btn'),
            'pdf-comment-overlay': createMockDomElement('pdf-comment-overlay'),
            'pdf-comment-target-overlay': createMockDomElement('pdf-comment-target-overlay'),
            'format-toolbar': createMockDomElement('format-toolbar'),
        };

        windowListeners = new Map();
        (globalThis as any).document = {
            getElementById: (id: string) => domMap[id] ?? null,
            createElement: (tag: string) => createMockDomElement(tag),
            activeElement: null,
        };
        (globalThis as any).window = {
            ...globalThis,
            addEventListener: vi.fn((type: string, fn: any) => {
                const list = windowListeners.get(type) ?? [];
                list.push(fn);
                windowListeners.set(type, list);
            }),
            removeEventListener: vi.fn((type: string, fn: any) => {
                const list = windowListeners.get(type) ?? [];
                windowListeners.set(type, list.filter((item) => item !== fn));
            }),
            dispatchEvent: (event: any) => {
                const list = windowListeners.get(event.type) ?? [];
                for (const fn of [...list]) fn(event);
                return true;
            },
            setTimeout: globalThis.setTimeout.bind(globalThis),
        };

        setHandToolActive(false);
    });

    it('CONTRACT 1: setHandToolActive shields #pdf-text-layer from pointer/selection capture and cleans up active window drag listeners on mid-drag deactivation', () => {
        const scroller = domMap['pdf-scroll-container'];
        const textLayer = domMap['pdf-text-layer'];

        setHandToolActive(true);
        expect(isHandToolActive()).toBe(true);
        expect(scroller.style.cursor).toBe('grab');
        expect(textLayer.style.pointerEvents).toBe('none');
        expect(textLayer.style.userSelect).toBe('none');

        // Rebuilding text layer while hand tool is active preserves pointer-events: none
        updateTextLayer('doc.pdf', 0, {
            objects: [{ type: 'text', text: 'Hello PDF', left: 10, top: 20, width: 80, height: 14, fontSize: 12 }],
        }, 1.0);
        expect(textLayer.style.pointerEvents).toBe('none');
        expect(textLayer.style.userSelect).toBe('none');

        // Start a drag (window-capture pointerdown on the page area; the compatibility
        // mousedown is suppressed by the editor interaction root, so panning is
        // pointer-event driven — see 2026-11-14 hand-tool postmortem)
        (globalThis as any).window.dispatchEvent({
            type: 'pointerdown',
            button: 0,
            clientX: 300,
            clientY: 400,
            target: { closest: () => scroller },
            preventDefault: vi.fn(),
        });
        expect(scroller.style.cursor).toBe('grabbing');
        expect((windowListeners.get('pointermove') ?? []).length).toBe(1);

        // Deactivate hand tool mid-drag (e.g. user presses Escape while holding mouse button)
        setHandToolActive(false);
        expect(isHandToolActive()).toBe(false);
        expect(textLayer.style.pointerEvents).toBe('auto');
        expect(textLayer.style.userSelect).toBe('text');
        expect((windowListeners.get('pointermove') ?? []).length).toBe(0);
        expect((windowListeners.get('pointerup') ?? []).length).toBe(0);

        // Subsequent pointermove must NOT pan the scroller
        const prevScrollLeft = scroller.scrollLeft;
        (globalThis as any).window.dispatchEvent({ type: 'pointermove', clientX: 200, clientY: 300 });
        expect(scroller.scrollLeft).toBe(prevScrollLeft);
    });

    it('CONTRACT 2: pressing Escape invokes resetToolMode even when text-edit is not active (exiting highlight / hand / draw / comment modes)', () => {
        const closeFind = vi.fn();
        const exitTextEditMode = vi.fn();
        const resetToolMode = vi.fn();

        const handler = createPdfKeyboardShortcutHandler({
            isTextEditEnabled: () => false,
            getScrollContainer: () => ({ offsetParent: {} } as any),
            openFind: vi.fn(),
            closeFind,
            exitTextEditMode,
            resetToolMode,
            undo: vi.fn(),
            redo: vi.fn(),
            toggleBold: vi.fn(),
            toggleItalic: vi.fn(),
            toggleUnderline: vi.fn(),
            prevPage: vi.fn(),
            nextPage: vi.fn(),
        } as any);

        let prevented = false;
        handler({
            key: 'Escape',
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            shiftKey: false,
            target: { tagName: 'DIV' },
            preventDefault: () => { prevented = true; },
            stopPropagation: () => {},
        } as unknown as KeyboardEvent);

        expect(prevented).toBe(true);
        expect(closeFind).toHaveBeenCalledTimes(1);
        expect(resetToolMode).toHaveBeenCalledTimes(1);
    });

    it('CONTRACT 3: PdfCommentController supports idempotent setEnabled/isEnabled and PdfViewerAPI enforces mutual exclusion with tool modes & resetToolMode()', async () => {
        const commentController = createPdfCommentController({
            getViewerSession: () => ({ path: 'doc.pdf', currentPage: 0, pageWidth: 595, pageHeight: 842 }),
            getWasmApi: () => ({
                CommentManager: class {
                    async loadOverlay() { return { comments: [] }; }
                    async loadTargetOverlay() {
                        return {
                            targets: [{
                                id: 'c-target-1',
                                kind: 'paragraph',
                                pageIndex: 0,
                                label: 'P1',
                                title: 'Add comment',
                                frame: { leftPercent: 10, topPercent: 10, widthPercent: 50, heightPercent: 10 },
                            }],
                        };
                    }
                    clearReviewSession() {}
                },
            }),
            documentEdits: { refreshDocument: vi.fn() } as any,
            goToPage: vi.fn(),
        });

        await commentController.toggle();
        expect((commentController as any).isEnabled()).toBe(true);
        expect(domMap['pdf-comment-target-overlay'].style.pointerEvents).toBe('auto');

        // Explicit idempotent disable
        await (commentController as any).setEnabled(false);
        expect((commentController as any).isEnabled()).toBe(false);
        expect(domMap['pdf-comment-target-overlay'].style.pointerEvents).toBe('none');
        expect(domMap['pdf-comment-btn'].classList.contains('active')).toBe(false);

        // Calling setEnabled(false) again must remain false
        await (commentController as any).setEnabled(false);
        expect((commentController as any).isEnabled()).toBe(false);

        // Now verify PdfViewerAPI mutual exclusion between comment mode and tool modes
        let isHighlight = false;
        let isTextEdit = false;
        const api = new PdfViewerAPI({
            ensureWasmInitialized: vi.fn(),
            getWasmApi: () => ({}),
            readPath: () => 'doc.pdf',
            readCurrentPage: () => 0,
            readPageCount: () => 1,
            requestPageTurn: vi.fn(),
            setCurrentPage: vi.fn(),
            refreshDocument: vi.fn(),
            resetPdfViewerState: vi.fn(),
            renderScheduler: {} as any,
            renderCurrentPage: vi.fn(),
            clampZoom: (z: number) => z,
            syncZoomSelect: vi.fn(),
            syncTextEditButton: vi.fn(),
            readTargetZoom: () => 1.0,
            editorHost: {
                clear: vi.fn(),
                isTextEditEnabled: () => isTextEdit,
                isActive: () => isTextEdit,
                commitActiveEditor: vi.fn().mockResolvedValue(undefined),
                saveEdits: vi.fn(),
                applyFormatAction: vi.fn(),
                setTextEditEnabled: vi.fn((v: boolean) => { isTextEdit = v; }),
                syncTargets: vi.fn(),
            },
            annotationController: {
                toggle: vi.fn(),
                setEnabled: vi.fn(async (v: boolean) => { isHighlight = v; }),
                isEnabled: () => isHighlight,
            },
            commentController,
            reviewController: { togglePanel: vi.fn() },
            findController: { toggle: vi.fn(), open: vi.fn(), close: vi.fn(), next: vi.fn(), prev: vi.fn() },
            resumeAiController: { togglePanel: vi.fn(), applyAllSuggestions: vi.fn() },
            defaultPageWidth: 595,
            defaultPageHeight: 842,
            openTextPdfFlow: vi.fn(),
            clearVectorHost: vi.fn(),
            geometryProbe: {},
            prefetchAdjacentPreviews: vi.fn(),
        } as unknown as PdfViewerApiDeps);

        // 1. Enter highlight mode, then toggleComment -> highlight mode must exit to 'select' and comment becomes enabled
        await api.setToolMode('highlight');
        expect(api.getToolMode()).toBe('highlight');
        expect(isHighlight).toBe(true);

        await api.toggleComment();
        expect((commentController as any).isEnabled()).toBe(true);
        expect(api.getToolMode()).toBe('select');
        expect(isHighlight).toBe(false);

        // 2. While comment mode is enabled, switching to text-edit must disable comment mode
        await api.setToolMode('text-edit');
        expect(api.getToolMode()).toBe('text-edit');
        expect((commentController as any).isEnabled()).toBe(false);
        expect(domMap['pdf-comment-target-overlay'].style.pointerEvents).toBe('none');

        // 3. Reset tool mode (Escape) exits any active tool mode and comment mode back to 'select'
        await api.toggleComment();
        expect((commentController as any).isEnabled()).toBe(true);
        await (api as any).resetToolMode();
        expect(api.getToolMode()).toBe('select');
        expect((commentController as any).isEnabled()).toBe(false);
    });
});

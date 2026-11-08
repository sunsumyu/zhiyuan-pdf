import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as editorApi from '../bridge/editor/api';
import { createEditorHost } from '../bridge/editor/index';

describe('Editor Commit Page Render & Outside PointerDown Lifecycle Contract', () => {
    let domElements: Record<string, any>;
    let windowPointerDownListeners: ((event: any) => void)[];
    let fakeSnapshot: any;
    let commitSpy: any;
    let closeBlockSpy: any;
    let setEditModeSpy: any;

    function createMockStyle() {
        const map = new Map<string, string>();
        return {
            setProperty: (k: string, v: string) => map.set(k, v),
            getPropertyValue: (k: string) => map.get(k) ?? '',
            removeProperty: (k: string) => map.delete(k),
            display: '',
            opacity: '',
            pointerEvents: '',
        };
    }

    beforeEach(() => {
        domElements = {};
        windowPointerDownListeners = [];

        const fakeContainer = {
            id: 'pdf-page-container',
            style: createMockStyle(),
            appendChild: (child: any) => {
                if (child.id) domElements[child.id] = child;
            },
            removeChild: vi.fn(),
            getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 1000 }),
        };
        domElements['pdf-page-container'] = fakeContainer;

        const fakeRoot = {
            id: 'pdf-interaction-root-vector',
            style: createMockStyle(),
            appendChild: (child: any) => {
                if (child.id) domElements[child.id] = child;
            },
            removeChild: vi.fn(),
            querySelectorAll: () => [],
            getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 1000 }),
            closest: (sel: string) => (sel.includes('pdf-interaction-root') ? fakeRoot : null),
        };
        domElements['pdf-interaction-root-vector'] = fakeRoot;

        const fakeShell = {
            id: 'pdf-editor-shell-vector',
            style: createMockStyle(),
            appendChild: vi.fn(),
            removeChild: vi.fn(),
            closest: (sel: string) => (sel.includes('pdf-editor-shell') ? fakeShell : null),
        };
        domElements['pdf-editor-shell-vector'] = fakeShell;

        const fakeCanvas = {
            id: 'pdf-editor-canvas-vector',
            style: createMockStyle(),
            getContext: () => ({
                clearRect: vi.fn(),
                fillText: vi.fn(),
            }),
            closest: (sel: string) => (sel.includes('pdf-editor-canvas') ? fakeCanvas : null),
        };
        domElements['pdf-editor-canvas-vector'] = fakeCanvas;

        const fakeScroller = {
            id: 'pdf-scroll-container',
            style: createMockStyle(),
            closest: () => null,
        };
        domElements['pdf-scroll-container'] = fakeScroller;

        (globalThis as any).document = {
            getElementById: (id: string) => domElements[id] ?? null,
            activeElement: null,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            head: { appendChild: vi.fn() },
            createElement: (tag: string) => {
                const isTextarea = tag.toLowerCase() === 'textarea';
                const el: any = {
                    id: isTextarea ? 'pdf-editor-textarea-vector' : '',
                    tagName: tag.toUpperCase(),
                    value: isTextarea ? 'Updated paragraph text' : '',
                    selectionStart: 5,
                    selectionEnd: 5,
                    setSelectionRange: vi.fn(),
                    focus: vi.fn(),
                    blur: vi.fn(),
                    style: createMockStyle(),
                    classList: { add: vi.fn(), remove: vi.fn(), contains: () => false, toggle: vi.fn() },
                    dataset: {},
                    appendChild: (child: any) => {
                        if (child && child.id) domElements[child.id] = child;
                    },
                    addEventListener: vi.fn(),
                    removeEventListener: vi.fn(),
                    getContext: () => ({ clearRect: vi.fn(), fillText: vi.fn() }),
                    closest: (sel: string) => (sel.includes('pdf-editor-shell') ? fakeShell : null),
                };
                if (isTextarea) {
                    domElements['pdf-editor-textarea-vector'] = el;
                }
                return el;
            },
        };

        (globalThis as any).window = {
            ...globalThis,
            addEventListener: vi.fn((type: string, fn: any) => {
                if (type === 'pointerdown') {
                    windowPointerDownListeners.push(fn);
                }
            }),
            removeEventListener: vi.fn((type: string, fn: any) => {
                if (type === 'pointerdown') {
                    windowPointerDownListeners = windowPointerDownListeners.filter((item) => item !== fn);
                }
            }),
            requestAnimationFrame: (cb: any) => setTimeout(cb, 0),
            setTimeout: globalThis.setTimeout.bind(globalThis),
            getSelection: () => ({ removeAllRanges: vi.fn() }),
        };

        fakeSnapshot = {
            enabled: true,
            activeTarget: {
                paragraphId: 'p1',
                regionId: 'r1',
                pageIndex: 0,
                text: 'Original text',
                left: 100,
                top: 100,
                width: 200,
                height: 30,
                initialCaretIndex: 0,
                fontFamily: 'SimSun',
                fontSizePx: 16,
                fontWeight: 'normal',
                fontStyle: 'normal',
                color: '#111827',
                textDecoration: '',
            },
            draftText: 'Updated paragraph text',
            caretIndex: 5,
            targets: [],
            hasPersistablePatches: true,
        };

        commitSpy = vi.spyOn(editorApi, 'commit').mockImplementation(() => {
            fakeSnapshot.activeTarget = null;
            fakeSnapshot.draftText = null;
            return {
                ok: true,
                data: { changed: true },
                render: true,
            } as any;
        });
        closeBlockSpy = vi.spyOn(editorApi, 'closeBlock').mockImplementation(() => ({
            ok: true,
            data: { changed: false },
        } as any));
        setEditModeSpy = vi.spyOn(editorApi, 'setEditMode').mockImplementation((enabled: boolean) => {
            fakeSnapshot.enabled = enabled;
            return { ok: true, data: { enabled } } as any;
        });
        vi.spyOn(editorApi, 'paintCanvas').mockImplementation(() => true);
        vi.spyOn(editorApi, 'readFormatState').mockImplementation(() => null);
        vi.spyOn(editorApi, 'charToUtf16Offset').mockImplementation((_t: string, idx: number) => idx);
        vi.spyOn(editorApi, 'utf16ToCharIndex').mockImplementation((_t: string, idx: number) => idx);
        vi.spyOn(editorApi, 'readLegacySnapshot').mockImplementation(() => fakeSnapshot);
        vi.spyOn(editorApi, 'syncInput').mockImplementation(() => ({ ok: true } as any));
        // Simulate real Rust EditorSession::is_active() which returns true for BOTH Editing and EditingBlock
        vi.spyOn(editorApi, 'isActive').mockImplementation(() => !!fakeSnapshot.enabled);
    });

    it('CONTRACT 1: commitActiveEditor re-renders the underlying PDF page canvas so committed text is painted after hiding editor shell', async () => {
        const renderCurrentPageSpy = vi.fn().mockResolvedValue(undefined);
        const syncViewerStateSpy = vi.fn();
        const host = createEditorHost({
            getWasmApi: () => ({}),
            getCurrentPath: () => 'doc.pdf',
            getCurrentPage: () => 0,
            getCurrentZoom: () => 1.0,
            getPageWidth: () => 595,
            getPageHeight: () => 842,
            getVectorContainer: () => domElements['pdf-page-container'],
            buildRenderRequest: () => ({}),
            renderScheduledFrame: async () => {},
            renderCurrentPage: renderCurrentPageSpy,
            saveEditorSession: async () => ({ saved: true }),
            syncViewerState: syncViewerStateSpy,
        });

        host.syncTargets(1.0);
        renderCurrentPageSpy.mockClear();

        await host.commitActiveEditor();

        expect(commitSpy).toHaveBeenCalledTimes(1);
        expect(renderCurrentPageSpy).toHaveBeenCalledWith('documentMutation');
        expect(syncViewerStateSpy).toHaveBeenCalled();
    });

    it('CONTRACT 2: calling host.clear() (e.g. during openTextPdfFlow or preview frames) does NOT kill outside pointerdown listener', async () => {
        const renderCurrentPageSpy = vi.fn().mockResolvedValue(undefined);
        const host = createEditorHost({
            getWasmApi: () => ({}),
            getCurrentPath: () => 'doc.pdf',
            getCurrentPage: () => 0,
            getCurrentZoom: () => 1.0,
            getPageWidth: () => 595,
            getPageHeight: () => 842,
            getVectorContainer: () => domElements['pdf-page-container'],
            buildRenderRequest: () => ({}),
            renderScheduledFrame: async () => {},
            renderCurrentPage: renderCurrentPageSpy,
            saveEditorSession: async () => ({ saved: true }),
        });

        // Simulate openTextPdfFlow calling clear() before user starts editing
        fakeSnapshot.activeTarget = null;
        fakeSnapshot.draftText = null;
        host.clear();

        // Now user opens a paragraph block
        fakeSnapshot.activeTarget = {
            paragraphId: 'p1',
            regionId: 'r1',
            pageIndex: 0,
            text: 'Original text',
            left: 100,
            top: 100,
            width: 200,
            height: 30,
            initialCaretIndex: 0,
            fontFamily: 'SimSun',
            fontSizePx: 16,
            fontWeight: 'normal',
            fontStyle: 'normal',
            color: '#111827',
            textDecoration: '',
        };
        fakeSnapshot.draftText = 'Edited text';
        host.syncTargets(1.0);
        commitSpy.mockClear();

        // User clicks on #pdf-scroll-container margin outside #pdf-page-container
        expect(windowPointerDownListeners.length).toBeGreaterThan(0);
        for (const listener of windowPointerDownListeners) {
            listener({ target: domElements['pdf-scroll-container'] });
        }
        await new Promise((r) => setTimeout(r, 20));

        expect(commitSpy).toHaveBeenCalledTimes(1);
        // Must NOT call closeBlock() after commitEditor(), which would disable text-edit mode in Rust
        expect(closeBlockSpy).not.toHaveBeenCalled();
        expect(setEditModeSpy).toHaveBeenLastCalledWith(true);
    });

    it('CONTRACT 3: host.isActive() returns false when in Editing mode with no active block open (even though api.isActive() is true for Editing state)', () => {
        const host = createEditorHost({
            getWasmApi: () => ({}),
            getCurrentPath: () => 'doc.pdf',
            getCurrentPage: () => 0,
            getCurrentZoom: () => 1.0,
            getPageWidth: () => 595,
            getPageHeight: () => 842,
            getVectorContainer: () => domElements['pdf-page-container'],
            buildRenderRequest: () => ({}),
            renderScheduledFrame: async () => {},
            renderCurrentPage: async () => {},
            saveEditorSession: async () => ({ saved: true }),
        });

        // When a block is open (activeTarget != null), host.isActive() is true
        expect(host.isActive()).toBe(true);

        // When block is committed/closed (activeTarget == null, but enabled == true so api.isActive() == true),
        // host.isActive() must be false so Ctrl+Z triggers document undo instead of no-op block undo
        fakeSnapshot.activeTarget = null;
        fakeSnapshot.draftText = null;
        expect(host.isTextEditEnabled()).toBe(true);
        expect(host.isActive()).toBe(false);
    });
});

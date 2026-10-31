import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as editorApi from '../bridge/editor/api';
import { createEditorHost } from '../bridge/editor/index';

describe('Editor Format Blur and Render Contract', () => {
    let mockWasmApi: any;
    let fakeFormatState: any = null;
    let fakeSnapshot: any = null;
    let commitSpy: any;
    let paintCanvasSpy: any;
    let blurHandler: (() => void) | null = null;
    let textareaElement: any = null;

    beforeEach(() => {
        const domElements: Record<string, any> = {};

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

        function createMockButton(id: string) {
            const classes = new Set<string>();
            const el = {
                id,
                classList: {
                    contains: (c: string) => classes.has(c),
                    add: (c: string) => classes.add(c),
                    remove: (c: string) => classes.delete(c),
                    toggle: (c: string, force?: boolean) => {
                        if (force !== undefined) {
                            if (force) classes.add(c);
                            else classes.delete(c);
                            return force;
                        }
                        if (classes.has(c)) {
                            classes.delete(c);
                            return false;
                        }
                        classes.add(c);
                        return true;
                    },
                },
                dataset: {} as any,
                closest: (selector: string) => {
                    if (selector === '#format-toolbar') return domElements['format-toolbar'];
                    if (selector === '.tool-btn') return el;
                    return null;
                },
                setAttribute: vi.fn(),
                getAttribute: vi.fn(),
                removeAttribute: vi.fn(),
                style: createMockStyle(),
            };
            return el;
        }

        const formatToolbar = {
            id: 'format-toolbar',
            style: createMockStyle(),
            closest: (sel: string) => (sel === '#format-toolbar' ? formatToolbar : null),
        };
        domElements['format-toolbar'] = formatToolbar;

        const boldBtn = createMockButton('pdf-format-bold-btn');
        domElements['pdf-format-bold-btn'] = boldBtn;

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
                    value: isTextarea ? 'Draft hello' : '',
                    selectionStart: 5,
                    selectionEnd: 5,
                    setSelectionRange: vi.fn(),
                    focus: vi.fn(),
                    blur: vi.fn(),
                    style: createMockStyle(),
                    classList: { add: vi.fn(), remove: vi.fn(), contains: () => false },
                    appendChild: (child: any) => {
                        if (child && child.id) domElements[child.id] = child;
                    },
                    addEventListener: vi.fn((event: string, handler: any) => {
                        if (isTextarea && event === 'blur') {
                            blurHandler = handler;
                        }
                    }),
                    removeEventListener: vi.fn(),
                    getContext: () => ({ clearRect: vi.fn(), fillText: vi.fn() }),
                    closest: (sel: string) => (sel.includes('pdf-editor-shell') ? fakeShell : null),
                };
                if (isTextarea) {
                    textareaElement = el;
                    (globalThis as any).document.activeElement = el;
                }
                return el;
            },
        };

        fakeFormatState = {
            bold: false,
            italic: false,
            underline: false,
            color: '#111827',
            fontFamily: 'SimSun',
            fontSize: 16,
            charSpacing: 0,
            lineHeight: 1.5,
            paragraphMode: 'single',
            alignment: 'left',
            listKind: 'none',
        };

        fakeSnapshot = {
            enabled: true,
            activeTarget: {
                paragraphId: 'p1',
                regionId: 'r1',
                pageIndex: 0,
                text: 'Hello',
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
            draftText: 'Draft hello',
            caretIndex: 5,
            targets: [],
            hasPersistablePatches: true,
        };

        commitSpy = vi.spyOn(editorApi, 'commit').mockImplementation(() => ({
            ok: true,
            data: { changed: true, revisionId: 'rev1', draftText: 'Draft hello' },
        } as any));

        paintCanvasSpy = vi.spyOn(editorApi, 'paintCanvas').mockImplementation(() => true);

        vi.spyOn(editorApi, 'readFormatState').mockImplementation(() => fakeFormatState);
        vi.spyOn(editorApi, 'charToUtf16Offset').mockImplementation((_text: string, idx: number) => idx);
        vi.spyOn(editorApi, 'readLegacySnapshot').mockImplementation(() => fakeSnapshot);
        vi.spyOn(editorApi, 'hasSessionChanges').mockImplementation(() => true);
        vi.spyOn(editorApi, 'isActive').mockImplementation(() => true);
        vi.spyOn(editorApi, 'applyFormat').mockImplementation((action) => {
            if (action.type === 'toggleBold' && fakeFormatState) {
                fakeFormatState.bold = !fakeFormatState.bold;
            }
            return { ok: true, data: { status: 'ok', hasChanges: true, changed: true } as any, render: true };
        });

        mockWasmApi = {
            EditorSession: vi.fn(),
        };
    });

    it('CONTRACT 1: clicking format-toolbar button must NOT commit/close active editor on blur', async () => {
        const container = document.getElementById('pdf-page-container');
        const host = createEditorHost({
            getWasmApi: () => mockWasmApi,
            getCurrentPath: () => 'test.pdf',
            getCurrentPage: () => 0,
            getCurrentZoom: () => 1.0,
            getPageWidth: () => 595,
            getPageHeight: () => 842,
            getVectorContainer: () => container,
            buildRenderRequest: () => ({}),
            renderScheduledFrame: async () => {},
            renderCurrentPage: async () => {},
            saveEditorSession: async () => ({ saved: true }),
        });

        // Open/sync active editor
        host.syncTargets(1.0);
        expect(host.isActive()).toBe(true);

        // Wait for open focus stabilization timer (120ms in scheduleOpenFocusStabilization)
        await new Promise((r) => setTimeout(r, 200));

        expect(blurHandler).toBeTruthy();

        // Simulate user clicking on #pdf-format-bold-btn:
        // Focus moves to bold button inside #format-toolbar
        const boldBtn = document.getElementById('pdf-format-bold-btn');
        (globalThis as any).document.activeElement = boldBtn;

        // Fire blur on textarea
        blurHandler!();

        // Wait for microtask queue
        await new Promise((r) => setTimeout(r, 50));

        // MUST NOT have committed editor
        expect(commitSpy).not.toHaveBeenCalled();
        expect(host.isActive()).toBe(true);
    });

    it('CONTRACT 2: applyFormatAction must re-render page when render is required', async () => {
        const container = document.getElementById('pdf-page-container');
        const renderCurrentPageSpy = vi.fn().mockResolvedValue(undefined);
        const host = createEditorHost({
            getWasmApi: () => mockWasmApi,
            getCurrentPath: () => 'test.pdf',
            getCurrentPage: () => 0,
            getCurrentZoom: () => 1.0,
            getPageWidth: () => 595,
            getPageHeight: () => 842,
            getVectorContainer: () => container,
            buildRenderRequest: () => ({}),
            renderScheduledFrame: async () => {},
            renderCurrentPage: renderCurrentPageSpy,
            saveEditorSession: async () => ({ saved: true }),
        });

        host.syncTargets(1.0);
        paintCanvasSpy.mockClear();

        // Trigger bold format action (which returned render: true in mock)
        await host.applyFormatAction({ type: 'toggleBold' });

        // MUST have called renderCurrentPage to update page under-layer
        expect(renderCurrentPageSpy).toHaveBeenCalledWith('editorVisibility');
    });
});

import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as editorApi from '../bridge/editor/api';
import { createEditorHost } from '../bridge/editor/index';

describe('Editor Format Toolbar Contract', () => {
    let mockWasmApi: any;
    let fakeFormatState: any = null;
    let fakeSnapshot: any = null;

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
            return {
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
                setAttribute: vi.fn(),
                getAttribute: vi.fn(),
                removeAttribute: vi.fn(),
                dataset: {},
                style: createMockStyle(),
            };
        }

        function createMockInput(id: string, initialValue = '') {
            return {
                id,
                value: initialValue,
                classList: {
                    contains: () => false,
                    add: vi.fn(),
                    remove: vi.fn(),
                },
                style: createMockStyle(),
            };
        }

        domElements['pdf-format-bold-btn'] = createMockButton('pdf-format-bold-btn');
        domElements['pdf-format-italic-btn'] = createMockButton('pdf-format-italic-btn');
        domElements['pdf-format-underline-btn'] = createMockButton('pdf-format-underline-btn');
        domElements['pdf-format-color-input'] = createMockInput('pdf-format-color-input', '#000000');
        domElements['pdf-format-font-family'] = createMockInput('pdf-format-font-family', 'Arial');
        domElements['pdf-format-font-size'] = createMockInput('pdf-format-font-size', '14');
        domElements['format-toolbar'] = {
            id: 'format-toolbar',
            style: createMockStyle(),
        };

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

        const fakeLayer = {
            id: 'pdf-interaction-layer',
            style: createMockStyle(),
            appendChild: (child: any) => {
                if (child.id) domElements[child.id] = child;
            },
            removeChild: vi.fn(),
        };
        domElements['pdf-interaction-layer'] = fakeLayer;

        const fakeRoot = {
            id: 'pdf-interaction-root-vector',
            style: createMockStyle(),
            appendChild: (child: any) => {
                if (child.id) domElements[child.id] = child;
            },
            removeChild: vi.fn(),
            querySelectorAll: () => [],
            getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 1000 }),
        };
        domElements['pdf-interaction-root-vector'] = fakeRoot;

        const fakeShell = {
            id: 'pdf-editor-shell-vector',
            style: createMockStyle(),
            appendChild: vi.fn(),
            removeChild: vi.fn(),
        };
        domElements['pdf-editor-shell-vector'] = fakeShell;

        const fakeCanvas = {
            id: 'pdf-editor-canvas-vector',
            style: createMockStyle(),
            getContext: () => ({
                clearRect: vi.fn(),
                fillText: vi.fn(),
            }),
        };
        domElements['pdf-editor-canvas-vector'] = fakeCanvas;

        const fakeTextarea = {
            id: 'pdf-editor-textarea-vector',
            value: '',
            style: createMockStyle(),
            focus: vi.fn(),
            blur: vi.fn(),
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
        };
        domElements['pdf-editor-textarea-vector'] = fakeTextarea;

        (globalThis as any).document = {
            getElementById: (id: string) => domElements[id] ?? null,
            activeElement: null,
            head: {
                appendChild: vi.fn(),
            },
            createElement: (tag: string) => {
                const el: any = {
                    tagName: tag.toUpperCase(),
                    style: createMockStyle(),
                    classList: { add: vi.fn(), remove: vi.fn(), contains: () => false },
                    appendChild: (child: any) => {
                        if (child && child.id) domElements[child.id] = child;
                    },
                    addEventListener: vi.fn(),
                    removeEventListener: vi.fn(),
                    getContext: () => ({ clearRect: vi.fn(), fillText: vi.fn() }),
                };
                return el;
            },
        };

        fakeFormatState = {
            bold: true,
            italic: false,
            underline: true,
            color: '#ff0000',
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
                fontWeight: 'bold',
                fontStyle: 'normal',
                color: '#ff0000',
                textDecoration: 'underline',
            },
            draftText: 'Hello',
            caretIndex: 0,
            targets: [],
            hasPersistablePatches: false,
        };

        vi.spyOn(editorApi, 'readFormatState').mockImplementation(() => fakeFormatState);
        vi.spyOn(editorApi, 'charToUtf16Offset').mockImplementation((_text: string, idx: number) => idx);
        vi.spyOn(editorApi, 'paintCanvas').mockImplementation(() => true);
        vi.spyOn(editorApi, 'readLegacySnapshot').mockImplementation(() => fakeSnapshot);
        vi.spyOn(editorApi, 'applyFormat').mockImplementation((action) => {
            if (action.type === 'toggleBold' && fakeFormatState) {
                fakeFormatState.bold = !fakeFormatState.bold;
            }
            return { ok: true, data: { status: 'ok', hasChanges: true, changed: true } as any, render: false };
        });

        mockWasmApi = {
            EditorSession: vi.fn(),
        };
    });

    it('syncTargets with activeTarget synchronizes format buttons from readFormatState', () => {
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

        host.syncTargets(1.0);

        const boldBtn = document.getElementById('pdf-format-bold-btn');
        const underlineBtn = document.getElementById('pdf-format-underline-btn');
        const colorInput = document.getElementById('pdf-format-color-input') as any;

        expect(boldBtn?.classList.contains('active')).toBe(true);
        expect(underlineBtn?.classList.contains('active')).toBe(true);
        expect(colorInput?.value).toBe('#ff0000');
    });

    it('applyFormatAction updates format state and toggles button highlight', async () => {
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

        // 初始通过 syncTargets 设为 bold: true
        host.syncTargets(1.0);
        const boldBtn = document.getElementById('pdf-format-bold-btn');
        expect(boldBtn?.classList.contains('active')).toBe(true);

        // 执行 toggleBold 后 fakeFormatState.bold 变为 false
        await host.applyFormatAction({ type: 'toggleBold' });
        expect(boldBtn?.classList.contains('active')).toBe(false);
    });
});

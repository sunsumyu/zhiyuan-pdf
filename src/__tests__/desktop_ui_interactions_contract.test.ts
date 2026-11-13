import { describe, it, expect, beforeEach, vi } from 'vitest';
import { syncResumeAiApiKeySection } from '../bridge/ai/resume_ai_panel_state_view';
import { createPdfKeyboardShortcutHandler } from '../bridge/viewer/pdf_keyboard';
import { setHandToolActive, isHandToolActive } from '../bridge/viewer/pdf_hand_tool';
import { bindPdfDragDrop } from '../bridge/viewer/pdf_drag_drop';

function installFakeDom(html: string) {
    const dom = {
        elements: new Map<string, any>(),
    };

    const container = {
        innerHTML: html,
        querySelectorAll: (selector: string) => {
            const results: any[] = [];
            for (const [id, el] of dom.elements) {
                if (selector.startsWith('.') && el.classList?.contains(selector.slice(1))) {
                    results.push(el);
                } else if (selector.startsWith('#') && id === selector.slice(1)) {
                    results.push(el);
                }
            }
            return results;
        },
        querySelector: (selector: string) => {
            return container.querySelectorAll(selector)[0] ?? null;
        },
    };

    function parseNode(nodeHtml: string) {
        const idMatch = nodeHtml.match(/id=["']([^"']+)["']/);
        const classMatch = nodeHtml.match(/class=["']([^"']+)["']/);
        const valueMatch = nodeHtml.match(/value=["']([^"']*)["']/);
        const id = idMatch ? idMatch[1] : '';
        const classes = new Set((classMatch ? classMatch[1] : '').split(/\s+/).filter(Boolean));
        const styleMap = new Map<string, string>();

        const styleMatch = nodeHtml.match(/style=["']([^"']+)["']/);
        if (styleMatch) {
            styleMatch[1].split(';').forEach((decl) => {
                const [k, v] = decl.split(':').map((s) => s.trim());
                if (k && v) styleMap.set(k, v);
            });
        }

        const listeners = new Map<string, ((...args: any[]) => void)[]>();

        const el: any = {
            id,
            tagName: (nodeHtml.match(/^<([a-zA-Z0-9]+)/)?.[1] ?? 'div').toUpperCase(),
            style: {
                display: styleMap.get('display') ?? '',
                height: styleMap.get('height') ?? '',
                get pointerEvents() { return styleMap.get('pointer-events') ?? ''; },
                set pointerEvents(val: string) { styleMap.set('pointer-events', val); },
                get opacity() { return styleMap.get('opacity') ?? ''; },
                set opacity(val: string) { styleMap.set('opacity', val); },
                get cursor() { return styleMap.get('cursor') ?? ''; },
                set cursor(val: string) { styleMap.set('cursor', val); },
                get userSelect() { return styleMap.get('user-select') ?? ''; },
                set userSelect(val: string) { styleMap.set('user-select', val); },
            },
            classList: {
                contains: (cls: string) => classes.has(cls),
                add: (cls: string) => classes.add(cls),
                remove: (cls: string) => classes.delete(cls),
                toggle: (cls: string) => {
                    if (classes.has(cls)) {
                        classes.delete(cls);
                        return false;
                    } else {
                        classes.add(cls);
                        return true;
                    }
                },
            },
            textContent: '',
            value: valueMatch ? valueMatch[1] : '',
            getAttribute: (attr: string) => {
                const match = nodeHtml.match(new RegExp(`${attr}=["']([^"']+)["']`));
                return match ? match[1] : null;
            },
            addEventListener: (type: string, fn: any) => {
                const list = listeners.get(type) ?? [];
                list.push(fn);
                listeners.set(type, list);
            },
            removeEventListener: (type: string, fn: any) => {
                const list = listeners.get(type) ?? [];
                listeners.set(type, list.filter((item) => item !== fn));
            },
            dispatchEvent: (event: any) => {
                const list = listeners.get(event.type) ?? [];
                for (const fn of list) fn(event);
                return !event.defaultPrevented;
            },
            click: () => {
                el.dispatchEvent({ type: 'click', preventDefault: () => {}, stopPropagation: () => {} });
            },
            focus: () => {},
            blur: () => {},
        };

        if (id) dom.elements.set(id, el);
        return el;
    }

    const regex = /<([a-zA-Z0-9]+)[^>]*>/g;
    let match;
    while ((match = regex.exec(html)) !== null) {
        parseNode(match[0]);
    }

    (globalThis as any).document = {
        getElementById: (id: string) => dom.elements.get(id) ?? null,
        querySelector: container.querySelector,
        querySelectorAll: container.querySelectorAll,
        activeElement: null,
    };
    (globalThis as any).window = globalThis;
    return dom;
}

describe('Desktop UI Interactions Contract (ADR-0054)', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it('contract 1: syncResumeAiApiKeySection expands editor when index.html lacks #pdf-ai-key-compact-actions', () => {
        // Exactly matches index.html: contains #pdf-ai-key-summary, #pdf-ai-key-summary-inline,
        // #pdf-ai-key-editor, #pdf-ai-api-key, #pdf-ai-cancel-key-edit, but NO #pdf-ai-key-compact-actions
        installFakeDom(`
            <div id="pdf-ai-key-summary">
                <span id="pdf-ai-key-summary-inline">Checking API Key...</span>
                <button id="pdf-ai-key-edit-btn">Edit</button>
            </div>
            <div id="pdf-ai-key-editor" style="display: none;">
                <input type="password" id="pdf-ai-api-key" value="">
                <button id="pdf-ai-save-key">Save</button>
                <button id="pdf-ai-cancel-key-edit">Cancel</button>
            </div>
        `);

        // Request expand editor
        syncResumeAiApiKeySection(true);

        const keyEditor = document.getElementById('pdf-ai-key-editor') as any;
        expect(keyEditor.style.display).toBe('flex');
    });

    it('contract 2: keyboard handler intercepts Ctrl+S and delegates to deps.save()', () => {
        const saveMock = vi.fn();
        const deps: any = {
            isTextEditEnabled: () => false,
            getScrollContainer: () => ({ offsetParent: {} } as any),
            openFind: vi.fn(),
            undo: vi.fn(),
            redo: vi.fn(),
            toggleBold: vi.fn(),
            toggleItalic: vi.fn(),
            toggleUnderline: vi.fn(),
            prevPage: vi.fn(),
            nextPage: vi.fn(),
            save: saveMock,
        };

        const handler = createPdfKeyboardShortcutHandler(deps);
        let defaultPrevented = false;
        const event = {
            ctrlKey: true,
            metaKey: false,
            altKey: false,
            shiftKey: false,
            key: 's',
            target: { tagName: 'DIV' },
            preventDefault: () => { defaultPrevented = true; },
            stopPropagation: () => {},
        } as unknown as KeyboardEvent;

        handler(event);

        expect(defaultPrevented).toBe(true);
        expect(saveMock).toHaveBeenCalledTimes(1);
    });

    it('contract 3: keyboard handler intercepts Escape to close find or exit text edit', () => {
        const closeFindMock = vi.fn();
        const exitTextEditMock = vi.fn();
        const deps: any = {
            isTextEditEnabled: () => true,
            getScrollContainer: () => ({ offsetParent: {} } as any),
            openFind: vi.fn(),
            closeFind: closeFindMock,
            exitTextEditMode: exitTextEditMock,
            undo: vi.fn(),
            redo: vi.fn(),
            toggleBold: vi.fn(),
            toggleItalic: vi.fn(),
            toggleUnderline: vi.fn(),
            prevPage: vi.fn(),
            nextPage: vi.fn(),
        };

        const handler = createPdfKeyboardShortcutHandler(deps);
        let defaultPrevented = false;
        const event = {
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            shiftKey: false,
            key: 'Escape',
            target: { tagName: 'DIV' },
            preventDefault: () => { defaultPrevented = true; },
            stopPropagation: () => {},
        } as unknown as KeyboardEvent;

        handler(event);

        expect(defaultPrevented).toBe(true);
        expect(exitTextEditMock).toHaveBeenCalledTimes(1);
    });

    it('contract 4: syncResumeAiApiKeySection collapses editor when isEditingApiKey is false and has key', () => {
        installFakeDom(`
            <div id="pdf-ai-key-summary" style="display: none;">
                <span id="pdf-ai-key-summary-inline">Checking API Key...</span>
                <button id="pdf-ai-key-edit-btn">Edit</button>
            </div>
            <div id="pdf-ai-key-editor" style="display: flex;">
                <input type="password" id="pdf-ai-api-key" value="test-key-12345">
                <button id="pdf-ai-save-key">Save</button>
                <button id="pdf-ai-cancel-key-edit">Cancel</button>
            </div>
        `);

        syncResumeAiApiKeySection(false);

        const keyEditor = document.getElementById('pdf-ai-key-editor') as any;
        const keySummary = document.getElementById('pdf-ai-key-summary') as any;
        expect(keyEditor.style.display).toBe('none');
        expect(keySummary.style.display).toBe('flex');
    });

    it('contract 5: keyboard handler scrolls vertically on ArrowDown when scrollable without turning page', () => {
        const nextPageMock = vi.fn();
        const fakeScroller = {
            offsetParent: {},
            scrollHeight: 1200,
            clientHeight: 600,
            scrollTop: 100,
        };
        const deps: any = {
            isTextEditEnabled: () => false,
            getScrollContainer: () => fakeScroller,
            openFind: vi.fn(),
            undo: vi.fn(),
            redo: vi.fn(),
            toggleBold: vi.fn(),
            toggleItalic: vi.fn(),
            toggleUnderline: vi.fn(),
            prevPage: vi.fn(),
            nextPage: nextPageMock,
        };

        const handler = createPdfKeyboardShortcutHandler(deps);
        let defaultPrevented = false;
        const event = {
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            shiftKey: false,
            key: 'ArrowDown',
            target: { tagName: 'DIV' },
            preventDefault: () => { defaultPrevented = true; },
            stopPropagation: () => {},
        } as unknown as KeyboardEvent;

        handler(event);

        expect(defaultPrevented).toBe(true);
        expect(fakeScroller.scrollTop).toBe(160);
        expect(nextPageMock).not.toHaveBeenCalled();

        // When reaching bottom (scrollTop + clientHeight >= scrollHeight - 5)
        fakeScroller.scrollTop = 598;
        handler(event);
        expect(nextPageMock).toHaveBeenCalledTimes(1);
    });

    it('contract 6: setHandToolActive toggles grab cursor (panning is pointer-driven — see hand_tool_pointer_pan_contract)', () => {
        installFakeDom(`
            <div id="pdf-scroll-container" style="display: block;"></div>
        `);

        setHandToolActive(true);
        expect(isHandToolActive()).toBe(true);

        const scroller = document.getElementById('pdf-scroll-container') as any;
        expect(scroller.style.cursor).toBe('grab');

        setHandToolActive(false);
        expect(isHandToolActive()).toBe(false);
        expect(scroller.style.cursor).toBe('');
    });

    it('contract 7: keyboard handler intercepts Ctrl+=, Ctrl+-, and Ctrl+0 and delegates to zoom controls', () => {
        const zoomInMock = vi.fn();
        const zoomOutMock = vi.fn();
        const resetZoomMock = vi.fn();
        const deps: any = {
            isTextEditEnabled: () => false,
            getScrollContainer: () => ({ offsetParent: {} } as any),
            openFind: vi.fn(),
            undo: vi.fn(),
            redo: vi.fn(),
            toggleBold: vi.fn(),
            toggleItalic: vi.fn(),
            toggleUnderline: vi.fn(),
            prevPage: vi.fn(),
            nextPage: vi.fn(),
            zoomIn: zoomInMock,
            zoomOut: zoomOutMock,
            resetZoom: resetZoomMock,
        };

        const handler = createPdfKeyboardShortcutHandler(deps);

        // Test Ctrl+= (or Ctrl++)
        let prevented = false;
        handler({
            ctrlKey: true,
            metaKey: false,
            altKey: false,
            shiftKey: false,
            key: '=',
            code: 'Equal',
            target: { tagName: 'DIV' },
            preventDefault: () => { prevented = true; },
            stopPropagation: () => {},
        } as unknown as KeyboardEvent);
        expect(prevented).toBe(true);
        expect(zoomInMock).toHaveBeenCalledTimes(1);

        // Test Ctrl+-
        prevented = false;
        handler({
            ctrlKey: true,
            metaKey: false,
            altKey: false,
            shiftKey: false,
            key: '-',
            code: 'Minus',
            target: { tagName: 'DIV' },
            preventDefault: () => { prevented = true; },
            stopPropagation: () => {},
        } as unknown as KeyboardEvent);
        expect(prevented).toBe(true);
        expect(zoomOutMock).toHaveBeenCalledTimes(1);

        // Test Ctrl+0
        prevented = false;
        handler({
            ctrlKey: true,
            metaKey: false,
            altKey: false,
            shiftKey: false,
            key: '0',
            code: 'Digit0',
            target: { tagName: 'DIV' },
            preventDefault: () => { prevented = true; },
            stopPropagation: () => {},
        } as unknown as KeyboardEvent);
        expect(prevented).toBe(true);
        expect(resetZoomMock).toHaveBeenCalledTimes(1);
    });

    it('contract 8: keyboard handler intercepts Home and End to jump to first and last pages', () => {
        const firstPageMock = vi.fn();
        const lastPageMock = vi.fn();
        const deps: any = {
            isTextEditEnabled: () => false,
            getScrollContainer: () => ({ offsetParent: {} } as any),
            openFind: vi.fn(),
            undo: vi.fn(),
            redo: vi.fn(),
            toggleBold: vi.fn(),
            toggleItalic: vi.fn(),
            toggleUnderline: vi.fn(),
            prevPage: vi.fn(),
            nextPage: vi.fn(),
            firstPage: firstPageMock,
            lastPage: lastPageMock,
        };

        const handler = createPdfKeyboardShortcutHandler(deps);

        // Test Home
        let prevented = false;
        handler({
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            shiftKey: false,
            key: 'Home',
            target: { tagName: 'DIV' },
            preventDefault: () => { prevented = true; },
            stopPropagation: () => {},
        } as unknown as KeyboardEvent);
        expect(prevented).toBe(true);
        expect(firstPageMock).toHaveBeenCalledTimes(1);

        // Test End
        prevented = false;
        handler({
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            shiftKey: false,
            key: 'End',
            target: { tagName: 'DIV' },
            preventDefault: () => { prevented = true; },
            stopPropagation: () => {},
        } as unknown as KeyboardEvent);
        expect(prevented).toBe(true);
        expect(lastPageMock).toHaveBeenCalledTimes(1);
    });

    it('contract 9: bindPdfDragDrop intercepts dragover and drop events with preventDefault and opens valid PDF', () => {
        const onFileDropped = vi.fn();
        const classes = new Set<string>();
        const listeners = new Map<string, any[]>();
        const container: any = {
            tagName: 'DIV',
            classList: {
                add: (c: string) => classes.add(c),
                remove: (c: string) => classes.delete(c),
                contains: (c: string) => classes.has(c),
            },
            contains: (child: any) => child === container,
            addEventListener: (type: string, fn: any) => {
                const list = listeners.get(type) ?? [];
                list.push(fn);
                listeners.set(type, list);
            },
            removeEventListener: (type: string, fn: any) => {
                const list = listeners.get(type) ?? [];
                listeners.set(type, list.filter((item) => item !== fn));
            },
            dispatchEvent: (event: any) => {
                const list = listeners.get(event.type) ?? [];
                for (const fn of list) fn(event);
                return !event.defaultPrevented;
            },
        };

        const unbind = bindPdfDragDrop({
            container,
            onFileDropped,
        });

        // 1. dragover should be prevented
        let overPrevented = false;
        const dragOverEvent: any = {
            type: 'dragover',
            defaultPrevented: false,
            preventDefault: () => { dragOverEvent.defaultPrevented = true; overPrevented = true; },
            stopPropagation: () => {},
            dataTransfer: {},
        };
        container.dispatchEvent(dragOverEvent);
        expect(overPrevented).toBe(true);
        expect(container.classList.contains('pdf-drag-target-active')).toBe(true);

        // 2. drop should be prevented and extract PDF file
        let dropPrevented = false;
        const dropEvent: any = {
            type: 'drop',
            defaultPrevented: false,
            preventDefault: () => { dropEvent.defaultPrevented = true; dropPrevented = true; },
            stopPropagation: () => {},
            dataTransfer: {
                files: [
                    { name: 'resume.pdf', path: 'C:/docs/resume.pdf', type: 'application/pdf' },
                ],
            },
        };
        container.dispatchEvent(dropEvent);
        expect(dropPrevented).toBe(true);
        expect(container.classList.contains('pdf-drag-target-active')).toBe(false);
        expect(onFileDropped).toHaveBeenCalledWith('C:/docs/resume.pdf', 'resume.pdf');

        unbind();
    });

    it('contract 10: bindPdfDragDrop ignores non-pdf files and filters first valid PDF from batch', () => {
        const onFileDropped = vi.fn();
        const classes = new Set<string>();
        const listeners = new Map<string, any[]>();
        const container: any = {
            tagName: 'DIV',
            classList: {
                add: (c: string) => classes.add(c),
                remove: (c: string) => classes.delete(c),
                contains: (c: string) => classes.has(c),
            },
            contains: (child: any) => child === container,
            addEventListener: (type: string, fn: any) => {
                const list = listeners.get(type) ?? [];
                list.push(fn);
                listeners.set(type, list);
            },
            removeEventListener: (type: string, fn: any) => {
                const list = listeners.get(type) ?? [];
                listeners.set(type, list.filter((item) => item !== fn));
            },
            dispatchEvent: (event: any) => {
                const list = listeners.get(event.type) ?? [];
                for (const fn of list) fn(event);
                return !event.defaultPrevented;
            },
        };

        const unbind = bindPdfDragDrop({
            container,
            onFileDropped,
        });

        // Drop non-pdf file (e.g. image or text)
        const dropInvalid: any = {
            type: 'drop',
            defaultPrevented: false,
            preventDefault: () => {},
            stopPropagation: () => {},
            dataTransfer: {
                files: [
                    { name: 'photo.png', path: 'C:/docs/photo.png', type: 'image/png' },
                ],
            },
        };
        container.dispatchEvent(dropInvalid);
        expect(onFileDropped).not.toHaveBeenCalled();

        // Drop mixed files (picks first PDF)
        const dropMixed: any = {
            type: 'drop',
            defaultPrevented: false,
            preventDefault: () => {},
            stopPropagation: () => {},
            dataTransfer: {
                files: [
                    { name: 'notes.txt', path: 'C:/docs/notes.txt', type: 'text/plain' },
                    { name: 'contract.pdf', path: 'C:/docs/contract.pdf', type: 'application/pdf' },
                ],
            },
        };
        container.dispatchEvent(dropMixed);
        expect(onFileDropped).toHaveBeenCalledWith('C:/docs/contract.pdf', 'contract.pdf');

        unbind();
    });
});

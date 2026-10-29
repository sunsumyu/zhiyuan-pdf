import { describe, it, expect, beforeEach, vi } from 'vitest';
import { syncResumeAiApiKeySection } from '../bridge/ai/resume_ai_panel_state_view';
import { createPdfKeyboardShortcutHandler } from '../bridge/viewer/pdf_keyboard';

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
});

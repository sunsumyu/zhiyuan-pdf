import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createPdfSidebarController, type PdfSidebarDeps } from '../bridge/viewer/pdf_sidebar';
import { createPdfKeyboardShortcutHandler } from '../bridge/viewer/pdf_keyboard';
import { showEmptyDocumentState } from '../bridge/viewer/pdf_viewer_dom';

function setupContractDom() {
    const elements = new Map<string, any>();

    function createMockElement(tag: string, id = '', initialClass = '') {
        const classes = new Set(initialClass.split(/\s+/).filter(Boolean));
        const children: any[] = [];
        const listeners = new Map<string, ((...args: any[]) => void)[]>();
        const attributes = new Map<string, string>();
        const style: Record<string, string> = {};

        const el: any = {
            tagName: tag.toUpperCase(),
            id,
            children,
            style,
            classList: {
                contains: (c: string) => classes.has(c),
                add: (c: string) => classes.add(c),
                remove: (c: string) => classes.delete(c),
                toggle: (c: string) => {
                    if (classes.has(c)) {
                        classes.delete(c);
                        return false;
                    }
                    classes.add(c);
                    return true;
                },
            },
            setAttribute: (k: string, v: string) => attributes.set(k, v),
            getAttribute: (k: string) => attributes.get(k) ?? null,
            appendChild: (child: any) => {
                children.push(child);
                return child;
            },
            addEventListener: (type: string, fn: any) => {
                const list = listeners.get(type) ?? [];
                list.push(fn);
                listeners.set(type, list);
            },
            removeEventListener: (type: string, fn: any) => {
                const list = listeners.get(type) ?? [];
                listeners.set(type, list.filter((l) => l !== fn));
            },
            dispatchEvent: (ev: any) => {
                const list = listeners.get(ev.type) ?? [];
                for (const fn of list) fn(ev);
            },
            click: () => {
                el.dispatchEvent({ type: 'click', preventDefault: () => {}, stopPropagation: () => {} });
            },
            querySelectorAll: (selector: string) => {
                const results: any[] = [];
                function search(node: any) {
                    for (const ch of node.children || []) {
                        if (selector.startsWith('.') && ch.classList?.contains(selector.slice(1))) {
                            results.push(ch);
                        }
                        search(ch);
                    }
                }
                search(el);
                return results;
            },
            querySelector: (selector: string) => {
                return el.querySelectorAll(selector)[0] ?? null;
            },
            closest: (selector: string) => {
                if (selector.startsWith('#') && el.id === selector.slice(1)) return el;
                if (selector.startsWith('.') && el.classList?.contains(selector.slice(1))) return el;
                return null;
            },
            scrollIntoView: vi.fn(),
            textContent: '',
            value: '',
        };

        let _className = initialClass;
        Object.defineProperty(el, 'className', {
            get: () => _className,
            set: (val: string) => {
                _className = val;
                classes.clear();
                val.split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
            },
        });

        let _innerHTML = '';
        Object.defineProperty(el, 'innerHTML', {
            get: () => _innerHTML,
            set: (val: string) => {
                _innerHTML = val;
                el.children.length = 0;
            },
        });

        if (id) elements.set(id, el);
        return el;
    }

    const container = createMockElement('div', 'pdf-thumbnails-container');
    const sidebar = createMockElement('aside', 'pdf-sidebar-left');
    const pageInput = createMockElement('input', 'pdf-current-page-input');
    const totalPages = createMockElement('span', 'pdf-total-pages');
    const filePath = createMockElement('span', 'file-path');
    const scrollContainer = createMockElement('main', 'pdf-scroll-container');
    const emptyState = createMockElement('div', 'pdf-empty-state');
    const wrapper = createMockElement('div', 'pdf-content-wrapper');

    (globalThis as any).document = {
        getElementById: (id: string) => elements.get(id) ?? null,
        createElement: (tag: string) => createMockElement(tag),
        querySelectorAll: (selector: string) => {
            const results: any[] = [];
            for (const el of elements.values()) {
                if (selector.startsWith('.') && el.classList?.contains(selector.slice(1))) {
                    results.push(el);
                }
            }
            return results;
        },
        activeElement: scrollContainer,
    };

    return { container, sidebar, elements };
}

describe('PDF Sidebar & UI Interactions Contract', () => {
    let mockContainer: any;
    let mockSidebar: any;
    let mockDeps: PdfSidebarDeps;

    beforeEach(() => {
        const { container, sidebar } = setupContractDom();
        mockContainer = container;
        mockSidebar = sidebar;

        mockDeps = {
            getContainer: () => mockContainer,
            getSidebarElement: () => mockSidebar,
            goToPage: vi.fn(),
            getCurrentPage: vi.fn(() => 0),
            getPageCount: vi.fn(() => 4),
        };
    });

    it('generates thumbnail items matching pageCount and sets active class on currentPage', () => {
        const controller = createPdfSidebarController(mockDeps);
        controller.syncDocumentPages(4, 0);

        const items = mockContainer.querySelectorAll('.thumbnail-item');
        expect(items.length).toBe(4);

        // First item should be active
        expect(items[0].classList.contains('active')).toBe(true);
        expect(items[1].classList.contains('active')).toBe(false);

        // Clicking 3rd item (pageIndex 2) triggers goToPage(2)
        items[2].click();
        expect(mockDeps.goToPage).toHaveBeenCalledWith(2);
    });

    it('updates active thumbnail when currentPage changes without re-rendering entire DOM', () => {
        const controller = createPdfSidebarController(mockDeps);
        controller.syncDocumentPages(4, 0);

        controller.setCurrentPage(2);
        const items = mockContainer.querySelectorAll('.thumbnail-item');
        expect(items[0].classList.contains('active')).toBe(false);
        expect(items[2].classList.contains('active')).toBe(true);
    });

    it('allows adding and navigating bookmarks without losing thumbnail state', () => {
        const controller = createPdfSidebarController(mockDeps);
        controller.syncDocumentPages(4, 0);

        // Switch to bookmarks
        controller.setTab('bookmarks');
        expect(controller.getCurrentTab()).toBe('bookmarks');

        // Add a bookmark for page 3
        controller.addBookmark(2, 'Section 3');
        const bookmarks = controller.getBookmarks();
        expect(bookmarks.length).toBe(1);
        expect(bookmarks[0].pageIndex).toBe(2);

        // Switch back to thumbnails
        controller.setTab('thumbnails');
        expect(controller.getCurrentTab()).toBe('thumbnails');

        // Thumbnails should still be populated
        const items = mockContainer.querySelectorAll('.thumbnail-item');
        expect(items.length).toBe(4);
    });

    it('updates bookmark add button target and clamps page bounds when page changes', () => {
        const controller = createPdfSidebarController(mockDeps);
        controller.syncDocumentPages(4, 0);
        controller.setTab('bookmarks');

        const addBtn = mockContainer.querySelector('.compact');
        expect(addBtn?.textContent).toBe('+ Bookmark Page 1');

        controller.setCurrentPage(2);
        const addBtnAfter = mockContainer.querySelector('.compact');
        expect(addBtnAfter?.textContent).toBe('+ Bookmark Page 3');

        // Clamps out of bounds page index
        controller.setCurrentPage(999);
        const addBtnClamped = mockContainer.querySelector('.compact');
        expect(addBtnClamped?.textContent).toBe('+ Bookmark Page 4');
    });

    it('toggles sidebar collapse state without getting stuck', () => {
        const controller = createPdfSidebarController(mockDeps);

        const isCollapsed1 = controller.toggleSidebar();
        expect(isCollapsed1).toBe(true);
        expect(mockSidebar.classList.contains('collapsed')).toBe(true);

        const isCollapsed2 = controller.toggleSidebar();
        expect(isCollapsed2).toBe(false);
        expect(mockSidebar.classList.contains('collapsed')).toBe(false);
    });

    it('handles Ctrl+P shortcut to trigger print non-destructively', () => {
        const printSpy = vi.fn();
        const scroller = (globalThis as any).document.getElementById('pdf-scroll-container');
        const handler = createPdfKeyboardShortcutHandler({
            isTextEditEnabled: () => false,
            getScrollContainer: () => scroller,
            openFind: vi.fn(),
            undo: vi.fn(),
            redo: vi.fn(),
            toggleBold: vi.fn(),
            toggleItalic: vi.fn(),
            toggleUnderline: vi.fn(),
            prevPage: vi.fn(),
            nextPage: vi.fn(),
            print: printSpy,
        } as any);

        const event = {
            key: 'p',
            ctrlKey: true,
            metaKey: false,
            altKey: false,
            shiftKey: false,
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
            target: scroller,
        } as any;

        handler(event);
        expect(printSpy).toHaveBeenCalled();
    });

    it('clears page counter and path when resetting to empty document state', () => {
        showEmptyDocumentState();
        const pageInput = (globalThis as any).document.getElementById('pdf-current-page-input');
        const totalPages = (globalThis as any).document.getElementById('pdf-total-pages');
        const filePath = (globalThis as any).document.getElementById('file-path');

        expect(pageInput?.value).toBe('1');
        expect(totalPages?.textContent).toBe('0');
        expect(filePath?.textContent).toBe('No file selected');
    });
});

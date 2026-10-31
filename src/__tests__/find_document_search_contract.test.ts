import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockFindInPageAsync = vi.fn();
const mockFindInDocumentAsync = vi.fn();

vi.mock('../bridge/find/find_facade', () => ({
    findInPageAsync: (...args: any[]) => mockFindInPageAsync(...args),
    findInDocumentAsync: (...args: any[]) => mockFindInDocumentAsync(...args),
    replaceOne: vi.fn(),
    replaceAll: vi.fn(),
}));

import { createPdfFindController } from '../bridge/find/pdf_find_controller';

describe('Find controller document search contract (ADR-0051 / Bug Analysis)', () => {
    let mockElements: Map<string, any>;
    const origDocument = (globalThis as any).document;

    beforeEach(() => {
        mockFindInPageAsync.mockReset();
        mockFindInDocumentAsync.mockReset();
        mockElements = new Map();

        const createEl = (id: string, initialProps: any = {}) => {
            const el = {
                id,
                style: {},
                classList: {
                    contains: vi.fn().mockReturnValue(false),
                    add: vi.fn(),
                    remove: vi.fn(),
                },
                addEventListener: vi.fn(),
                removeEventListener: vi.fn(),
                ...initialProps,
            };
            mockElements.set(id, el);
            return el;
        };

        createEl('pdf-find-container', { style: { display: 'none' } });
        createEl('pdf-find-input', { value: '', placeholder: 'Find in document...', focus: vi.fn(), select: vi.fn() });
        createEl('pdf-find-results', { textContent: '0 / 0' });
        createEl('pdf-find-prev-btn', { disabled: true });
        createEl('pdf-find-next-btn', { disabled: true });
        createEl('pdf-find-close-btn', {});
        createEl('pdf-search-overlay', { innerHTML: '', appendChild: vi.fn(), querySelector: vi.fn() });

        (globalThis as any).document = {
            getElementById: (id: string) => mockElements.get(id) ?? null,
            createElement: (tag: string) => ({
                tagName: tag.toUpperCase(),
                style: {},
                dataset: {},
                addEventListener: vi.fn(),
            }),
        };
    });

    afterEach(() => {
        (globalThis as any).document = origDocument;
    });

    it('defaults to document-wide search when #pdf-find-scope is absent from the DOM', async () => {
        // In index.html, #pdf-find-scope does not exist
        expect(document.getElementById('pdf-find-scope')).toBeNull();

        mockFindInDocumentAsync.mockResolvedValue({
            query: 'Page 3',
            totalMatches: 1,
            matches: [
                {
                    id: 'p3',
                    kind: 'paragraph-region',
                    pageIndex: 2,
                    pageWidth: 595,
                    pageHeight: 842,
                    lineIndex: 0,
                    sourceText: 'Page 3',
                    previewText: 'Page 3',
                    matchedText: 'Page 3',
                    objectIndices: [0],
                    boxRect: { left: 10, top: 20, width: 100, height: 20 },
                },
            ],
        });
        mockFindInPageAsync.mockResolvedValue(null);

        let hasMatches = false;
        const mockFindSession = {
            readToolbarState: vi.fn().mockImplementation(() => ({
                isOpen: true,
                countText: hasMatches ? '1 / 1' : '0 / 0',
                hasMatches,
                canReplaceCurrent: false,
                canReplaceAll: false,
            })),
            setResult: vi.fn().mockImplementation(() => {
                hasMatches = true;
                return {
                    state: {
                        isOpen: true,
                        query: 'Page 3',
                        scope: 'document',
                        activeIndex: 0,
                        totalMatches: 1,
                        matches: [],
                        currentPage: 0,
                    },
                    currentPageMatches: [],
                    navigateToPage: 2,
                };
            }),
            clear: vi.fn(),
            setCurrentPage: vi.fn().mockReturnValue(null),
        };

        const controller = createPdfFindController({
            getViewerSession: () => ({
                path: 'multipage.pdf',
                currentPage: 0,
                pageCount: 4,
            }),
            getWasmApi: () => ({
                FindSession: class {
                    readToolbarState = mockFindSession.readToolbarState;
                    setResult = mockFindSession.setResult;
                    clear = mockFindSession.clear;
                    setCurrentPage = mockFindSession.setCurrentPage;
                },
            } as any),
            getScrollContainer: () => null,
            goToPage: vi.fn().mockResolvedValue(undefined),
            documentEdits: {} as any,
            openRegionEditor: vi.fn(),
        });

        mockElements.get('pdf-find-input').value = 'Page 3';
        controller.initialize();
        await controller.refresh();

        // Contract: floating find container with no scope select MUST default to document-wide search
        expect(mockFindInDocumentAsync).toHaveBeenCalledWith(
            expect.objectContaining({
                path: 'multipage.pdf',
                pageCount: 4,
                query: 'Page 3',
            }),
        );
        expect(mockFindInPageAsync).not.toHaveBeenCalled();
    });

    it('respects explicit #pdf-find-scope selection when present in DOM', async () => {
        mockElements.set('pdf-find-scope', {
            id: 'pdf-find-scope',
            value: 'page',
            addEventListener: vi.fn(),
        });

        mockFindInPageAsync.mockResolvedValue({
            query: 'Page 1',
            totalMatches: 1,
            matches: [],
        });
        mockFindInDocumentAsync.mockResolvedValue(null);

        const mockFindSession = {
            readToolbarState: vi.fn().mockReturnValue({
                isOpen: true,
                countText: '1 / 1',
                hasMatches: true,
                canReplaceCurrent: false,
                canReplaceAll: false,
            }),
            setResult: vi.fn().mockReturnValue(null),
            clear: vi.fn(),
            setCurrentPage: vi.fn().mockReturnValue(null),
        };

        const controller = createPdfFindController({
            getViewerSession: () => ({
                path: 'multipage.pdf',
                currentPage: 0,
                pageCount: 4,
            }),
            getWasmApi: () => ({
                FindSession: class {
                    readToolbarState = mockFindSession.readToolbarState;
                    setResult = mockFindSession.setResult;
                    clear = mockFindSession.clear;
                    setCurrentPage = mockFindSession.setCurrentPage;
                },
            } as any),
            getScrollContainer: () => null,
            goToPage: vi.fn().mockResolvedValue(undefined),
            documentEdits: {} as any,
            openRegionEditor: vi.fn(),
        });

        mockElements.get('pdf-find-input').value = 'Page 1';
        controller.initialize();
        await controller.refresh();

        expect(mockFindInPageAsync).toHaveBeenCalledWith(
            expect.objectContaining({
                path: 'multipage.pdf',
                pageIndex: 0,
                query: 'Page 1',
            }),
        );
        expect(mockFindInDocumentAsync).not.toHaveBeenCalled();
    });
});

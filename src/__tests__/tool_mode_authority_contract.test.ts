import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    syncInteractionToolModeButtons,
    type InteractionToolMode,
} from '../bridge/viewer/pdf_viewer_dom';
import { PdfViewerAPI, type PdfViewerApiDeps } from '../bridge/viewer/pdf_viewer_api';
import { isHandToolActive, setHandToolActive } from '../bridge/viewer/pdf_hand_tool';

function createMockElement(id: string) {
    const classes = new Set<string>();
    return {
        id,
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
        dataset: {} as Record<string, string>,
        style: {
            opacity: '1',
            pointerEvents: 'auto',
            cursor: '',
            userSelect: '',
        },
        setAttribute: vi.fn(),
        removeAttribute: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
    };
}

describe('Tool Mode Authority & Mutual Exclusion Contract (ADR-0063)', () => {
    let domMap: Record<string, any>;

    beforeEach(() => {
        domMap = {
            'pdf-select-mode-btn': createMockElement('pdf-select-mode-btn'),
            'pdf-hand-mode-btn': createMockElement('pdf-hand-mode-btn'),
            'pdf-add-text-btn': createMockElement('pdf-add-text-btn'),
            'pdf-draw-btn': createMockElement('pdf-draw-btn'),
            'pdf-highlight-btn': createMockElement('pdf-highlight-btn'),
            'format-toolbar': createMockElement('format-toolbar'),
            'pdf-scroll-container': createMockElement('pdf-scroll-container'),
        };

        // Select tool active by default
        domMap['pdf-select-mode-btn'].classList.add('active');

        (globalThis as any).document = {
            getElementById: (id: string) => domMap[id] ?? null,
        };

        setHandToolActive(false);
    });

    it('CONTRACT 1: syncInteractionToolModeButtons ensures exactly one tool is active', () => {
        // 1. Switch to highlight
        syncInteractionToolModeButtons('highlight');
        expect(domMap['pdf-highlight-btn'].classList.contains('active')).toBe(true);
        expect(domMap['pdf-select-mode-btn'].classList.contains('active')).toBe(false);
        expect(domMap['pdf-hand-mode-btn'].classList.contains('active')).toBe(false);
        expect(domMap['pdf-add-text-btn'].classList.contains('active')).toBe(false);
        expect(domMap['pdf-draw-btn'].classList.contains('active')).toBe(false);
        expect(domMap['format-toolbar'].style.pointerEvents).toBe('none');

        // 2. Switch to text-edit
        syncInteractionToolModeButtons('text-edit');
        expect(domMap['pdf-add-text-btn'].classList.contains('active')).toBe(true);
        expect(domMap['pdf-highlight-btn'].classList.contains('active')).toBe(false);
        expect(domMap['pdf-select-mode-btn'].classList.contains('active')).toBe(false);
        expect(domMap['format-toolbar'].style.pointerEvents).toBe('auto');

        // 3. Switch to hand
        syncInteractionToolModeButtons('hand');
        expect(domMap['pdf-hand-mode-btn'].classList.contains('active')).toBe(true);
        expect(domMap['pdf-add-text-btn'].classList.contains('active')).toBe(false);
        expect(domMap['pdf-select-mode-btn'].classList.contains('active')).toBe(false);
        expect(domMap['format-toolbar'].style.pointerEvents).toBe('none');

        // 4. Switch back to select
        syncInteractionToolModeButtons('select');
        expect(domMap['pdf-select-mode-btn'].classList.contains('active')).toBe(true);
        expect(domMap['pdf-hand-mode-btn'].classList.contains('active')).toBe(false);
        expect(domMap['pdf-highlight-btn'].classList.contains('active')).toBe(false);
    });

    it('CONTRACT 2: api.setToolMode coordinates transitions across editor, annotation, and hand tools', async () => {
        let isTextEdit = false;
        let isHighlight = false;

        const mockEditorHost = {
            isTextEditEnabled: () => isTextEdit,
            isActive: () => isTextEdit,
            commitActiveEditor: vi.fn().mockResolvedValue(undefined),
            setTextEditEnabled: vi.fn((val: boolean) => { isTextEdit = val; }),
            syncTargets: vi.fn(),
            clear: vi.fn(),
            saveEdits: vi.fn(),
            applyFormatAction: vi.fn(),
        };

        const mockAnnotationController = {
            toggle: vi.fn(),
            setEnabled: vi.fn(async (val: boolean) => { isHighlight = val; }),
            isEnabled: () => isHighlight,
        };

        const mockDeps: any = {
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
            editorHost: mockEditorHost,
            annotationController: mockAnnotationController,
            commentController: { toggle: vi.fn(), togglePanel: vi.fn() },
            reviewController: { togglePanel: vi.fn() },
            findController: { toggle: vi.fn(), open: vi.fn(), close: vi.fn(), next: vi.fn(), prev: vi.fn() },
            resumeAiController: { togglePanel: vi.fn(), applyAllSuggestions: vi.fn() },
            defaultPageWidth: 595,
            defaultPageHeight: 842,
            prefetchAdjacentPreviews: vi.fn(),
            openTextPdfFlow: vi.fn(),
            clearVectorHost: vi.fn(),
            geometryProbe: {},
        };

        const api = new PdfViewerAPI(mockDeps);
        expect(api.getToolMode()).toBe('select');

        // Transition 1: Enter highlight
        await api.setToolMode('highlight');
        expect(api.getToolMode()).toBe('highlight');
        expect(mockAnnotationController.setEnabled).toHaveBeenCalledWith(true);
        expect(isHandToolActive()).toBe(false);
        expect(isTextEdit).toBe(false);

        // Transition 2: Switch to hand tool
        await api.setToolMode('hand');
        expect(api.getToolMode()).toBe('hand');
        expect(mockAnnotationController.setEnabled).toHaveBeenCalledWith(false);
        expect(isHandToolActive()).toBe(true);
        expect(isTextEdit).toBe(false);

        // Transition 3: Switch to text edit
        await api.setToolMode('text-edit');
        expect(api.getToolMode()).toBe('text-edit');
        expect(isHandToolActive()).toBe(false);
        expect(mockEditorHost.setTextEditEnabled).toHaveBeenCalledWith(true);

        // Transition 4: Return to select
        await api.setToolMode('select');
        expect(api.getToolMode()).toBe('select');
        expect(mockEditorHost.commitActiveEditor).toHaveBeenCalled();
        expect(mockEditorHost.setTextEditEnabled).toHaveBeenCalledWith(false);
        expect(isHandToolActive()).toBe(false);
    });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PdfViewerAPI, type PdfViewerApiDeps } from '../bridge/viewer/pdf_viewer_api';

describe('Editor in-block undo/redo contract (ADR-0050 / Bug Postmortem)', () => {
    let mockDeps: PdfViewerApiDeps;
    let mockWasmApi: any;
    let mockEditorHost: any;

    beforeEach(() => {
        mockWasmApi = {
            undoDocumentPipeline: vi.fn().mockReturnValue({ changed: false }),
            redoDocumentPipeline: vi.fn().mockReturnValue({ changed: false }),
        };

        mockEditorHost = {
            isTextEditEnabled: vi.fn().mockReturnValue(true),
            isActive: vi.fn().mockReturnValue(true),
            undo: vi.fn().mockResolvedValue(true),
            redo: vi.fn().mockResolvedValue(true),
            commitActiveEditor: vi.fn().mockResolvedValue(undefined),
            clear: vi.fn(),
            saveEdits: vi.fn(),
            applyFormatAction: vi.fn(),
            setTextEditEnabled: vi.fn(),
            syncTargets: vi.fn(),
        };

        mockDeps = {
            ensureWasmInitialized: vi.fn().mockResolvedValue(undefined),
            getWasmApi: () => mockWasmApi,
            readPath: () => 'document.pdf',
            readCurrentPage: () => 0,
            readPageCount: () => 4,
            requestPageTurn: vi.fn(),
            setCurrentPage: vi.fn(),
            refreshDocument: vi.fn().mockResolvedValue(undefined),
            resetPdfViewerState: vi.fn(),
            renderScheduler: {} as any,
            renderCurrentPage: vi.fn().mockResolvedValue(undefined),
            clampZoom: (z: number) => z,
            syncZoomSelect: vi.fn(),
            syncTextEditButton: vi.fn(),
            readTargetZoom: () => 1.0,
            editorHost: mockEditorHost,
            annotationController: { toggle: vi.fn() },
            commentController: { toggle: vi.fn(), togglePanel: vi.fn() },
            reviewController: { togglePanel: vi.fn() },
            findController: {
                toggle: vi.fn(),
                open: vi.fn(),
                close: vi.fn(),
                next: vi.fn(),
                prev: vi.fn(),
            },
            resumeAiController: {
                togglePanel: vi.fn(),
                applyAllSuggestions: vi.fn(),
            },
            defaultPageWidth: 595,
            defaultPageHeight: 842,
            prefetchAdjacentPreviews: vi.fn().mockResolvedValue(undefined),
            openTextPdfFlow: vi.fn(),
            clearVectorHost: vi.fn(),
            geometryProbe: {},
        };
    });

    it('undo() delegates to in-block editorHost.undo() when active without committing or rolling back', async () => {
        const api = new PdfViewerAPI(mockDeps);
        await api.undo();

        // Must prioritize in-block undo
        expect(mockEditorHost.undo).toHaveBeenCalledTimes(1);
        // Must NOT prematurely commit the active typing
        expect(mockEditorHost.commitActiveEditor).not.toHaveBeenCalled();
        // Must NOT trigger document-level undo
        expect(mockWasmApi.undoDocumentPipeline).not.toHaveBeenCalled();
    });

    it('redo() delegates to in-block editorHost.redo() when active without committing or rolling back', async () => {
        const api = new PdfViewerAPI(mockDeps);
        await api.redo();

        // Must prioritize in-block redo
        expect(mockEditorHost.redo).toHaveBeenCalledTimes(1);
        expect(mockEditorHost.commitActiveEditor).not.toHaveBeenCalled();
        expect(mockWasmApi.redoDocumentPipeline).not.toHaveBeenCalled();
    });

    it('undo() falls back to document-level undo when editor is not actively editing a block', async () => {
        mockEditorHost.isActive.mockReturnValue(false);
        mockWasmApi.undoDocumentPipeline.mockReturnValue({ changed: true });

        const api = new PdfViewerAPI(mockDeps);
        await api.undo();

        expect(mockEditorHost.undo).not.toHaveBeenCalled();
        expect(mockEditorHost.commitActiveEditor).toHaveBeenCalledTimes(1);
        expect(mockWasmApi.undoDocumentPipeline).toHaveBeenCalledTimes(1);
        expect(mockDeps.refreshDocument).toHaveBeenCalledWith('undo');
    });

    it('undo() falls back to document-level undo when in-block history stack has exhausted (returns false)', async () => {
        mockEditorHost.isActive.mockReturnValue(true);
        mockEditorHost.undo.mockResolvedValue(false);
        mockWasmApi.undoDocumentPipeline.mockReturnValue({ changed: true });

        const api = new PdfViewerAPI(mockDeps);
        await api.undo();

        expect(mockEditorHost.undo).toHaveBeenCalledTimes(1);
        expect(mockEditorHost.commitActiveEditor).toHaveBeenCalledTimes(1);
        expect(mockWasmApi.undoDocumentPipeline).toHaveBeenCalledTimes(1);
        expect(mockDeps.refreshDocument).toHaveBeenCalledWith('undo');
    });
});

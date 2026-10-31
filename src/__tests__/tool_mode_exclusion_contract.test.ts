import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../bridge/shared/wasm_loader', () => ({
    targetInvokeV3: vi.fn(async (cmd: string) => {
        if (cmd === 'read_highlights') return { highlights: [] };
        if (cmd === 'read_annotation_targets') {
            return {
                targets: [{
                    id: 'r1', kind: 'paragraph', pageIndex: 0, pageWidth: 595, pageHeight: 842,
                    label: 'p', boxRect: { left: 10, top: 10, width: 100, height: 20 },
                }],
            };
        }
        return {};
    }),
}));

import { createPdfAnnotationController } from '../bridge/annotation/pdf_annotation_controller';
import { PdfViewerAPI, type PdfViewerApiDeps } from '../bridge/viewer/pdf_viewer_api';

function mockEl(id: string): any {
    const classes = new Set<string>();
    return {
        id,
        innerHTML: '',
        style: {} as Record<string, string>,
        dataset: {} as Record<string, string>,
        children: [] as any[],
        classList: {
            contains: (c: string) => classes.has(c),
            add: (c: string) => classes.add(c),
            remove: (c: string) => classes.delete(c),
            toggle: (c: string, force?: boolean) => {
                const on = force ?? !classes.has(c);
                if (on) classes.add(c); else classes.delete(c);
                return on;
            },
        },
        setAttribute: vi.fn(),
        appendChild(child: any) { this.children.push(child); },
        addEventListener: vi.fn(),
    };
}

describe('Tool mode mutual exclusion contract (highlight vs text-edit / select / hand)', () => {
    let dom: Record<string, any>;

    beforeEach(() => {
        dom = {
            'pdf-highlight-btn': mockEl('pdf-highlight-btn'),
            'pdf-annotation-overlay': mockEl('pdf-annotation-overlay'),
            'pdf-annotation-target-overlay': mockEl('pdf-annotation-target-overlay'),
        };
        (globalThis as any).document = {
            getElementById: (id: string) => dom[id] ?? null,
            createElement: () => mockEl(''),
        };
    });

    it('annotation controller can be explicitly disabled: targets stop intercepting clicks and button deactivates', async () => {
        const controller = createPdfAnnotationController({
            getViewerSession: () => ({ path: 'doc.pdf', currentPage: 0 }),
            documentEdits: { refreshDocument: vi.fn() } as any,
        });
        await controller.toggle();
        expect(controller.isEnabled()).toBe(true);
        expect(dom['pdf-annotation-target-overlay'].style.pointerEvents).toBe('auto');

        await controller.setEnabled(false);
        expect(controller.isEnabled()).toBe(false);
        expect(dom['pdf-annotation-target-overlay'].style.pointerEvents).toBe('none');
        expect(dom['pdf-highlight-btn'].classList.contains('active')).toBe(false);

        // Idempotent: disabling again must not flip it back on (no blind toggle)
        await controller.setEnabled(false);
        expect(controller.isEnabled()).toBe(false);
    });

    function buildApi(annotationController: any, editorEnabled: { v: boolean }) {
        const editorHost: any = {
            isTextEditEnabled: () => editorEnabled.v,
            isActive: () => false,
            commitActiveEditor: vi.fn().mockResolvedValue(undefined),
            setTextEditEnabled: vi.fn((e: boolean) => { editorEnabled.v = e; }),
            syncTargets: vi.fn(),
            clear: vi.fn(),
            saveEdits: vi.fn(),
            applyFormatAction: vi.fn(),
        };
        const deps = {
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
            readTargetZoom: () => 1,
            editorHost,
            annotationController,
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
        } as unknown as PdfViewerApiDeps;
        return new PdfViewerAPI(deps);
    }

    it('enabling text-edit mode switches highlight mode off', async () => {
        const annotationController = { toggle: vi.fn(), setEnabled: vi.fn().mockResolvedValue(undefined), isEnabled: () => true };
        const api = buildApi(annotationController, { v: false });
        await api.toggleTextEditMode();
        expect(annotationController.setEnabled).toHaveBeenCalledWith(false);
    });

    it('exitAnnotationMode() disables highlight mode without blind toggling', async () => {
        const annotationController = { toggle: vi.fn(), setEnabled: vi.fn().mockResolvedValue(undefined), isEnabled: () => true };
        const api = buildApi(annotationController, { v: false });
        await (api as any).exitAnnotationMode();
        expect(annotationController.setEnabled).toHaveBeenCalledWith(false);
        expect(annotationController.toggle).not.toHaveBeenCalled();
    });
});

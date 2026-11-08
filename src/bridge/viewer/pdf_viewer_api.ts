import { targetInvokeV3 } from '../shared/wasm_loader';
import { emitPdfDiagnostic } from '../shared/diagnostics';
import type { RenderReason } from '../render/frame_plan';
import type { RenderScheduler } from '../render/render_scheduler';
import type { PdfEditSource } from '../document/document_edit_api';
import type { EditorFormatAction } from '../editor/types';
import type { PageTurnDecision } from './page_presentation_runtime';
import type { PdfSidebarController, PdfSidebarTab } from './pdf_sidebar';
import { syncInteractionToolModeButtons, type InteractionToolMode } from './pdf_viewer_dom';
import { isHandToolActive, setHandToolActive } from './pdf_hand_tool';


import type { WasmModule } from '../shared/wasm_loader';

export type PdfViewerApiDeps = {
    ensureWasmInitialized: () => Promise<unknown>;
    getWasmApi: () => WasmModule;
    readPath: () => string | null;
    readCurrentPage: () => number;
    readPageCount: () => number;
    requestPageTurn: (targetPage: number, reason: 'next' | 'prev' | 'jump', nowMs?: number) => PageTurnDecision;
    setCurrentPage: (pageIndex: number) => void;
    refreshDocument: (reason: PdfEditSource) => Promise<unknown>;
    resetPdfViewerState: () => void;
    renderScheduler: RenderScheduler;
    renderCurrentPage: (reason?: RenderReason) => Promise<void>;
    clampZoom: (zoom: number) => number;
    syncZoomSelect: () => void;
    syncTextEditButton: () => void;
    readTargetZoom: () => number;
    editorHost: {
        clear: () => void;
        isTextEditEnabled: () => boolean;
        isActive?: () => boolean;
        undo?: () => Promise<boolean>;
        redo?: () => Promise<boolean>;
        commitActiveEditor: () => Promise<unknown>;
        saveEdits: () => Promise<{
            saved?: boolean;
            hadPersistablePatches?: boolean;
            errorMessage?: string | null;
        }>;
        applyFormatAction: (action: EditorFormatAction) => Promise<void>;
        setTextEditEnabled: (enabled: boolean) => void;
        syncTargets: (displayZoom: number) => void;
    };
    annotationController: {
        toggle: () => Promise<void>;
        setEnabled?: (enabled: boolean) => Promise<void>;
        isEnabled?: () => boolean;
    };
    commentController: {
        toggle: () => Promise<void>;
        togglePanel: () => Promise<void>;
        setEnabled?: (enabled: boolean) => Promise<void>;
        isEnabled?: () => boolean;
    };
    reviewController: { togglePanel: () => Promise<void> };
    findController: {
        toggle: () => void;
        open: () => void;
        close: () => void;
        next: () => Promise<void>;
        prev: () => Promise<void>;
    };
    resumeAiController: {
        togglePanel: () => void;
        applyAllSuggestions: () => Promise<unknown>;
    };
    defaultPageWidth: number;
    defaultPageHeight: number;
    openTextPdfFlow: (path: string) => Promise<void>;
    clearVectorHost: () => void;
    geometryProbe: unknown;
    prefetchAdjacentPreviews: (path: string, currentPage: number, pageCount: number) => void;
    sidebarController?: PdfSidebarController;
};

export class PdfViewerAPI {
    private deps: PdfViewerApiDeps;
    private activeToolMode: InteractionToolMode = 'select';

    getToolMode(): InteractionToolMode {
        return this.activeToolMode;
    }

    async setToolMode(mode: InteractionToolMode): Promise<void> {
        const prevMode = this.activeToolMode;
        this.activeToolMode = mode;

        // 1. Exit other modes to enforce strict mutual exclusion
        if (mode !== 'text-edit' && (prevMode === 'text-edit' || this.deps.editorHost.isTextEditEnabled())) {
            await this.deps.editorHost.commitActiveEditor();
            this.deps.editorHost.setTextEditEnabled(false);
            if (this.deps.readPath()) {
                this.deps.editorHost.syncTargets(this.deps.readTargetZoom());
            }
        }
        if (mode !== 'hand') {
            setHandToolActive(false);
        }
        if (mode !== 'highlight') {
            await this.deps.annotationController.setEnabled?.(false);
        }
        await this.deps.commentController.setEnabled?.(false);

        // 2. Enter new mode
        if (mode === 'text-edit') {
            this.deps.editorHost.setTextEditEnabled(true);
            if (this.deps.readPath()) {
                this.deps.editorHost.syncTargets(this.deps.readTargetZoom());
            }
        } else if (mode === 'hand') {
            setHandToolActive(true);
        } else if (mode === 'highlight') {
            await this.deps.annotationController.setEnabled?.(true);
        }

        // 3. Single-writer sync for toolbar DOM buttons
        syncInteractionToolModeButtons(mode);
    }

    constructor(deps: PdfViewerApiDeps) {
        this.deps = deps;
    }

    // === Document Lifecycle ===

    async openPdfFile(path?: string): Promise<void> {
        await this.deps.ensureWasmInitialized();
        if (path) {
            await this.deps.openTextPdfFlow(path);
            return;
        }
        const wasm = this.deps.getWasmApi();
        const openResult = await wasm.pickDocumentPipeline({
            initialZoom: 1.0,
            defaultPageWidth: this.deps.defaultPageWidth,
            defaultPageHeight: this.deps.defaultPageHeight,
        });
        if (openResult?.opened && openResult?.path) {
            this.deps.clearVectorHost();
            this.deps.editorHost.clear();
            this.deps.syncZoomSelect();
            this.deps.syncTextEditButton();
            await this.deps.renderCurrentPage();
        }
    }

    closePdf(): void {
        this.deps.resetPdfViewerState();
    }

    async renderCurrentPage(reason?: RenderReason): Promise<void> {
        await this.deps.renderCurrentPage(reason);
    }

    // === Sidebar ===
    getSidebarController(): PdfSidebarController | undefined {
        return this.deps.sidebarController;
    }

    toggleSidebar(): boolean {
        return this.deps.sidebarController?.toggleSidebar() ?? false;
    }

    setSidebarTab(tab: PdfSidebarTab): void {
        this.deps.sidebarController?.setTab(tab);
    }

    // === Page Navigation ===

    async prevPage(): Promise<void> {
        const current = this.deps.readCurrentPage();
        const nowMs = performance.now();
        const decision = this.deps.requestPageTurn(Math.max(0, current - 1), 'prev', nowMs);
        if (!decision.accepted) return;
        this.deps.setCurrentPage(decision.targetPage);
        const path = this.deps.readPath();
        const pageCount = this.deps.readPageCount();
        if (path && pageCount > 0) {
            this.deps.prefetchAdjacentPreviews(path, decision.targetPage, pageCount);
        }
        await this.deps.renderScheduler.requestRender('navigation', 'navigation', {
            pageTurnId: decision.pageTurnId,
            targetPage: decision.targetPage,
        });
    }

    async nextPage(): Promise<void> {
        const current = this.deps.readCurrentPage();
        const nowMs = performance.now();
        const decision = this.deps.requestPageTurn(current + 1, 'next', nowMs);
        if (!decision.accepted) return;
        this.deps.setCurrentPage(decision.targetPage);
        const path = this.deps.readPath();
        const pageCount = this.deps.readPageCount();
        if (path && pageCount > 0) {
            this.deps.prefetchAdjacentPreviews(path, decision.targetPage, pageCount);
        }
        await this.deps.renderScheduler.requestRender('navigation', 'navigation', {
            pageTurnId: decision.pageTurnId,
            targetPage: decision.targetPage,
        });
    }

    async goToPage(pageIndex: number): Promise<void> {
        const pageCount = this.deps.readPageCount();
        if (pageCount <= 0 || !Number.isFinite(pageIndex)) {
            const currentPageInput = document.getElementById('pdf-current-page-input') as HTMLInputElement | null;
            if (currentPageInput) {
                currentPageInput.value = String(this.deps.readCurrentPage() + 1);
            }
            return;
        }
        const clampedPage = Math.max(0, Math.min(pageCount - 1, Math.floor(pageIndex)));
        const nowMs = performance.now();
        const decision = this.deps.requestPageTurn(clampedPage, 'jump', nowMs);
        if (!decision.accepted) {
            const currentPageInput = document.getElementById('pdf-current-page-input') as HTMLInputElement | null;
            if (currentPageInput) {
                currentPageInput.value = String(this.deps.readCurrentPage() + 1);
            }
            return;
        }
        this.deps.setCurrentPage(decision.targetPage);
        const path = this.deps.readPath();
        if (path && pageCount > 0) {
            this.deps.prefetchAdjacentPreviews(path, decision.targetPage, pageCount);
        }
        await this.deps.renderScheduler.requestRender('navigation', 'navigation', {
            pageTurnId: decision.pageTurnId,
            targetPage: decision.targetPage,
        });
    }

    async firstPage(): Promise<void> {
        await this.goToPage(0);
    }

    async lastPage(): Promise<void> {
        const pageCount = this.deps.readPageCount();
        if (pageCount > 0) {
            await this.goToPage(pageCount - 1);
        }
    }

    // === Zoom ===

    async resetZoom(): Promise<void> {
        await this.setZoom('1.0');
    }


    async setZoom(val: string): Promise<void> {
        let zoom = parseFloat(val);
        if (val.includes('%')) zoom = zoom / 100;
        const nextZoom = this.deps.clampZoom(zoom);
        const result = this.deps.getWasmApi().applyZoomSelection?.(nextZoom);
        this.deps.syncZoomSelect();
        if (result?.changed) {
            await this.deps.renderCurrentPage();
        }
    }

    async stepZoom(delta: number): Promise<void> {
        const currentZoom = this.deps.readTargetZoom();
        const nextZoom = this.deps.clampZoom(Math.round((currentZoom + delta) * 100) / 100);
        await this.setZoom(String(nextZoom));
    }

    // === Edit Operations ===

    async undo(): Promise<void> {
        if (this.deps.editorHost.isActive?.()) {
            const handled = await this.deps.editorHost.undo?.();
            if (handled) return;
        }
        if (this.deps.editorHost.isTextEditEnabled()) {
            await this.deps.editorHost.commitActiveEditor();
        }
        const wasm = this.deps.getWasmApi();
        const result = wasm.undoDocumentPipeline?.() as { changed?: boolean } | null;
        if (result?.changed) {
            await this.deps.refreshDocument('undo');
            return;
        }
        await this.undoSavedEdit();
    }

    async redo(): Promise<void> {
        if (this.deps.editorHost.isActive?.()) {
            const handled = await this.deps.editorHost.redo?.();
            if (handled) return;
        }
        if (this.deps.editorHost.isTextEditEnabled()) {
            await this.deps.editorHost.commitActiveEditor();
        }
        const wasm = this.deps.getWasmApi();
        const result = wasm.redoDocumentPipeline?.() as { changed?: boolean } | null;
        if (result?.changed) {
            await this.deps.refreshDocument('redo');
            return;
        }
        await this.redoSavedEdit();
    }

    async rotate(delta = 90): Promise<void> {
        const result = await this.deps.getWasmApi().rotateDocumentPipeline?.(delta);
        if (!result?.rotated) return;
        await this.deps.refreshDocument('rotate');
    }

    async save(): Promise<void> {
        const saveResult = await this.deps.editorHost.saveEdits();
        if (saveResult.saved || saveResult.hadPersistablePatches) {
            if (!saveResult.saved) {
                console.warn('[PDF][save] failed', saveResult.errorMessage ?? 'unknown');
            }
            return;
        }
        await this.deps.resumeAiController.applyAllSuggestions();
    }

    // === Text Edit Mode ===

    async toggleTextEditMode(): Promise<void> {
        if (this.activeToolMode === 'text-edit') {
            await this.setToolMode('select');
        } else {
            await this.setToolMode('text-edit');
        }
    }

    async exitTextEditMode(): Promise<void> {
        if (this.activeToolMode === 'text-edit') {
            await this.setToolMode('select');
        } else {
            this.deps.editorHost.setTextEditEnabled(false);
            if (this.deps.readPath()) {
                this.deps.editorHost.syncTargets(this.deps.readTargetZoom());
            }
            syncInteractionToolModeButtons(this.activeToolMode);
        }
    }

    // === Annotation ===

    async toggleAnnotation(): Promise<void> {
        if (this.activeToolMode === 'highlight') {
            await this.setToolMode('select');
        } else {
            await this.setToolMode('highlight');
        }
    }

    async exitAnnotationMode(): Promise<void> {
        if (this.activeToolMode === 'highlight') {
            await this.setToolMode('select');
        } else {
            await this.deps.annotationController.setEnabled?.(false);
        }
    }

    // === Comment ===

    async toggleComment(): Promise<void> {
        const wasEnabled = this.deps.commentController.isEnabled?.() ?? false;
        if (!wasEnabled && (this.activeToolMode !== 'select' || this.deps.editorHost.isTextEditEnabled() || this.deps.annotationController.isEnabled?.())) {
            await this.setToolMode('select');
        }
        return this.deps.commentController.toggle();
    }

    async exitCommentMode(): Promise<void> {
        await this.deps.commentController.setEnabled?.(false);
    }

    async resetToolMode(): Promise<void> {
        await this.setToolMode('select');
        await this.deps.commentController.setEnabled?.(false);
    }

    async toggleCommentPanel(): Promise<void> {
        return this.deps.commentController.togglePanel();
    }

    // === Review ===

    async toggleReviewPanel(): Promise<void> {
        return this.deps.reviewController.togglePanel();
    }

    // === Format ===

    async toggleBold(): Promise<void> {
        return this.deps.editorHost.applyFormatAction({ type: 'toggleBold' });
    }

    async toggleItalic(): Promise<void> {
        return this.deps.editorHost.applyFormatAction({ type: 'toggleItalic' });
    }

    async toggleUnderline(): Promise<void> {
        return this.deps.editorHost.applyFormatAction({ type: 'toggleUnderline' });
    }

    async setColor(color: string): Promise<void> {
        return this.deps.editorHost.applyFormatAction({ type: 'setColor', color });
    }

    async setFontFamily(fontFamily: string): Promise<void> {
        return this.deps.editorHost.applyFormatAction({ type: 'setFontFamily', fontFamily });
    }

    async setFontSize(fontSize: number): Promise<void> {
        return this.deps.editorHost.applyFormatAction({ type: 'setFontSize', fontSize });
    }

    async increaseFontSize(): Promise<void> {
        return this.deps.editorHost.applyFormatAction({ type: 'increaseFontSize' });
    }

    async decreaseFontSize(): Promise<void> {
        return this.deps.editorHost.applyFormatAction({ type: 'decreaseFontSize' });
    }

    async setCharSpacing(charSpacing: number): Promise<void> {
        return this.deps.editorHost.applyFormatAction({ type: 'setCharSpacing', charSpacing });
    }

    async setLineHeight(lineHeight: number): Promise<void> {
        return this.deps.editorHost.applyFormatAction({ type: 'setLineHeight', lineHeight });
    }

    async setParagraphMode(mode: string): Promise<void> {
        return this.deps.editorHost.applyFormatAction({ type: 'setParagraphMode', mode });
    }

    async setAlignment(alignment: 'left' | 'center' | 'right' | 'justify'): Promise<void> {
        return this.deps.editorHost.applyFormatAction({ type: 'setAlignment', alignment });
    }

    async setListKind(listKind: 'none' | 'bullet' | 'numbering'): Promise<void> {
        return this.deps.editorHost.applyFormatAction({ type: 'setListKind', listKind });
    }

    // === AI ===

    toggleAiPanel(): void {
        this.deps.resumeAiController.togglePanel();
    }

    // === Find ===

    toggleFind(): void {
        this.deps.findController.toggle();
    }

    openFind(): void {
        this.deps.findController.open();
    }

    closeFind(): void {
        this.deps.findController.close();
    }

    async findNext(): Promise<void> {
        return this.deps.findController.next();
    }

    async findPrev(): Promise<void> {
        return this.deps.findController.prev();
    }

    // === Helpers ===

    private async undoSavedEdit(): Promise<boolean> {
        const path = this.deps.readPath();
        if (!path) return false;
        try {
            await targetInvokeV3('undo', { path });
            await this.deps.refreshDocument('rollback');
            return true;
        } catch (error) {
            console.warn('[PDF][undo][rollback] failed', error);
            return false;
        }
    }

    private async redoSavedEdit(): Promise<boolean> {
        const path = this.deps.readPath();
        if (!path) return false;
        try {
            await targetInvokeV3('redo', { path });
            await this.deps.refreshDocument('redo-rollback');
            return true;
        } catch (error) {
            console.warn('[PDF][redo][rollback] failed', error);
            return false;
        }
    }
}

// Global instance (legacy compatibility during migration)
let globalApi: PdfViewerAPI | null = null;

type PageTurnBenchOptions = {
    count?: number;
    intervalMs?: number;
    settleMs?: number;
    direction?: 'next' | 'prev';
    awaitEach?: boolean;
};

function wait(ms: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function runPageTurnBench(
    options: PageTurnBenchOptions = {},
    readCurrentPage: () => number | null,
): Promise<{
    count: number;
    intervalMs: number;
    settleMs: number;
    direction: 'next' | 'prev';
    awaitEach: boolean;
    startPage: number | null;
    endPage: number | null;
    dispatchElapsedMs: number;
    totalElapsedMs: number;
}> {
    const api = globalApi;
    if (!api) throw new Error('PDF viewer API is not registered');
    const count = Math.max(1, Math.min(500, Math.floor(Number(options.count ?? 20))));
    const intervalMs = Math.max(0, Math.min(5_000, Number(options.intervalMs ?? 16)));
    const settleMs = Math.max(0, Math.min(10_000, Number(options.settleMs ?? 500)));
    const direction = options.direction === 'prev' ? 'prev' : 'next';
    const awaitEach = options.awaitEach === true;
    const startedAt = performance.now();
    const startPage = readCurrentPage();

    emitPdfDiagnostic('PROF', 'page-turn.bench-start', {
        count,
        intervalMs,
        settleMs,
        direction,
        awaitEach,
        startPage,
    });

    for (let index = 0; index < count; index += 1) {
        const pressAt = performance.now();
        const pageBefore = readCurrentPage();
        emitPdfDiagnostic('PROF', 'page-turn.bench-press', {
            index,
            direction,
            pageBefore,
            sinceStartMs: pressAt - startedAt,
        });
        const turn = direction === 'prev' ? api.prevPage() : api.nextPage();
        if (awaitEach) {
            await turn;
        } else {
            void turn;
        }
        if (index < count - 1) {
            await wait(intervalMs);
        }
    }

    const dispatchedAt = performance.now();
    if (settleMs > 0) {
        await wait(settleMs);
    }
    const endedAt = performance.now();
    const endPage = readCurrentPage();
    emitPdfDiagnostic('PROF', 'page-turn.bench-end', {
        count,
        intervalMs,
        settleMs,
        direction,
        awaitEach,
        startPage,
        endPage,
        dispatchElapsedMs: dispatchedAt - startedAt,
        totalElapsedMs: endedAt - startedAt,
    });
    return {
        count,
        intervalMs,
        settleMs,
        direction,
        awaitEach,
        startPage,
        endPage,
        dispatchElapsedMs: dispatchedAt - startedAt,
        totalElapsedMs: endedAt - startedAt,
    };
}

export function registerPdfViewerAPI(deps: PdfViewerApiDeps): PdfViewerAPI {
    globalApi = new PdfViewerAPI(deps);

    // V3 callbacks (required by WASM bridge)
    const w = window as any;
    w.onDebugV3 = (label: string, payload: string) => {
        console.log(`[PDF-RUST][${label}] ${payload}`);
    };
    w.onOpenV3 = () => {};
    w.onCloseV3 = () => {};
    w.onInputV3 = () => {
        window.requestAnimationFrame(() => {
            void deps.renderCurrentPage();
        });
    };
    w.onCommitV3 = () => {
        window.requestAnimationFrame(() => {
            void deps.renderCurrentPage();
        });
    };
    w.onCancelV3 = () => {
        deps.editorHost.clear();
        deps.syncTextEditButton();
    };
    w.__pdfViewerGeometryProbe = deps.geometryProbe;

    // Bind legacy window.* functions for backward compatibility
    w.getPdfViewerAPI = () => globalApi;
    w.pdfToggleSidebar = () => globalApi!.toggleSidebar();
    w.pdfSetSidebarTab = (tab: any) => globalApi!.setSidebarTab(tab);
    w.openPdfFile = (path?: string) => globalApi!.openPdfFile(path);
    w.pdfPrevPage = () => globalApi!.prevPage();
    w.pdfNextPage = () => globalApi!.nextPage();
    w.pdfFirstPage = () => globalApi!.firstPage();
    w.pdfLastPage = () => globalApi!.lastPage();
    w.pdfRunPageTurnBench = (options?: PageTurnBenchOptions) =>
        runPageTurnBench(options, deps.readCurrentPage);
    w.pdfZoomChange = (val: string) => globalApi!.setZoom(val);
    w.pdfResetZoom = () => globalApi!.resetZoom();
    w.closePdf = () => globalApi!.closePdf();
    w.pdfUndo = () => globalApi!.undo();
    w.pdfRedo = () => globalApi!.redo();
    w.pdfRotate = (delta = 90) => globalApi!.rotate(delta);
    w.pdfSave = () => globalApi!.save();
    w.toggleAddTextMode = () => globalApi!.toggleTextEditMode();
    w.toggleHighlightMode = () => globalApi!.toggleAnnotation();
    w.toggleCommentMode = () => globalApi!.toggleComment();
    w.pdfToggleCommentReview = () => globalApi!.toggleCommentPanel();
    w.pdfToggleReview = () => globalApi!.toggleReviewPanel();
    w.pdfToggleBold = () => globalApi!.toggleBold();
    w.pdfToggleItalic = () => globalApi!.toggleItalic();
    w.pdfToggleUnderline = () => globalApi!.toggleUnderline();
    w.pdfSetColor = (color: string) => globalApi!.setColor(color);
    w.pdfSetFontFamily = (fontFamily: string) => globalApi!.setFontFamily(fontFamily);
    w.pdfSetFontSize = (fontSize: number) => globalApi!.setFontSize(fontSize);
    w.pdfIncreaseFontSize = () => globalApi!.increaseFontSize();
    w.pdfDecreaseFontSize = () => globalApi!.decreaseFontSize();
    w.pdfSetCharSpacing = (charSpacing: number) => globalApi!.setCharSpacing(charSpacing);
    w.pdfSetLineHeight = (lineHeight: number) => globalApi!.setLineHeight(lineHeight);
    w.pdfSetParagraphMode = (mode: string) => globalApi!.setParagraphMode(mode);
    w.pdfSetAlignment = (alignment: 'left' | 'center' | 'right' | 'justify') => globalApi!.setAlignment(alignment);
    w.pdfSetListKind = (listKind: 'none' | 'bullet' | 'numbering') => globalApi!.setListKind(listKind);
    w.pdfSummarize = () => globalApi!.toggleAiPanel();
    w.pdfToggleFind = () => globalApi!.toggleFind();
    w.pdfFindNext = () => globalApi!.findNext();
    w.pdfFindPrev = () => globalApi!.findPrev();
    w.pdfCloseFind = () => globalApi!.closeFind();

    return globalApi;
}

export function getPdfViewerAPI(): PdfViewerAPI | null {
    return globalApi;
}

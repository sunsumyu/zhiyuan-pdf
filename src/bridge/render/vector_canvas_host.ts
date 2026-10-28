import { emitPdfDiagnostic } from '../shared/diagnostics';
import { logPdfLayoutTrace } from './layout_trace';
import { getMainCanvasTransformOwner } from './canvas_transform_owner';
import { getDetailOverlayOwner, resetDetailOverlayOwner } from './detail_overlay_owner';
import { getPresentationSurfaceOwner } from './presentation_surface_owner';

export const VECTOR_CONTAINER_ID = 'pdf-page-container';
export const VECTOR_CANVAS_ID = 'pdf-vector-main-canvas';
export const VECTOR_BACK_CANVAS_ID = 'pdf-vector-detail-canvas';
export const VECTOR_STAGE_CANVAS_ID = 'pdf-vector-main-stage-canvas';
export const VECTOR_DETAIL_STAGE_CANVAS_ID = 'pdf-vector-detail-stage-canvas';
const VECTOR_INTERACTION_LAYER_ID = 'pdf-interaction-layer';
const VECTOR_INTERACTION_ROOT_ID = 'pdf-interaction-root-vector';

export type VectorHostRefs = {
    container: HTMLElement;
    mainCanvas: HTMLCanvasElement;
    backCanvas: HTMLCanvasElement;
    mainStageCanvas: HTMLCanvasElement;
    detailStageCanvas: HTMLCanvasElement;
};

type PresentViewportCanvasOptions = {
    showDetailOverlay: boolean;
    retainDetailOverlay?: boolean;
};

type ViewportCanvasFrame = {
    displayZoom: number;
    baseRenderZoom: number;
    displayWidth: number;
    displayHeight: number;
    /** Canvas CSS box from WASM resolveCanvasCssBox (single source). */
    domBoxWidth: number;
    domBoxHeight: number;
    viewportLeft: number;
    viewportTop: number;
    viewportWidth: number;
    viewportHeight: number;
    dpr: number;
};

export function hideLegacyRasterHost(): void {
    // The raster surface (`pdf-render-target`) visibility is owned by
    // PresentationSurfaceOwner (ADR-0011) — no write here. Only the legacy
    // interaction root, which the owner does not manage, is hidden.
    const legacyRoot = document.getElementById('pdf-interaction-root') as HTMLElement | null;
    if (legacyRoot) legacyRoot.style.display = 'none';
}

function configureCanvas(canvas: HTMLCanvasElement, zIndex: number): void {
    canvas.style.position = 'absolute';
    canvas.style.display = 'block';
    canvas.style.background = 'white';
    canvas.style.transformOrigin = '0 0';
    canvas.style.pointerEvents = 'none';
    canvas.style.zIndex = String(zIndex);
    // Apply subtle sharpening filter to improve perceived quality during zoom
    // when the canvas is CSS-upscaled beyond its rendered resolution.
    canvas.style.filter = 'contrast(1.02) brightness(1.01)';
    if (!canvas.style.left) canvas.style.left = '0px';
    if (!canvas.style.top) canvas.style.top = '0px';
}

function configureStageCanvas(canvas: HTMLCanvasElement): void {
    canvas.style.cssText = [
        'position: absolute',
        'display: block',
        'left: -200000px',
        'top: -200000px',
        'visibility: hidden',
        'opacity: 0',
        'pointer-events: none',
        'z-index: -1',
    ].join(';');
}

function ensureCanvas(container: HTMLElement, id: string, zIndex: number): HTMLCanvasElement {
    let canvas = document.getElementById(id) as HTMLCanvasElement | null;
    if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.id = id;
        container.appendChild(canvas);
    }
    configureCanvas(canvas, zIndex);
    return canvas;
}

function ensureStageCanvas(container: HTMLElement, id: string): HTMLCanvasElement {
    let canvas = document.getElementById(id) as HTMLCanvasElement | null;
    if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.id = id;
        container.appendChild(canvas);
    }
    configureStageCanvas(canvas);
    return canvas;
}

function ensureCanvasBitmap(canvas: HTMLCanvasElement, width: number, height: number): void {
    const nextWidth = Math.max(1, Math.round(width));
    const nextHeight = Math.max(1, Math.round(height));
    if (canvas.width !== nextWidth) {
        canvas.width = nextWidth;
    }
    if (canvas.height !== nextHeight) {
        canvas.height = nextHeight;
    }
}

function applyCanvasCssBox(
    canvas: HTMLCanvasElement,
    left: number,
    top: number,
    width: number,
    height: number,
): void {
    canvas.style.left = `${left}px`;
    canvas.style.top = `${top}px`;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
}

function clearDetailCanvasBitmap(refs: VectorHostRefs): void {
    const ctx = refs.backCanvas.getContext('2d', { alpha: false });
    if (ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, refs.backCanvas.width, refs.backCanvas.height);
    }
}

/** Hide + clear the detail overlay. Visibility is the owner's job (ADR-0011);
 *  clearing the pixels is the host's; dropping the geometry tracking is
 *  DetailOverlayOwner's (ADR-0024) — a hidden patch must not be resurrected by
 *  a later stale per-tick sync. */
function hideDetailCanvas(refs: VectorHostRefs): void {
    getPresentationSurfaceOwner().hideDetail();
    resetDetailOverlayOwner(refs.backCanvas);
    clearDetailCanvasBitmap(refs);
}

function getPresentCanvas(refs: VectorHostRefs, useViewportTile: boolean): HTMLCanvasElement {
    return useViewportTile ? refs.backCanvas : refs.mainCanvas;
}

export function clearVectorCanvasHost(): void {
    logPdfLayoutTrace('canvas-host.clear.before');
    // Surface visibility has ONE owner (ADR-0011): the vector container is
    // hidden here only as part of a full document teardown, so the owner must
    // end in the `none` state. Do not write display/visibility directly.
    getPresentationSurfaceOwner().hideAll();

    // ADR-0024: document teardown — drop the detail overlay's geometry
    // tracking too (the back canvas element outlives the document, so a stale
    // tracked rect would otherwise survive into the next document).
    const backCanvas = document.getElementById(VECTOR_BACK_CANVAS_ID) as HTMLCanvasElement | null;
    if (backCanvas) resetDetailOverlayOwner(backCanvas);

    const img = document.getElementById('pdf-render-target') as HTMLElement | null;
    if (img) {
        img.removeAttribute('src');
    }

    const legacyRoot = document.getElementById('pdf-interaction-root') as HTMLElement | null;
    if (legacyRoot) legacyRoot.style.display = '';
    logPdfLayoutTrace('canvas-host.clear.after');
}

export function ensureVectorCanvasHost(): VectorHostRefs | null {
    const wrapper = document.getElementById('pdf-content-wrapper') as HTMLElement | null;
    if (!wrapper) return null;
    logPdfLayoutTrace('canvas-host.ensure.before');

    let container = document.getElementById(VECTOR_CONTAINER_ID) as HTMLElement | null;
    const containerCreated = !container;
    if (!container) {
        container = document.createElement('div');
        container.id = VECTOR_CONTAINER_ID;
        container.style.cssText = [
            'position: relative',
            'display: block',
            'background: white',
            'overflow: visible',
            'transform-origin: 0 0',
            'will-change: transform',
        ].join(';');
        wrapper.appendChild(container);
    }

    const mainCanvas = ensureCanvas(container, VECTOR_CANVAS_ID, 1);
    const backCanvas = ensureCanvas(container, VECTOR_BACK_CANVAS_ID, 2);
    const mainStageCanvas = ensureStageCanvas(container, VECTOR_STAGE_CANVAS_ID);
    const detailStageCanvas = ensureStageCanvas(container, VECTOR_DETAIL_STAGE_CANVAS_ID);
    if (containerCreated) {
        hideDetailCanvas({ container, mainCanvas, backCanvas, mainStageCanvas, detailStageCanvas });
    }

    let layer = document.getElementById(VECTOR_INTERACTION_LAYER_ID) as HTMLElement | null;
    if (!layer) {
        layer = document.createElement('div');
        layer.id = VECTOR_INTERACTION_LAYER_ID;
        layer.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:12000;';
        container.appendChild(layer);
    }

    let textLayer = document.getElementById('pdf-text-layer') as HTMLElement | null;
    if (!textLayer) {
        textLayer = document.createElement('div');
        textLayer.id = 'pdf-text-layer';
        textLayer.style.cssText = 'position:absolute;inset:0;pointer-events:auto;z-index:100;user-select:text;-webkit-user-select:text;';
        container.appendChild(textLayer);
    }

    let searchOverlay = document.getElementById('pdf-search-overlay') as HTMLElement | null;
    if (!searchOverlay) {
        searchOverlay = document.createElement('div');
        searchOverlay.id = 'pdf-search-overlay';
        searchOverlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:11000;';
        container.appendChild(searchOverlay);
    }

    let annotationOverlay = document.getElementById('pdf-annotation-overlay') as HTMLElement | null;
    if (!annotationOverlay) {
        annotationOverlay = document.createElement('div');
        annotationOverlay.id = 'pdf-annotation-overlay';
        annotationOverlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:11010;';
        container.appendChild(annotationOverlay);
    }

    let annotationTargetOverlay = document.getElementById('pdf-annotation-target-overlay') as HTMLElement | null;
    if (!annotationTargetOverlay) {
        annotationTargetOverlay = document.createElement('div');
        annotationTargetOverlay.id = 'pdf-annotation-target-overlay';
        annotationTargetOverlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:11020;';
        container.appendChild(annotationTargetOverlay);
    }

    let root = document.getElementById(VECTOR_INTERACTION_ROOT_ID) as HTMLElement | null;
    if (!root) {
        root = document.createElement('div');
        root.id = VECTOR_INTERACTION_ROOT_ID;
        root.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:12000;';
        layer.appendChild(root);
    }

    const refs = { container, mainCanvas, backCanvas, mainStageCanvas, detailStageCanvas };
    logPdfLayoutTrace('canvas-host.ensure.after', {
        containerCreated,
    });
    return refs;
}

export function getExistingVectorCanvasHost(): VectorHostRefs | null {
    const container = document.getElementById(VECTOR_CONTAINER_ID) as HTMLElement | null;
    const mainCanvas = document.getElementById(VECTOR_CANVAS_ID) as HTMLCanvasElement | null;
    const backCanvas = document.getElementById(VECTOR_BACK_CANVAS_ID) as HTMLCanvasElement | null;
    const mainStageCanvas = document.getElementById(VECTOR_STAGE_CANVAS_ID) as HTMLCanvasElement | null;
    const detailStageCanvas = document.getElementById(VECTOR_DETAIL_STAGE_CANVAS_ID) as HTMLCanvasElement | null;
    if (!container || !mainCanvas || !backCanvas || !mainStageCanvas || !detailStageCanvas) {
        return null;
    }
    return { container, mainCanvas, backCanvas, mainStageCanvas, detailStageCanvas };
}

export function hideVectorCanvasHostForPreview(): void {
    // Visibility is owned by PresentationSurfaceOwner (ADR-0011). This is only
    // ever called on the path that immediately presents the raster surface, so
    // it delegates to the owner — the raster is painted before the vector chain
    // is hidden (show-before-hide), never leaving the page area unpainted.
    getPresentationSurfaceOwner().showRaster();
}

export function getRenderBufferCanvas(refs: VectorHostRefs, useViewportTile: boolean): HTMLCanvasElement {
    return useViewportTile ? refs.detailStageCanvas : refs.mainStageCanvas;
}

export function applyViewportCanvasFrame(
    refs: VectorHostRefs,
    frame: ViewportCanvasFrame,
    useViewportTile: boolean,
    deferVisibleFrame = false,
): void {
    logPdfLayoutTrace('canvas-frame.apply.before', {
        frame,
        useViewportTile,
        deferVisibleFrame,
    });
    // The container keeps its layout-sync box (display-zoom sized, no CSS
    // transform); only the canvases are re-boxed here, to the base layer's
    // render-zoom units. The box comes from WASM resolveCanvasCssBox — the
    // single source for that geometry.
    //
    // While the visible present is deferred (double buffering), the onscreen
    // canvases must keep the committed frame's CSS box until
    // presentViewportCanvasFromSource re-boxes the visible canvas atomically
    // at present time.
    if (!deferVisibleFrame) {
        applyCanvasCssBox(refs.mainCanvas, 0, 0, frame.domBoxWidth, frame.domBoxHeight);
        // ADR-0034 (death gate 2): the detail surface's box is NOT written here
        // — DetailOverlayOwner (ADR-0024) is its single writer. This branch is
        // dead anyway (deferVisiblePresent ≡ true); the write is removed so the
        // double-writer cannot be resurrected by flipping that constant.
        // Atomic transform handoff (ADR-0010): the main canvas box is now
        // page × displayZoom (presentViewportCanvasFromSource re-boxes it to
        // the layer's display-space viewport in the same turn), so the owner
        // records that box space and re-applies the live visual — same
        // on-screen size before and after the swap, no other writer.
        getMainCanvasTransformOwner(refs.mainCanvas).presentFrame(frame.displayZoom);
    }

    const baseScale =
        frame.displayZoom > 0.0001
            ? Math.max(frame.baseRenderZoom, 0.1) / Math.max(frame.displayZoom, 0.1)
            : 1.0;
    ensureCanvasBitmap(refs.mainStageCanvas, frame.displayWidth * baseScale * frame.dpr, frame.displayHeight * baseScale * frame.dpr);

    if (useViewportTile) {
        ensureCanvasBitmap(refs.detailStageCanvas, frame.viewportWidth * frame.dpr, frame.viewportHeight * frame.dpr);
        logPdfLayoutTrace('canvas-frame.apply.after', {
            frame,
            useViewportTile,
            deferVisibleFrame,
            mainStageWidth: refs.mainStageCanvas.width,
            mainStageHeight: refs.mainStageCanvas.height,
            detailStageWidth: refs.detailStageCanvas.width,
            detailStageHeight: refs.detailStageCanvas.height,
        });
        return;
    }

    if (!deferVisibleFrame) {
        hideDetailCanvas(refs);
    }
    logPdfLayoutTrace('canvas-frame.apply.after', {
        frame,
        useViewportTile,
        deferVisibleFrame,
        mainStageWidth: refs.mainStageCanvas.width,
        mainStageHeight: refs.mainStageCanvas.height,
        detailStageWidth: refs.detailStageCanvas.width,
        detailStageHeight: refs.detailStageCanvas.height,
    });
}

export function presentViewportCanvas(
    refs: VectorHostRefs,
    options: PresentViewportCanvasOptions,
): void {
    logPdfLayoutTrace('canvas-present.visibility.before', {
        options,
    });
    hideLegacyRasterHost();
    // Surface visibility is owned by PresentationSurfaceOwner (ADR-0011):
    // showing the vector chain hides the raster surface atomically. The
    // container/main-canvas display/visibility writes now live in one place.
    const surface = getPresentationSurfaceOwner();
    surface.showVector();
    // Transform is owned by CanvasTransformOwner (ADR-0010) — the presenter
    // re-boxed this canvas in the same JS turn, and the commit path records
    // the new box space + re-applies the live visual. No write here.

    if (options.showDetailOverlay || options.retainDetailOverlay) {
        surface.showDetail();
        emitPdfDiagnostic('present', 'canvas.visibility', {
            mainVisible: true,
            detailVisible: true,
            showDetailOverlay: !!options.showDetailOverlay,
            retainDetailOverlay: !!options.retainDetailOverlay,
        });
        logPdfLayoutTrace('canvas-present.visibility.after', {
            options,
        });
        return;
    }

    surface.hideDetail();
    // ADR-0024: the detail patch is no longer shown — drop its geometry
    // tracking so a later stale per-tick sync can never re-apply an old box.
    resetDetailOverlayOwner(refs.backCanvas);
    emitPdfDiagnostic('present', 'canvas.visibility', {
        mainVisible: true,
        detailVisible: false,
        showDetailOverlay: false,
        retainDetailOverlay: false,
    });
    logPdfLayoutTrace('canvas-present.visibility.after', {
        options,
    });
}

export function presentViewportCanvasFromSource(
    refs: VectorHostRefs,
    sourceCanvas: HTMLCanvasElement,
    viewportWidth: number,
    viewportHeight: number,
    useViewportTile: boolean,
    viewportLeft = 0,
    viewportTop = 0,
): void {
    logPdfLayoutTrace('canvas-present.copy.before', {
        sourceWidth: sourceCanvas.width,
        sourceHeight: sourceCanvas.height,
        viewportWidth,
        viewportHeight,
        useViewportTile,
        viewportLeft,
        viewportTop,
    });
    const presentCanvas = getPresentCanvas(refs, useViewportTile);
    ensureCanvasBitmap(presentCanvas, sourceCanvas.width, sourceCanvas.height);
    // ADR-0034 (death gate 2, single writer): the detail surface's box belongs
    // to DetailOverlayOwner (ADR-0024), which the commit path invokes in this
    // same JS turn — it writes the full box (base width/height + visual
    // left/top/transform). Installing a raw base-space box here would be a
    // SECOND writer of backCanvas left/top. Only the main canvas box is set here.
    if (!useViewportTile) {
        applyCanvasCssBox(presentCanvas, viewportLeft, viewportTop, viewportWidth, viewportHeight);
    }

    const ctx = presentCanvas.getContext('2d', { alpha: false });
    if (ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        // Use high-quality smoothing for better visual quality during zoom
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(sourceCanvas, 0, 0);
    }
    logPdfLayoutTrace('canvas-present.copy.after', {
        presentCanvasId: presentCanvas.id,
        presentCanvasWidth: presentCanvas.width,
        presentCanvasHeight: presentCanvas.height,
        viewportWidth,
        viewportHeight,
        useViewportTile,
        viewportLeft,
        viewportTop,
    });
}


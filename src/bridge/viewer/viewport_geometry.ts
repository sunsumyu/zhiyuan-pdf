// ─────────────────────────────────────────────────────────────────────────────
// ViewportGeometry — the single owner of viewport geometry reads (ADR-0014).
//
// Why: `getBoundingClientRect` / `clientWidth` force a synchronous layout when
// styles are dirty. `frame_plan.buildRequest` runs ~6x per render and used to
// re-measure the scroll container every time — the CDP profile attributed ~48ms
// per gesture to that path alone (~100ms total for the gesture). The scroll
// container's size only changes on window resize or a sidebar toggle, so within
// a frame it must be measured once and shared.
//
// Owner contract:
//   - read()                   — cached; measures only when invalidated. The
//                                layout-stable size read on hot paths.
//   - readViewportRect()       — the scroll container's client rect (position
//                                + border-box size). FRESH: never cached.
//   - readPageViewportOffset() — the container-relative visible window in
//                                display space (what the tile scheduler feeds
//                                Rust). FRESH: never cached.
//   - invalidate()             — mark the size cache dirty; the next read()
//                                re-measures.
//
// Frame boundary: a window resize listener invalidates immediately, so a size
// change is absorbed within the same frame it happens.
//
// Why the offset reads are FRESH, not cached (ADR-0014 amendment 2026-10-07):
// the offset depends on scroll position — the page container slides inside the
// fixed scroll container as the user scrolls, so its client rect moves. Rust
// writes scroll directly across the language boundary (ADR-0020), so TS has no
// invalidation signal for it; a frame-cached offset would freeze the tile
// layer's moved-detection and miss a scroll that happened this frame. Only the
// layout-stable size (resize / sidebar-driven) is cacheable.
// ─────────────────────────────────────────────────────────────────────────────

export type ViewportGeometry = {
    width: number;
    height: number;
    dpr: number;
};

/** A scroll-container client rect (viewport-relative position + border-box size). */
export type ViewportRect = {
    left: number;
    top: number;
    width: number;
    height: number;
};

/**
 * The page container's visible window relative to the page container itself,
 * in display space — the geometry the tile scheduler hands to Rust. `x`/`y`
 * are the scroll container's top-left in page-container coordinates; `w`/`h`
 * the visible window size; `pageWidth`/`pageHeight` the container's rendered
 * size (0 when there is no container, so callers can early-return).
 */
export type ViewportOffset = {
    x: number;
    y: number;
    w: number;
    h: number;
    pageWidth: number;
    pageHeight: number;
};

export type ViewportGeometryOwner = {
    /** Current viewport size + dpr (cached within a frame). */
    read(): ViewportGeometry;
    /** The scroll container's client rect (fresh — never cached). */
    readViewportRect(): ViewportRect;
    /** The page container's visible window (fresh — never cached). */
    readPageViewportOffset(): ViewportOffset;
    /** Mark the size cache dirty; the next read() re-measures. */
    invalidate(): void;
};

type Deps = {
    getScrollContainer: () => HTMLElement | null;
    getPageContainer: () => HTMLElement | null;
};

export function createViewportGeometry(deps: Deps): ViewportGeometryOwner {
    let cached: ViewportGeometry | null = null;

    function measure(): ViewportGeometry {
        const el = deps.getScrollContainer();
        const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
        if (!el) {
            cached = { width: 0, height: 0, dpr };
            return cached;
        }
        // clientWidth/Height are the CSS layout size. They are themselves a
        // forced layout read, but the cache means we pay it at most once per
        // frame. The rect is only a 0-fallback (e.g. display:none).
        let width = el.clientWidth;
        let height = el.clientHeight;
        if (!width || !height) {
            const rect = el.getBoundingClientRect();
            width = width || rect.width;
            height = height || rect.height;
        }
        cached = { width, height, dpr };
        return cached;
    }

    function readViewportRect(): ViewportRect {
        const el = deps.getScrollContainer();
        if (!el) return { left: 0, top: 0, width: 0, height: 0 };
        const rect = el.getBoundingClientRect();
        return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    }

    function readPageViewportOffset(): ViewportOffset {
        const scroller = deps.getScrollContainer();
        const container = deps.getPageContainer();
        if (!scroller || !container) {
            return { x: 0, y: 0, w: 0, h: 0, pageWidth: 0, pageHeight: 0 };
        }
        const sRect = scroller.getBoundingClientRect();
        const cRect = container.getBoundingClientRect();
        return {
            x: sRect.left - cRect.left,
            y: sRect.top - cRect.top,
            w: Math.max(1, sRect.width),
            h: Math.max(1, sRect.height),
            pageWidth: cRect.width,
            pageHeight: cRect.height,
        };
    }

    return {
        read(): ViewportGeometry {
            return cached ?? measure();
        },
        readViewportRect,
        readPageViewportOffset,
        invalidate(): void {
            cached = null;
        },
    };
}

// ─── DOM-resolved singleton ────────────────────────────────────────────────
// One owner per scroll-container element; a rebuilt host gets a fresh owner.

import { getScrollContainer as getScrollContainerEl, getVectorContainer as getPageContainerEl } from './pdf_viewer_dom';

let singleton: { el: HTMLElement; owner: ViewportGeometryOwner } | null = null;

/**
 * Get the shared viewport-geometry owner. Falls back to a detached instance
 * (zero geometry) only when the shell is not mounted yet, so callers never
 * need a null check.
 */
export function getViewportGeometry(): ViewportGeometryOwner {
    const el = getScrollContainerEl();
    if (singleton && el && singleton.el === el) {
        return singleton.owner;
    }
    if (el) {
        singleton = {
            el,
            owner: createViewportGeometry({
                getScrollContainer: () => el,
                getPageContainer: getPageContainerEl,
            }),
        };
        return singleton.owner;
    }
    return createViewportGeometry({ getScrollContainer: () => null, getPageContainer: getPageContainerEl });
}

/** Drop the singleton (test/reset hook). */
export function resetViewportGeometry(): void {
    singleton = null;
}

/**
 * Invalidate the shared owner's cache (layout-affecting UI events outside the
 * render pipeline, e.g. a sidebar toggle). No-op before the shell mounts.
 */
export function invalidateViewportGeometry(): void {
    singleton?.owner.invalidate();
}

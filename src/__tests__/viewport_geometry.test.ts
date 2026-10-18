import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createViewportGeometry } from '../bridge/viewer/viewport_geometry';

/**
 * RED contract for ADR-0014 — the single owner of viewport geometry.
 *
 * CPU profile (2026-10-01): `getBoundingClientRect` cost ~100ms per gesture,
 * ~48ms of it from `frame_plan.buildRequest`, which runs ~6x per render and
 * re-measured the scroll container every time. The value only changes on
 * window resize / sidebar toggle, so within a frame it must be measured once.
 *
 * ADR-0014 amendment (2026-10-07): the owner was scoped to the scroll
 * container's *size* only, so the tile layer and the zoom controller kept
 * reading raw `getBoundingClientRect()` on the hot path (refactoring review
 * §一.5). The owner now also owns the *offset* reads — the scroll container's
 * client rect and its container-relative visible window — so no hot-path code
 * touches `getBoundingClientRect` outside this module.
 */

const noContainer = () => null;

function makeScroller(opts: { w?: number; h?: number; rectW?: number; rectH?: number } = {}) {
    let rectReads = 0;
    const el = {
        clientWidth: opts.w ?? 1200,
        clientHeight: opts.h ?? 800,
        getBoundingClientRect() {
            rectReads += 1;
            return { left: 0, top: 0, width: opts.rectW ?? 1200, height: opts.rectH ?? 800 } as DOMRect;
        },
    } as unknown as HTMLElement;
    return { el, reads: () => rectReads };
}

function makeRectEl(rect: { left: number; top: number; width: number; height: number }) {
    let reads = 0;
    const el = {
        clientWidth: rect.width,
        clientHeight: rect.height,
        getBoundingClientRect() {
            reads += 1;
            return { ...rect } as DOMRect;
        },
    } as unknown as HTMLElement;
    return { el, reads: () => reads, set: (r: Partial<typeof rect>) => Object.assign(rect, r) };
}

describe('viewport geometry owner (ADR-0014)', () => {
    it('measures once and serves the same frame from cache', () => {
        const { el, reads } = makeScroller({ w: 1200, h: 800 });
        const geo = createViewportGeometry({ getScrollContainer: () => el, getPageContainer: noContainer });

        const a = geo.read();
        const b = geo.read();
        const c = geo.read();

        expect(a.width).toBe(1200);
        expect(a.height).toBe(800);
        expect(b).toEqual(a);
        expect(c).toEqual(a);
        // Three reads in one frame must not re-measure.
        expect(reads()).toBeLessThanOrEqual(1);
    });

    it('re-measures after invalidate()', () => {
        const state = { w: 1200, h: 800 };
        const el = {
            get clientWidth() { return state.w; },
            get clientHeight() { return state.h; },
            getBoundingClientRect() {
                return { left: 0, top: 0, width: state.w, height: state.h } as DOMRect;
            },
        } as unknown as HTMLElement;
        const geo = createViewportGeometry({ getScrollContainer: () => el, getPageContainer: noContainer });

        expect(geo.read().width).toBe(1200);
        state.w = 900;
        // Stale until invalidated (frame boundary).
        expect(geo.read().width).toBe(1200);
        geo.invalidate();
        expect(geo.read().width).toBe(900);
    });

    it('falls back to the bounding rect when clientWidth is 0', () => {
        const { el } = makeScroller({ w: 0, h: 0, rectW: 640, rectH: 480 });
        const geo = createViewportGeometry({ getScrollContainer: () => el, getPageContainer: noContainer });
        const g = geo.read();
        expect(g.width).toBe(640);
        expect(g.height).toBe(480);
    });

    it('reports dpr and degrades safely without a scroller', () => {
        const geo = createViewportGeometry({ getScrollContainer: () => null, getPageContainer: noContainer });
        const g = geo.read();
        expect(g.dpr).toBeGreaterThan(0);
        expect(g.width).toBe(0);
        expect(g.height).toBe(0);
    });

    it('hot paths read geometry through the owner, not getBoundingClientRect', () => {
        // frame_plan.buildRequest runs ~6x per render; a direct rect read there
        // forced a reflow each time (~48ms/gesture in the CDP profile).
        const framePlan = readFileSync(
            resolve(__dirname, '../bridge/render/frame_plan.ts'),
            'utf8',
        );
        const buildRequest = framePlan.slice(
            framePlan.indexOf('function buildRequest'),
            // ADR-0046: `buildRenderRequest` alias wrapper retired; `peek` follows.
            framePlan.indexOf('function peek'),
        );
        expect(buildRequest).toMatch(/getViewportGeometry\(\)\.read\(\)/);
        expect(buildRequest).not.toMatch(/getBoundingClientRect\(\)/);
        expect(buildRequest).not.toMatch(/\.clientWidth/);
        expect(buildRequest).not.toMatch(/\.clientHeight/);
    });

    // ── ADR-0014 amendment (2026-10-07): offset reads ──────────────────────

    it('readViewportRect returns the scroll container client rect', () => {
        const { el } = makeRectEl({ left: 100, top: 50, width: 960, height: 696 });
        const geo = createViewportGeometry({ getScrollContainer: () => el, getPageContainer: noContainer });
        expect(geo.readViewportRect()).toEqual({ left: 100, top: 50, width: 960, height: 696 });
    });

    it('readPageViewportOffset composes the container-relative visible window', () => {
        const { el: scroller } = makeRectEl({ left: 100, top: 50, width: 960, height: 696 });
        const { el: container } = makeRectEl({ left: 40, top: 20, width: 1190, height: 1684 });
        const geo = createViewportGeometry({ getScrollContainer: () => scroller, getPageContainer: () => container });
        const off = geo.readPageViewportOffset();
        expect(off.x).toBe(60); // 100 − 40
        expect(off.y).toBe(30); // 50 − 20
        expect(off.w).toBe(960);
        expect(off.h).toBe(696);
        expect(off.pageWidth).toBe(1190);
        expect(off.pageHeight).toBe(1684);
    });

    it('readPageViewportOffset is FRESH — a scroll move is visible without invalidate()', () => {
        // The offset depends on scroll position: the page container slides
        // left inside the fixed scroller as the user scrolls. Rust writes
        // scroll cross-language (ADR-0020), so a frame-cached offset would
        // freeze the tile layer's moved-detection and miss a scroll that
        // happened this frame — the offset must read the container fresh.
        const { el: scroller } = makeRectEl({ left: 100, top: 50, width: 960, height: 696 });
        const { el: container, set } = makeRectEl({ left: 40, top: 20, width: 1190, height: 1684 });
        const geo = createViewportGeometry({ getScrollContainer: () => scroller, getPageContainer: () => container });
        expect(geo.readPageViewportOffset().x).toBe(60);
        set({ left: 20 }); // scrolled right by 20px → container slides left
        expect(geo.readPageViewportOffset().x).toBe(80); // no invalidate() needed
    });

    it('readPageViewportOffset degrades to zero page size without a container', () => {
        const { el: scroller } = makeRectEl({ left: 100, top: 50, width: 960, height: 696 });
        const geo = createViewportGeometry({ getScrollContainer: () => scroller, getPageContainer: noContainer });
        const off = geo.readPageViewportOffset();
        expect(off.pageWidth).toBe(0);
        expect(off.pageHeight).toBe(0);
    });

    it('tile layer and zoom controller read viewport geometry through the owner', () => {
        // refactoring review §一.5: 4 hot-path getBoundingClientRect calls
        // bypassed the owner (tile_layer 302/708, zoom_controller 110).
        const tileLayer = readFileSync(resolve(__dirname, '../bridge/render/tile_layer.ts'), 'utf8');
        const zoomController = readFileSync(resolve(__dirname, '../bridge/zoom/zoom_controller.ts'), 'utf8');
        expect(tileLayer).not.toMatch(/getBoundingClientRect\(/);
        expect(zoomController).not.toMatch(/getBoundingClientRect\(/);
        expect(tileLayer).toMatch(/getViewportGeometry\(\)\.readPageViewportOffset\(\)/);
        expect(zoomController).toMatch(/getViewportGeometry\(\)\.readViewportRect\(\)/);
    });
});

/**
 * Contract — the detail overlay (backCanvas) has ONE writer of its box
 * (refactor §一.6 / AGENTS.md 死门禁 2 单写者铁律).
 *
 * The review (2026-10-06 §一.6) flags `vector_canvas_host.ts:118-119`:
 * backCanvas left/top is written by the presenter (raw base-space box) AND by
 * DetailOverlayOwner (visual-space mapping, ADR-0024) — two writers of the same
 * property, the death gate the owner was introduced to close.
 *
 * ADR-0024 §2 originally split it "raw box → presenter, visual mapping →
 * owner"; both write left/top, so the split IS the double writer. The owner
 * already writes the whole box in the same JS turn (base width/height +
 * visual left/top/transform from the recorded rect), so the presenter's
 * detail-surface box write is redundant and must go: DetailOverlayOwner is the
 * sole writer of the detail surface's box.
 *
 * Invariant: no code path other than detail_overlay_owner.ts writes backCanvas
 * left/top; the presenter's box write in presentViewportCanvasFromSource only
 * ever targets the MAIN canvas (the `!useViewportTile` branch).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const CANVAS_HOST = resolve(__dirname, '../bridge/render/vector_canvas_host.ts');
const OWNER = resolve(__dirname, '../bridge/render/detail_overlay_owner.ts');

describe('detail overlay single writer (refactor §一.6 / 死门禁 2)', () => {
    const host = readFileSync(CANVAS_HOST, 'utf8');
    const owner = readFileSync(OWNER, 'utf8');

    it('the presenter never writes the back canvas CSS box directly', () => {
        // No applyCanvasCssBox(refs.backCanvas, ...) anywhere.
        expect(/applyCanvasCssBox\(\s*refs\.backCanvas/.test(host)).toBe(false);
        // No direct backCanvas.style.left / .top write.
        expect(/backCanvas\.style\.(left|top)\b/.test(host)).toBe(false);
    });

    it('presentViewportCanvasFromSource writes the box only for the main canvas', () => {
        const fn = host.match(/export function presentViewportCanvasFromSource\([\s\S]*?\n\}/);
        expect(fn).not.toBeNull();
        const body = fn![0];
        // Exactly one box write, and it is gated on the main-canvas branch.
        expect((body.match(/applyCanvasCssBox\(/g) ?? []).length).toBe(1);
        expect(/if\s*\(\s*!useViewportTile\s*\)\s*\{[\s\S]*?applyCanvasCssBox\(/.test(body)).toBe(true);
    });

    it('applyViewportCanvasFrame never writes the back canvas box', () => {
        const fn = host.match(/export function applyViewportCanvasFrame\([\s\S]*?\n\}/);
        expect(fn).not.toBeNull();
        expect(/applyCanvasCssBox\(\s*refs\.backCanvas/.test(fn![0])).toBe(false);
    });

    it('DetailOverlayOwner remains the writer of left/top/transform', () => {
        // The owner is the sole place that installs left/top writers on the
        // detail surface.
        expect(owner).toMatch(/createMemoizedStyle\(canvas,\s*'left'\)/);
        expect(owner).toMatch(/createMemoizedStyle\(canvas,\s*'top'\)/);
        expect(owner).toMatch(/createMemoizedStyle\(canvas,\s*'transform'\)/);
    });
});

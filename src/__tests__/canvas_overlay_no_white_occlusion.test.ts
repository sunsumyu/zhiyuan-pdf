/**
 * AGENTS.md §〇.1 / architecture-principles.md §1 contract:
 * The overlay painter must never draw a white-box occlusion mask (`#ffffff` /
 * `fill_rect`) to hide unsuppressed background objects; source text and row
 * decorations are suppressed exclusively by `effective_page_plan`.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const canvasOverlayPath = resolve(
    __dirname,
    '../../crates/pdf-viewer-ui/src/render/canvas_overlay.rs',
);

describe('canvas_overlay single-chain contract (no white-box occlusion)', () => {
    const src = readFileSync(canvasOverlayPath, 'utf8');

    it('does not paint a #ffffff occlusion rectangle in canvas_overlay.rs', () => {
        expect(src).not.toMatch(/#ffffff/i);
        expect(src).not.toMatch(/fill_rect\s*\(/);
    });

    it('draw_persisted_paragraph_overlay_page marks fillsPageCanvas as false', () => {
        const start = src.indexOf('pub(crate) fn draw_persisted_paragraph_overlay_page');
        expect(start).toBeGreaterThanOrEqual(0);
        const body = src.slice(start);
        expect(body).toContain('dbg_field("fillsPageCanvas", false)');
    });
});

/**
 * Phase 2 rendering accuracy & overlay WYSIWYG contracts:
 * 1. `canvas_overlay.rs` forwards `run.style.is_underline` instead of hardcoding `false`.
 * 2. `canvas/vector.rs` applies `set_line_dash` / `set_line_dash_offset` for dashed paths.
 * 3. `canvas/vector.rs` applies affine `transform(...)` for rotated/flipped PDF images.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const canvasOverlayPath = resolve(
    __dirname,
    '../../crates/pdf-viewer-ui/src/render/canvas_overlay.rs',
);
const canvasVectorPath = resolve(
    __dirname,
    '../../crates/pdf-viewer-ui/src/render/canvas/vector.rs',
);
const vectorModelPath = resolve(
    __dirname,
    '../../crates/pdf-viewer-core/src/models/vector.rs',
);

describe('Phase 2 PDF rendering accuracy contracts', () => {
    it('forwards run.style.is_underline in canvas_overlay.rs', () => {
        const src = readFileSync(canvasOverlayPath, 'utf8');
        expect(src).toContain('is_underline: run.style.is_underline');
        expect(src).not.toMatch(/is_underline:\s*false\b/);
    });

    it('applies dash array and dash offset in draw_path_object', () => {
        const src = readFileSync(canvasVectorPath, 'utf8');
        expect(src).toContain('set_line_dash');
        expect(src).toContain('set_line_dash_offset');
        expect(src).toContain('path.dash_array');
        expect(src).toContain('path.dash_phase');
    });

    it('applies affine transform for non-axis-aligned images in draw_image_object', () => {
        const src = readFileSync(canvasVectorPath, 'utf8');
        expect(src).toContain('self.ctx.transform(');
        expect(src).toContain('image.a');
        expect(src).toContain('image.b');
        expect(src).toContain('image.c');
        expect(src).toContain('image.d');
    });

    it('carries dash and image matrix fields on VectorPathObject and VectorImageObject', () => {
        const src = readFileSync(vectorModelPath, 'utf8');
        expect(src).toContain('pub dash_array: Vec<f32>');
        expect(src).toContain('pub dash_phase: f32');
        expect(src).toContain('pub a: f32');
        expect(src).toContain('pub b: f32');
        expect(src).toContain('pub c: f32');
        expect(src).toContain('pub d: f32');
        expect(src).toContain('pub e: f32');
        expect(src).toContain('pub f: f32');
    });
});

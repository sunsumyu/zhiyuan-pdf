/**
 * Phase 4 PDF clipping path (`W` / `W*`) contracts:
 * 1. `VectorPathObject` and `VectorImageObject` carry `clip_paths`.
 * 2. `canvas/vector.rs` shares `trace_path_segments` and calls `apply_clip_paths`
 *    with `clip()` and `clip_with_canvas_winding_rule(Evenodd)`.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const vectorModelPath = resolve(
    __dirname,
    '../../crates/pdf-viewer-core/src/models/vector.rs',
);
const canvasVectorPath = resolve(
    __dirname,
    '../../crates/pdf-viewer-ui/src/render/canvas/vector.rs',
);

describe('Phase 4 PDF clipping path contracts', () => {
    it('defines VectorClipPath and attaches clip_paths to path and image objects', () => {
        const src = readFileSync(vectorModelPath, 'utf8');
        expect(src).toContain('pub struct VectorClipPath');
        expect(src).toContain('pub clip_paths: Vec<VectorClipPath>');
        const matches = src.match(/pub clip_paths: Vec<VectorClipPath>/g) ?? [];
        expect(matches.length).toBeGreaterThanOrEqual(2);
    });

    it('applies clip paths with nonzero and evenodd winding rules in canvas/vector.rs', () => {
        const src = readFileSync(canvasVectorPath, 'utf8');
        expect(src).toContain('fn apply_clip_paths');
        expect(src).toContain('self.ctx.clip()');
        expect(src).toContain('clip_with_canvas_winding_rule');
        expect(src).toContain('self.apply_clip_paths(&path.clip_paths)');
        expect(src).toContain('self.apply_clip_paths(&image.clip_paths)');
    });
});

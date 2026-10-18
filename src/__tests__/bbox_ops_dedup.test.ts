/**
 * Contract — bbox helpers must not be re-implemented privately when the
 * canonical `geometry::bbox_ops` already provides the exact same body.
 *
 * Audit `docs/architecture-review-2026-10-18.md` §C2 (Fowler: Duplicated Code).
 * Only the **verbatim-identical** copies are retired here; the two
 * finiteness-aware `Option<f32>` variants in `source_geometry.rs` are kept
 * because they are *not* equivalent (see ADR-0047 §行为等价性).
 *
 *   - `edit/document_plan/geometry.rs`  `fn bbox_width(&BoundingBox)->f32`
 *     `fn bbox_height(&BoundingBox)->f32`   ← byte-identical to bbox_ops
 *   - `geometry/source_geometry.rs`     `fn union_bbox(BoundingBox,BoundingBox)`
 *                                         ← same body as bbox_ops (by value)
 *
 * Written TDD-red before removal (private copies present → red).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const CORE_SRC = resolve(__dirname, '../../crates/pdf-viewer-core/src');
const read = (rel: string) => readFileSync(resolve(CORE_SRC, rel), 'utf8');

describe('bbox helpers are not privately duplicated (review §C2)', () => {
    it('canonical bbox_ops still owns all four helpers', () => {
        const ops = read('geometry/bbox_ops.rs');
        for (const fn of ['bbox_width', 'bbox_height', 'bbox_intersects', 'union_bbox']) {
            expect(ops).toMatch(new RegExp(`pub fn ${fn}\\b`));
        }
    });

    it('document_plan/geometry.rs does not redefine bbox_width / bbox_height', () => {
        const src = read('edit/document_plan/geometry.rs');
        expect(src).not.toMatch(/^\s*fn bbox_width\s*\(/m);
        expect(src).not.toMatch(/^\s*fn bbox_height\s*\(/m);
        // and it must take them from the canonical seam
        expect(src).toMatch(/use crate::geometry::bbox_ops::\{[^}]*bbox_width[^}]*\}/);
        expect(src).toMatch(/use crate::geometry::bbox_ops::\{[^}]*bbox_height[^}]*\}/);
    });

    it('source_geometry.rs does not redefine union_bbox', () => {
        const src = read('geometry/source_geometry.rs');
        expect(src).not.toMatch(/^\s*fn union_bbox\s*\(/m);
        expect(src).toMatch(/use crate::geometry::bbox_ops::union_bbox/);
    });

    it('the finiteness-aware Option variants are preserved (not silently merged)', () => {
        // These are semantically distinct from the clamping bbox_ops versions;
        // keeping them is a deliberate decision recorded in ADR-0047.
        const src = read('geometry/source_geometry.rs');
        expect(src).toMatch(/fn bbox_width\(bbox: BoundingBox\) -> Option<f32>/);
        expect(src).toMatch(/fn bbox_height\(bbox: BoundingBox\) -> Option<f32>/);
    });
});

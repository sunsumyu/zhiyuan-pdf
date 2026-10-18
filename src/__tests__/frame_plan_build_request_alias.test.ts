/**
 * Contract — `frame_plan` must not carry a verbatim duplicate alias wrapper.
 *
 * Audit `docs/architecture-review-2026-10-18.md` §A4:
 *
 *   function buildRequest(displayZoom, renderReason = 'default') { …real body… }
 *   function buildRenderRequest(displayZoom, renderReason = 'default') {
 *       return buildRequest(displayZoom, renderReason);   // ← 逐字同体别名
 *   }
 *
 * `buildRenderRequest` is a public `FramePlanAdapter` member consumed by
 * `render_flow.ts` / `pdf_runtime.ts` (×2) / `document_edit_api.ts` and typed in
 * `editor/index.ts`. Deletion test: drop the wrapper and expose `buildRequest`
 * under the `buildRenderRequest` key — the interface is identical, the duplicate
 * body vanishes, and complexity does not reappear at any caller.
 *
 * Written TDD-red before the change (alias wrapper present → red).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const framePlan = readFileSync(
    resolve(__dirname, '../bridge/render/frame_plan.ts'),
    'utf8',
);

describe('frame_plan has no duplicated buildRenderRequest alias (audit §A4)', () => {
    it('the real request builder is defined exactly once', () => {
        const defs = framePlan.match(/function\s+buildRequest\s*\(/g) ?? [];
        expect(defs.length).toBe(1);
    });

    it('no `function buildRenderRequest` wrapper remains', () => {
        expect(framePlan).not.toMatch(/function\s+buildRenderRequest\s*\(/);
    });

    it('the adapter still exposes buildRenderRequest, aliased to buildRequest', () => {
        // Public interface preserved for the 4 external consumers.
        expect(framePlan).toMatch(/buildRenderRequest\s*:\s*buildRequest\b/);
    });

    it('no forwarding body `return buildRequest(...)` survives', () => {
        expect(framePlan).not.toMatch(/return\s+buildRequest\s*\(\s*displayZoom\s*,\s*renderReason\s*\)/);
    });
});

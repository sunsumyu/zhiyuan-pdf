/**
 * Contract — `renderViewportProgressiveIfNeeded` must take a single parameter
 * object, not a long positional list (refactor §二 过长函数/过大模块:
 * "renderViewportProgressiveIfNeeded 18 参（15 个可选位置参数）……处置：第二批
 * Extract Function + **Introduce Parameter Object**").
 *
 * The function had 17 positional parameters (14 optional), with the single call
 * site passing 17 bare arguments. A long optional-positional list is fragile
 * (adding/removing an argument silently shifts every later one) and unreadable
 * (`…, layerViewportLeft, layerViewportTop, layerViewportWidth,
 * layerViewportHeight, documentRevision, isOverlayRender, isGestureDirectRender`
 * — which is which?). The file already uses the object-params idiom
 * (`TileRegionRenderParams`); this brings the progressive-render entry in line.
 *
 * The refactor is pure shape: the parameter object carries the SAME values, the
 * body is unchanged (locals destructured with the same names), and the abort /
 * worker-postMessage / progressive-policy / blit contract is untouched. These
 * assertions are source-scan (the pipeline needs a live wasm + Worker).
 *
 * Written TDD-red before the refactor (positional signature → red).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const VECTOR_HOST = resolve(__dirname, '../bridge/render/vector_host.ts');
const src = readFileSync(VECTOR_HOST, 'utf8');

/** The parameter list text of `renderViewportProgressiveIfNeeded`. */
function paramList(): string {
    const sigIdx = src.indexOf('async function renderViewportProgressiveIfNeeded(');
    if (sigIdx < 0) throw new Error('function not found');
    const open = src.indexOf('(', sigIdx);
    let depth = 0;
    let i = open;
    for (; i < src.length; i++) {
        if (src[i] === '(') depth++;
        else if (src[i] === ')') {
            depth--;
            if (depth === 0) break;
        }
    }
    return src.slice(open + 1, i);
}

describe('renderViewportProgressiveIfNeeded Introduce Parameter Object (refactor §二)', () => {
    it('takes a single params object, not a positional list', () => {
        const params = paramList();
        const topLevel = params
            .split(',')
            .map((p) => p.trim())
            .filter((p) => p.length > 0);
        // After the refactor the whole list is one entry: `params: …`.
        expect(topLevel.length).toBe(1);
        expect(/^params\s*:/.test(topLevel[0])).toBe(true);
    });

    it('declares a ViewportProgressiveRenderParams type', () => {
        expect(/type\s+ViewportProgressiveRenderParams\s*=/.test(src)).toBe(true);
    });

    it('the single call site passes an object literal', () => {
        expect(/renderViewportProgressiveIfNeeded\(\{/.test(src)).toBe(true);
        // and never the old positional form
        expect(/renderViewportProgressiveIfNeeded\(\s*\n\s*refs,/.test(src)).toBe(false);
    });

    it('preserves the abort / worker / policy / blit contract', () => {
        const start = src.indexOf('async function renderViewportProgressiveIfNeeded(');
        const next = src.indexOf('\n}\n', src.indexOf('return null;', start));
        const fnBody = src.slice(start, next < 0 ? src.length : next);
        expect(fnBody.includes('aborted: true')).toBe(true);
        expect(fnBody.includes('worker.postMessage')).toBe(true);
        expect(fnBody.includes('resolveProgressiveRenderPolicy')).toBe(true);
        expect(fnBody.includes('ctx.drawImage(bitmap')).toBe(true);
        expect(fnBody.includes('isProgressivePipelineStale')).toBe(true);
    });
});

/**
 * Contract — `renderVectorPageWithPlan` must not carry the layer-render
 * pipeline as an embedded closure (refactor §六 第二批 "拆
 * renderVectorPageWithPlan").
 *
 * The refactoring review (2026-10-06 §二 过长函数/过大模块) flags:
 * "renderVectorPageWithPlan 508 行（vector_host.ts:338-845，含 233 行内嵌闭包）".
 * The 233-line `const renderLayer = async (…) => {…}` closure (the layer
 * dispatch: stale-abort → cache read → progressive render → cache store →
 * deferred present) lives inside the function and captures ~15 outer
 * bindings. It is pure dispatch/abort orchestration with NO geometry
 * ownership (the canvas box belongs to the presenter / DetailOverlayOwner per
 * ADR-0010/0024/0034), so it can be hoisted to a module-level function taking
 * an explicit context object.
 *
 * This is the highest-risk zoom render path (AGENTS.md 最高风险区): the
 * extraction must preserve the abort contract (`{aborted:true}`), the frame
 * cache read/store, the progressive-render delegation, and the deferred
 * present queue EXACTLY. These assertions are source-scan (the pipeline needs
 * a live wasm + DOM; the structural invariant is what this refactor changes).
 *
 * Written TDD-red before the extraction (the closure is present → red).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const VECTOR_HOST = resolve(__dirname, '../bridge/render/vector_host.ts');
const src = readFileSync(VECTOR_HOST, 'utf8');

/**
 * Extract a top-level function's body by locating its declaration and matching
 * the braces of the body. The signature's parameter list is matched first so a
 * brace inside the return type cannot be mistaken for the body opener.
 */
function extractFunctionBody(signature: string): string {
    const sigIdx = src.indexOf(signature);
    if (sigIdx < 0) throw new Error(`signature not found: ${signature}`);
    // Match the parameter list parens.
    const parenIdx = src.indexOf('(', sigIdx);
    let depth = 0;
    let i = parenIdx;
    for (; i < src.length; i++) {
        if (src[i] === '(') depth++;
        else if (src[i] === ')') {
            depth--;
            if (depth === 0) {
                i++;
                break;
            }
        }
    }
    const braceStart = src.indexOf('{', i);
    let bd = 0;
    let j = braceStart;
    for (; j < src.length; j++) {
        if (src[j] === '{') bd++;
        else if (src[j] === '}') {
            bd--;
            if (bd === 0) {
                j++;
                break;
            }
        }
    }
    return src.slice(braceStart, j);
}

describe('renderVectorPageWithPlan layer extraction (refactor §六 第二批)', () => {
    const mainBody = extractFunctionBody('export async function renderVectorPageWithPlan(');

    it('no longer embeds the renderLayer closure', () => {
        expect(/const\s+renderLayer\s*=\s*async/.test(mainBody)).toBe(false);
    });

    it('hoists the layer pipeline to a module-level renderVectorLayer function', () => {
        // A hoisted declaration (not an arrow assigned inside the caller).
        expect(/^async function renderVectorLayer\(/m.test(src)).toBe(true);
    });

    it('calls the extracted function for both base and detail layers', () => {
        const calls = mainBody.match(/renderVectorLayer\(/g) ?? [];
        expect(calls.length).toBeGreaterThanOrEqual(2);
    });

    it('renderVectorPageWithPlan is bounded after extraction', () => {
        // Before: ~500 lines (351-850). The closure is 233 lines; after hoisting
        // and building the context object the caller is well under 340.
        const lineCount = mainBody.split('\n').length;
        expect(lineCount).toBeLessThanOrEqual(340);
    });

    it('the extracted function preserves abort, cache, progressive and present contract', () => {
        const start = src.indexOf('async function renderVectorLayer(');
        const next = src.indexOf('\nasync function ', start + 1);
        const fnBody = src.slice(start, next < 0 ? src.length : next);
        // Abort contract.
        expect(fnBody.includes('aborted: true')).toBe(true);
        expect(fnBody.includes('abortStaleFrameIfNeeded')).toBe(true);
        expect(fnBody.includes('isPipelineStale')).toBe(true);
        // Frame cache read/store.
        expect(fnBody.includes('readViewportFrameCache')).toBe(true);
        expect(fnBody.includes('storeFrameCacheEntry')).toBe(true);
        // Progressive render delegation.
        expect(fnBody.includes('renderViewportProgressiveIfNeeded')).toBe(true);
        // Deferred present queue (the only outer mutation: array push).
        expect(fnBody.includes('pendingPresents.push')).toBe(true);
    });
});

/**
 * Contract — the byte-identical frame-plan wrapper pair is de-duplicated.
 *
 * The refactoring review (2026-10-06 §二 重复代码 "其他") flags:
 *
 *   "Rust resolveFramePlan/takeFramePlan 函数体逐字相同。"
 *
 * `render::free_api::resolve_frame_plan` and `take_frame_plan` are two wasm
 * exports (`resolveFramePlan` / `takeFramePlan`, distinct js_names, both live
 * in `src/bridge/render/frame_plan.ts`) whose bodies are byte-for-byte the
 * same pure `build_frame_plan_result` wrapper:
 *
 *   let request: FramePlanRequest = from_value(request_js).unwrap_or_default();
 *   to_value(&build_frame_plan_result(&request)).unwrap_or(JsValue::NULL)
 *
 * They stay two exports (the TS adapter calls both), but the shared body moves
 * to one private helper so the logic exists once. This sentinel pins the
 * consolidation — source-scan (the wasm edge has no runtime harness for these).
 * Written TDD-red before the helper existed (duplicated body present → red).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const FREE_API = resolve(__dirname, '../../crates/pdf-viewer-ui/src/render/free_api.rs');
const src = readFileSync(FREE_API, 'utf8');

/** Extract a function body by name (first `fn <name>(` … matching `}`). */
function bodyOf(name: string): string | null {
    const start = src.indexOf(`fn ${name}(`);
    if (start === -1) return null;
    const brace = src.indexOf('{', start);
    let depth = 0;
    for (let i = brace; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') {
            depth--;
            if (depth === 0) return src.slice(brace, i + 1);
        }
    }
    return null;
}

describe('frame-plan wrapper duplication is removed (refactor §二 重复代码)', () => {
    it('a shared private helper owns the build_frame_plan_result wrapper body', () => {
        expect(/fn\s+frame_plan_response\s*\(/.test(src)).toBe(true);
    });

    it('both wasm exports survive (distinct js_names, both consumed by TS)', () => {
        expect(/js_name\s*=\s*"resolveFramePlan"/.test(src)).toBe(true);
        expect(/js_name\s*=\s*"takeFramePlan"/.test(src)).toBe(true);
    });

    it('the duplicated wrapper body no longer appears twice', () => {
        const occurrences = src.split('build_frame_plan_result(&request)').length - 1;
        expect(occurrences).toBe(1);
    });

    it('both exports delegate to the shared helper', () => {
        const resolveBody = bodyOf('resolve_frame_plan');
        const takeBody = bodyOf('take_frame_plan');
        expect(resolveBody).not.toBeNull();
        expect(takeBody).not.toBeNull();
        expect(/frame_plan_response\s*\(/.test(resolveBody!)).toBe(true);
        expect(/frame_plan_response\s*\(/.test(takeBody!)).toBe(true);
    });
});

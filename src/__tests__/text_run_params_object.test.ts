/**
 * Contract — the text-run draw interface must stop carrying 12 positional
 * parameters (audit `docs/architecture-review-2026-10-18.md` §C1, Fowler:
 * Data Clumps + interface width).
 *
 * `draw_text_run_core` currently takes 15 positional params and
 * `CanvasRenderer::draw_text_run` takes 13 — both silenced with
 * `#[allow(clippy::too_many_arguments)]`. The clumps are:
 *
 *   content : text
 *   placement: x, baseline_y, font_size, scale_x
 *   style    : color, font_name, font_weight, font_style, is_underline
 *   paint    : render_mode, char_origins
 *
 * They must travel as one `TextRunDrawSpec`, dropping both
 * `too_many_arguments` allows and narrowing the signatures.
 *
 * `render_run_standalone` is a `#[wasm_bindgen]` export — its flat parameter
 * list is frozen by wasm-bindgen and MUST stay as-is (it builds a spec
 * internally instead).
 *
 * Written TDD-red before the change (wide signatures + no spec type → red).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const CANVAS = resolve(__dirname, '../../crates/pdf-viewer-ui/src/render/canvas');
const read = (rel: string) => readFileSync(resolve(CANVAS, rel), 'utf8');

/** Extract the raw text between the parens of `needle(...)`, balancing parens. */
function paramsOf(src: string, needle: string): string {
    const at = src.indexOf(needle);
    expect(at).toBeGreaterThan(-1);
    const open = src.indexOf('(', at);
    let depth = 0;
    for (let i = open; i < src.length; i += 1) {
        const c = src[i];
        if (c === '(') depth += 1;
        else if (c === ')') {
            depth -= 1;
            if (depth === 0) return src.slice(open + 1, i);
        }
    }
    throw new Error(`unbalanced parens for ${needle}`);
}

/** Count top-level comma-separated parameters (ignores generics / tuples). */
function paramCount(params: string): number {
    // Rust allows a trailing comma before `)` — it does not denote a parameter.
    const t = params.replace(/,\s*$/, '').trim();
    if (t === '') return 0;
    let depth = 0;
    let count = 1;
    for (const c of t) {
        if (c === '<' || c === '(' || c === '[') depth += 1;
        else if (c === '>' || c === ')' || c === ']') depth -= 1;
        else if (c === ',' && depth === 0) count += 1;
    }
    return count;
}

describe('text-run draw interface is a params object (review §C1)', () => {
    it('draw_text_run_core is narrowed to <= 4 params', () => {
        const src = read('draw.rs');
        expect(paramCount(paramsOf(src, 'fn draw_text_run_core('))).toBeLessThanOrEqual(4);
    });

    it('CanvasRenderer::draw_text_run is narrowed to <= 2 params (self + spec)', () => {
        const src = read('renderer.rs');
        expect(paramCount(paramsOf(src, 'fn draw_text_run('))).toBeLessThanOrEqual(2);
    });

    it('neither narrowed fn still needs clippy::too_many_arguments', () => {
        for (const [file, needle] of [
            ['draw.rs', 'fn draw_text_run_core('],
            ['renderer.rs', 'fn draw_text_run('],
        ] as const) {
            const src = read(file);
            const at = src.indexOf(needle);
            const before = src.slice(Math.max(0, at - 200), at);
            expect(before).not.toMatch(/allow\(clippy::too_many_arguments\)/);
        }
    });

    it('TextRunDrawSpec exists and carries all 12 clumped fields', () => {
        const src = read('draw.rs');
        expect(src).toMatch(/struct\s+TextRunDrawSpec\b/);
        for (const field of [
            'text', 'x', 'baseline_y', 'font_size', 'scale_x',
            'color', 'font_name', 'font_weight', 'font_style', 'is_underline',
            'render_mode', 'char_origins',
        ]) {
            expect(src).toMatch(new RegExp(`pub ${field}\\s*:`));
        }
    });

    it('the wasm export keeps its flat parameter list (frozen by wasm-bindgen)', () => {
        const src = read('draw.rs');
        // 14 flat params — wasm-bindgen cannot take a struct here.
        expect(paramCount(paramsOf(src, 'fn render_run_standalone('))).toBe(14);
        const at = src.indexOf('fn render_run_standalone(');
        const before = src.slice(Math.max(0, at - 300), at);
        expect(before).toMatch(/allow\(clippy::too_many_arguments\)/);
    });
});

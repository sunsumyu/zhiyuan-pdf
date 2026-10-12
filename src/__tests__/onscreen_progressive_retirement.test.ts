/**
 * Contract — the dead ONSCREEN progressive-render surface must stay retired.
 *
 * Refactoring review §二 死代码: the 第一批 (commit fc03940) deleted the TS
 * adapter methods `renderApi.renderPage` / `renderApi.stepProgressiveRender`
 * (onscreen), but the Rust wasm exports they wrapped were left behind. §五 #3
 * makes the residual explicit: "stepProgressiveRenderOffscreen 在
 * vector_worker.ts:111 在用：**只能删 onscreen 版**."
 *
 * The onscreen path (`renderPage` / `stepProgressiveRender`, drawing straight
 * into a page canvas hijacked by DOM id) is fully superseded by the offscreen
 * path the worker uses. With the TS adapter gone, nothing calls the onscreen
 * exports — verified repo-wide (src/ + tests/ + src-tauri/ + html) before
 * removal. This sentinel pins the retirement and, equally important, that the
 * LIVE offscreen / lifecycle exports survive.
 *
 * Source-scan (the wasm edge has no runtime harness for these). Written
 * TDD-red before removal (onscreen exports present → red).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';

const UI_SRC = resolve(__dirname, '../../crates/pdf-viewer-ui/src');

function rustFiles(dir: string, acc: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
        const p = join(dir, entry);
        if (statSync(p).isDirectory()) rustFiles(p, acc);
        else if (entry.endsWith('.rs')) acc.push(p);
    }
    return acc;
}

const ALL_RS = rustFiles(UI_SRC);
const allSource = ALL_RS.map((f) => readFileSync(f, 'utf8')).join('\n');

describe('onscreen progressive-render surface retirement (refactor §二/§五.3)', () => {
    it('the onscreen wasm exports are gone', () => {
        expect(/js_name\s*=\s*"renderPage"/.test(allSource)).toBe(false);
        expect(/js_name\s*=\s*"stepProgressiveRender"/.test(allSource)).toBe(false);
    });

    it('the renderFacade onscreen wrappers are gone', () => {
        expect(/js_name\s*=\s*"renderFacadeRenderPage"/.test(allSource)).toBe(false);
        expect(/js_name\s*=\s*"renderFacadeStepProgressive"/.test(allSource)).toBe(false);
    });

    it('the hijacked (onscreen) renderer constructor is gone', () => {
        expect(/fn\s+new_hijacked\s*\(/.test(allSource)).toBe(false);
    });

    it('the LIVE offscreen + lifecycle surface survives', () => {
        expect(/js_name\s*=\s*"renderPageOffscreen"/.test(allSource)).toBe(true);
        expect(/js_name\s*=\s*"stepProgressiveRenderOffscreen"/.test(allSource)).toBe(true);
        expect(/js_name\s*=\s*"startProgressiveRender"/.test(allSource)).toBe(true);
        expect(/js_name\s*=\s*"cancelProgressiveRender"/.test(allSource)).toBe(true);
        expect(/js_name\s*=\s*"renderFacadeUpdateViewport"/.test(allSource)).toBe(true);
    });
});

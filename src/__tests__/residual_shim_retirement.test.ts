/**
 * Contract — the last two pure re-export shim modules must stay retired.
 *
 * The refactoring review (2026-10-06 §二 死代码) still lists "约 17 个纯
 * re-export shim（`dom_projection`/`style_mapper`/`render::tile_cache` 等，约 60
 * 调用点）——清退前需先补「旧路径无调用方」哨兵". ADR-0033 retired 18 shim files
 * but two glob re-exports were left behind:
 *
 *   - `src/viewport_culling.rs`   → `pdf_viewer_core::render::viewport_culling`
 *                                    (+ an unused `bbox_ops::bbox_intersects`)
 *   - `src/render/layer_cache.rs` → `pdf_viewer_core::render::layer_cache`
 *
 * Each is a bare `pub use …::*;` — no logic, just an extra UI-local hop that
 * keeps a dead module path alive. `render/layer_cache.rs` was created by the
 * ADR-0032 rename (`tile_cache.rs` → `layer_cache.rs`); that loop pinned its
 * existence only to verify the rename, so this loop retires it and adjusts
 * that stale assertion. This sentinel pins the retirement and the review's
 * demanded "旧路径无调用方" guard.
 *
 * Source-scan (the wasm edge has no runtime harness for these). Written
 * TDD-red before removal (shim files present → red).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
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

const RETIRED_SHIMS = ['viewport_culling.rs', 'render/layer_cache.rs'];

describe('residual pure re-export shims are retired (refactor §二 死代码)', () => {
    it('the residual shim files are gone', () => {
        const survivors = RETIRED_SHIMS.filter((rel) => existsSync(resolve(UI_SRC, rel)));
        expect(survivors).toEqual([]);
    });

    it('no UI Rust source references the old shim module paths', () => {
        const offenders: string[] = [];
        for (const f of rustFiles(UI_SRC)) {
            const src = readFileSync(f, 'utf8');
            if (/crate::viewport_culling\b/.test(src)) offenders.push(`${f}: crate::viewport_culling`);
            if (/crate::render::layer_cache\b/.test(src)) offenders.push(`${f}: crate::render::layer_cache`);
        }
        expect(offenders).toEqual([]);
    });

    it('the module declarations are gone', () => {
        const lib = readFileSync(resolve(UI_SRC, 'lib.rs'), 'utf8');
        expect(lib).not.toMatch(/pub mod viewport_culling\b/);
        const render = readFileSync(resolve(UI_SRC, 'render/mod.rs'), 'utf8');
        expect(render).not.toMatch(/pub mod layer_cache\b/);
    });

    it('callers use the canonical core paths', () => {
        const all = rustFiles(UI_SRC).map((f) => readFileSync(f, 'utf8')).join('\n');
        expect(/pdf_viewer_core::render::layer_cache::/.test(all)).toBe(true);
        expect(/pdf_viewer_core::render::viewport_culling::/.test(all)).toBe(true);
    });
});

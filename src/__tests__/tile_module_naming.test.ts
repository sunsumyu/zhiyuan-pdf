/**
 * Contract — the tile modules must not use version tags as semantics.
 *
 * The refactoring review (2026-10-06 §二 神秘命名) flags: "tile_v2 /
 * tile_cache_legacy 用版本号当语义". §五.1 corrects an earlier misread: the
 * "legacy" file is NOT dead code — it is the live base+detail layer cache
 * (`HostPresentState` / `FrameCacheStoreResult` / `BaseLayerCacheEntry`),
 * consumed through a `tile_cache.rs` shim that lies about what it holds. The
 * "v2" file is the live tile primitive + LRU cache (`Tile` / `TileKey` /
 * `TileCache`). Both names carry a version/era tag that says nothing about
 * what the module is.
 *
 * The repo's naming plan (docs/naming-and-architecture-refactor-plan.md)
 * forbids version tags as semantic names. This is the "先补哨兵" guard the
 * review demands before the rename: it asserts on source so the version-tagged
 * module paths cannot regrow.
 *
 * Renames:
 *   tile_v2.rs           -> tile.rs          (tile primitive + LRU cache)
 *   tile_cache_legacy.rs -> layer_cache.rs   (base+detail layer cache)
 *   tile_cache.rs (shim) -> deleted          (callers use layer_cache directly)
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';

const CORE_SRC = resolve(__dirname, '../../crates/pdf-viewer-core/src');
const UI_SRC = resolve(__dirname, '../../crates/pdf-viewer-ui/src');

/** Recursively collect every *.rs file under a directory. */
function rustFiles(dir: string, acc: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
        const p = join(dir, entry);
        if (statSync(p).isDirectory()) rustFiles(p, acc);
        else if (entry.endsWith('.rs')) acc.push(p);
    }
    return acc;
}

describe('tile modules are named by content, not version (refactor §六 第三批)', () => {
    it('the version-tagged core modules are gone; the honest names exist', () => {
        expect(existsSync(resolve(CORE_SRC, 'render/tile_v2.rs'))).toBe(false);
        expect(existsSync(resolve(CORE_SRC, 'render/tile_cache_legacy.rs'))).toBe(false);
        expect(existsSync(resolve(CORE_SRC, 'render/tile_cache.rs'))).toBe(false);
        expect(existsSync(resolve(CORE_SRC, 'render/tile.rs'))).toBe(true);
        expect(existsSync(resolve(CORE_SRC, 'render/layer_cache.rs'))).toBe(true);
    });

    it('the UI tile_cache shim is gone (layer_cache shim since retired too)', () => {
        expect(existsSync(resolve(UI_SRC, 'render/tile_cache.rs'))).toBe(false);
        // The UI `layer_cache.rs` re-export shim (ADR-0032 rename target) was
        // retired by ADR-0039 (residual pure re-export shim clean-up); callers
        // now use `pdf_viewer_core::render::layer_cache` directly.
        expect(existsSync(resolve(UI_SRC, 'render/layer_cache.rs'))).toBe(false);
    });

    it('no Rust source references the version-tagged module names', () => {
        const offenders: string[] = [];
        for (const dir of [CORE_SRC, UI_SRC]) {
            for (const f of rustFiles(dir)) {
                const src = readFileSync(f, 'utf8');
                if (src.includes('tile_v2')) offenders.push(`${f}: tile_v2`);
                if (src.includes('tile_cache_legacy')) offenders.push(`${f}: tile_cache_legacy`);
            }
        }
        expect(offenders).toEqual([]);
    });

    it('no Rust source references the retired tile_cache module path', () => {
        const offenders: string[] = [];
        for (const dir of [CORE_SRC, UI_SRC]) {
            for (const f of rustFiles(dir)) {
                const src = readFileSync(f, 'utf8');
                // Module-path form only: `::tile_cache` — the substring in
                // `facade_clear_tile_cache` / `test_tile_cache_*` is a bare
                // identifier, not a path, and must not be flagged.
                if (/::tile_cache\b/.test(src)) offenders.push(f);
            }
        }
        expect(offenders).toEqual([]);
    });

    it('render/mod.rs declares the honest module names', () => {
        const src = readFileSync(resolve(CORE_SRC, 'render/mod.rs'), 'utf8');
        expect(src).toMatch(/pub mod tile;/);
        expect(src).toMatch(/pub mod layer_cache;/);
        expect(src).not.toMatch(/pub mod tile_v2/);
        expect(src).not.toMatch(/pub mod tile_cache_legacy/);
        expect(src).not.toMatch(/pub mod tile_cache;/);
    });
});

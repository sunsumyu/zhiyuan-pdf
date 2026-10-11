/**
 * Contract — pure re-export shim modules must not linger (refactor §六 第三批).
 *
 * The refactoring review (2026-10-06 §二 死代码 / §六 第三批) flags: "约 17 个
 * 纯 re-export shim（dom_projection / style_mapper / render::tile_cache 等，
 * 约 60 调用点）——清退前需先补「旧路径无调用方」哨兵". These modules were
 * introduced when logic moved core-ward: each is a single `pub use
 * pdf_viewer_core::…::*;` line that no longer owns any logic. They keep a
 * dead UI-local module path alive and force readers through an extra hop.
 *
 * The tile loop (ADR-0032) retired its two shims; this loop retires the rest.
 * Each shim file is deleted, its `pub mod` declaration removed, and every
 * `crate::<old-path>` call site migrated to the canonical core path. This
 * sentinel asserts on source that (a) the shim files are gone, (b) the module
 * declarations are gone, and (c) no UI Rust source references the old path —
 * the "旧路径无调用方" guard the review demands.
 *
 * Retired shim files (UI-local re-export of a core module):
 *   dom_projection.rs, style_mapper.rs, viewport_refresh.rs, models.rs,
 *   runtime.rs, render/{frame_cache,layer,effective_page_plan,prepared_scene,
 *   progressive}.rs, present/plan.rs, editor/{debug_trace,engine_state,
 *   replacement_region,replacement_snapshot}.rs, common/{bbox,debug,sanitize}.rs
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';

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

/** Retired shim files, relative to the UI src root. */
const RETIRED_FILES = [
    'dom_projection.rs',
    'style_mapper.rs',
    'viewport_refresh.rs',
    'models.rs',
    'runtime.rs',
    'render/frame_cache.rs',
    'render/layer.rs',
    'render/effective_page_plan.rs',
    'render/prepared_scene.rs',
    'render/progressive.rs',
    'present/plan.rs',
    'editor/debug_trace.rs',
    'editor/engine_state.rs',
    'editor/replacement_region.rs',
    'editor/replacement_snapshot.rs',
    'common/bbox.rs',
    'common/debug.rs',
    'common/sanitize.rs',
];

/**
 * Old module paths that must have zero callers after retirement. `models` and
 * `runtime` need a word boundary because `models` is also a core module and
 * `runtime` is a common suffix. The `render::layer` entry requires a trailing
 * `::` so the live `render::layer_cache` module is not flagged.
 */
const RETIRED_PATHS: Array<[string, RegExp]> = [
    ['crate::dom_projection', /crate::dom_projection\b/],
    ['crate::style_mapper', /crate::style_mapper\b/],
    ['crate::viewport_refresh', /crate::viewport_refresh\b/],
    ['crate::models', /crate::models\b/],
    ['crate::runtime', /crate::runtime\b/],
    ['crate::render::frame_cache', /crate::render::frame_cache\b/],
    ['crate::render::layer', /crate::render::layer::/],
    ['crate::render::effective_page_plan', /crate::render::effective_page_plan\b/],
    ['crate::render::prepared_scene', /crate::render::prepared_scene\b/],
    ['crate::render::progressive', /crate::render::progressive\b/],
    ['crate::present::plan', /crate::present::plan\b/],
    ['crate::editor::debug_trace', /crate::editor::debug_trace\b/],
    ['crate::editor::engine_state', /crate::editor::engine_state\b/],
    ['crate::editor::replacement_region', /crate::editor::replacement_region\b/],
    ['crate::editor::replacement_snapshot', /crate::editor::replacement_snapshot\b/],
    ['crate::common::bbox', /crate::common::bbox\b/],
    ['crate::common::debug', /crate::common::debug\b/],
    ['crate::common::sanitize', /crate::common::sanitize\b/],
];

describe('pure re-export shims are retired (refactor §六 第三批)', () => {
    it('every retired shim file is gone', () => {
        const survivors = RETIRED_FILES.filter((rel) => existsSync(resolve(UI_SRC, rel)));
        expect(survivors).toEqual([]);
    });

    it('no UI Rust source references an old shim module path', () => {
        const offenders: string[] = [];
        for (const f of rustFiles(UI_SRC)) {
            const src = readFileSync(f, 'utf8');
            for (const [label, re] of RETIRED_PATHS) {
                if (re.test(src)) offenders.push(`${f}: ${label}`);
            }
        }
        expect(offenders).toEqual([]);
    });

    it('lib.rs drops the retired top-level module declarations', () => {
        const src = readFileSync(resolve(UI_SRC, 'lib.rs'), 'utf8');
        for (const m of ['dom_projection', 'style_mapper', 'viewport_refresh', 'models', 'runtime']) {
            expect(src).not.toMatch(new RegExp(`pub mod ${m}\\b`));
        }
    });

    it('the sub-module mod.rs files drop the retired declarations', () => {
        const render = readFileSync(resolve(UI_SRC, 'render/mod.rs'), 'utf8');
        for (const m of ['frame_cache', 'layer', 'effective_page_plan', 'prepared_scene', 'progressive']) {
            expect(render).not.toMatch(new RegExp(`pub mod ${m}\\b`));
        }
        const editor = readFileSync(resolve(UI_SRC, 'editor/mod.rs'), 'utf8');
        for (const m of ['debug_trace', 'engine_state', 'replacement_region', 'replacement_snapshot']) {
            expect(editor).not.toMatch(new RegExp(`pub mod ${m}\\b`));
        }
        const common = readFileSync(resolve(UI_SRC, 'common/mod.rs'), 'utf8');
        for (const m of ['bbox', 'debug', 'sanitize']) {
            expect(common).not.toMatch(new RegExp(`pub mod ${m}\\b`));
        }
        const present = readFileSync(resolve(UI_SRC, 'present/mod.rs'), 'utf8');
        expect(present).not.toMatch(/pub mod plan\b/);
    });
});

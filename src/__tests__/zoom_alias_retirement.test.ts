/**
 * Contract — the zoom module aliases and the decision.rs re-export hub are
 * retired.
 *
 * `crates/pdf-viewer-core/src/render/mod.rs` once carried three module
 * aliases kept alive only for pre-consolidation import paths:
 *
 *   pub use zoom as zoom_host;                    // == render::zoom
 *   pub use zoom::animation as zoom_interaction;  // == render::zoom::animation
 *   pub use zoom::state as zoom_state;            // == render::zoom::state
 *
 * and `render/zoom/decision.rs` was a pure re-export hub over four sibling
 * modules (zoom_decide / zoom_layout / zoom_render / zoom_tick), kept "for
 * backward compatibility". The refactoring review (2026-10-06 §二 死代码 /
 * 夸夸其谈通用性) lists both as "仍存活：约 12 个纯 re-export shim、zoom 三
 * 别名、decision.rs hub——清退前需先补「旧路径无调用方」哨兵".
 *
 * The canonical facade `render::zoom::` re-exports every sub-module
 * (`pub use animation::* / state::* / zoom_decide::* / zoom_layout::* /
 * zoom_render::* / zoom_tick::*`), so every symbol reachable through an alias
 * or through `decision::` is also reachable through `render::zoom::`. This is
 * the "先补哨兵" guard: it asserts on source so the aliases cannot regrow.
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

const RETIRED_PATHS = [
    'zoom_host',
    'zoom_interaction',
    'render::zoom_state',
    'zoom::decision',
] as const;

describe('zoom module aliases + decision hub are retired (refactor §六 第三批)', () => {
    it('render/mod.rs declares no zoom module alias', () => {
        const src = readFileSync(resolve(CORE_SRC, 'render/mod.rs'), 'utf8');
        expect(src).not.toMatch(/pub use zoom as zoom_host/);
        expect(src).not.toMatch(/pub use zoom::animation as zoom_interaction/);
        expect(src).not.toMatch(/pub use zoom::state as zoom_state/);
    });

    it('render/zoom/decision.rs no longer exists', () => {
        expect(existsSync(resolve(CORE_SRC, 'render/zoom/decision.rs'))).toBe(false);
    });

    it('zoom.rs facade does not declare a decision sub-module', () => {
        const src = readFileSync(resolve(CORE_SRC, 'render/zoom.rs'), 'utf8');
        expect(src).not.toMatch(/pub mod decision\b/);
    });

    it('no Rust source references a retired alias path', () => {
        const offenders: string[] = [];
        for (const dir of [CORE_SRC, UI_SRC]) {
            for (const f of rustFiles(dir)) {
                const src = readFileSync(f, 'utf8');
                for (const path of RETIRED_PATHS) {
                    if (src.includes(path)) offenders.push(`${f}: ${path}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    it('the canonical render::zoom:: facade still exports the migrated symbols', () => {
        const src = readFileSync(resolve(CORE_SRC, 'render/zoom.rs'), 'utf8');
        for (const sub of [
            'animation',
            'state',
            'zoom_decide',
            'zoom_layout',
            'zoom_render',
            'zoom_tick',
        ]) {
            expect(src).toMatch(new RegExp(`pub use ${sub}::\\*`));
        }
    });
});

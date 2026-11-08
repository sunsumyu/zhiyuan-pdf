/**
 * Contract — core render module names must say what the modules are
 * (architecture-review §D, Fowler Mysterious Name).
 *
 *   `render/scheduler.rs`  — pure data structures (HostRenderState,
 *       envelope/transition generics, token allocation). The REAL scheduler
 *       is `tile_scheduler.rs`; this name has been lying since inception.
 *   `render/workflow.rs`   — no orchestration at all; wasm-boundary DTO
 *       assembly + frame predicates.
 *   `pdf-viewer-ui/src/render/workflow.rs` — carried the settle/cache
 *       choreography (`settle_render_frame_inner`, the ADR-0022 phantom
 *       cache-entry contract) under a lying name.
 *
 * Rename all three to honest names (`frame_state` / `frame_outputs` /
 * `frame_settle`); UI callers cross the canonical core path for frame DTOs.
 * Types are unchanged — this is a name fix, not a behavior fix.
 *
 * Written TDD-red before the change (lying names + shim present → red).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';

const CORE_RENDER = resolve(__dirname, '../../crates/pdf-viewer-core/src/render');
const UI_RENDER = resolve(__dirname, '../../crates/pdf-viewer-ui/src/render');
const UI_SRC = resolve(__dirname, '../../crates/pdf-viewer-ui/src');

function rsFiles(dir: string, acc: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
        const p = join(dir, entry);
        if (statSync(p).isDirectory()) rsFiles(p, acc);
        else if (entry.endsWith('.rs')) acc.push(p);
    }
    return acc;
}

describe('render frame module naming is honest (review §D)', () => {
    it('the lying module names are gone from core render/mod.rs', () => {
        const mod = readFileSync(resolve(CORE_RENDER, 'mod.rs'), 'utf8');
        expect(mod).not.toMatch(/pub mod scheduler\b/);
        expect(mod).not.toMatch(/pub mod workflow\b/);
        expect(existsSync(resolve(CORE_RENDER, 'scheduler.rs'))).toBe(false);
        expect(existsSync(resolve(CORE_RENDER, 'workflow.rs'))).toBe(false);
    });

    it('frame_state.rs owns the frame token state and envelope protocol', () => {
        const src = readFileSync(resolve(CORE_RENDER, 'frame_state.rs'), 'utf8');
        expect(src).toMatch(/pub struct HostRenderState\b/);
        expect(src).toMatch(/pub struct RenderFrameEnvelope\b/);
        expect(src).toMatch(/pub struct RenderFrameTransition\b/);
        expect(src).toMatch(/pub fn allocate_render_frame_token\b/);
    });

    it('frame_outputs.rs owns the concrete frame DTO assembly and predicates', () => {
        const src = readFileSync(resolve(CORE_RENDER, 'frame_outputs.rs'), 'utf8');
        expect(src).toMatch(/pub type RenderFrameEnvelope = crate::render::frame_state::/);
        expect(src).toMatch(/pub fn build_render_frame_envelope\b/);
        expect(src).toMatch(/pub fn frame_plans_share_render_work\b/);
        expect(src).toMatch(/pub fn progressive_start_result\b/);
        expect(src).toMatch(/pub fn progressive_step_result\b/);
    });

    it('the UI settle module is renamed and no workflow path remains in render/', () => {
        expect(existsSync(resolve(UI_RENDER, 'workflow.rs'))).toBe(false);
        expect(existsSync(resolve(UI_RENDER, 'frame_settle.rs'))).toBe(true);
        const offenders: string[] = [];
        for (const f of rsFiles(UI_SRC)) {
            const src = readFileSync(f, 'utf8');
            if (/crate::render::workflow\b/.test(src)) offenders.push(f);
        }
        expect(offenders).toEqual([]);
    });

    it('callers use the canonical core paths', () => {
        const all = rsFiles(UI_SRC).map((f) => readFileSync(f, 'utf8')).join('\n');
        expect(all).toMatch(/pdf_viewer_core::render::frame_outputs::/);
    });
});

/**
 * Contract — the pure forward alias `stageViewportCanvasFromSource` is retired
 * (refactor §五.2 "审查误报更正").
 *
 * The review's false-positive correction #2: "stageViewportCanvasFromSource 不是
 * 死代码：vector_host.ts:634/719 在用；它是与 presentViewportCanvasFromSource
 * 同签名的纯转发别名，属**改名合并候选**（第二批）。" The alias body was a bare
 * `return presentViewportCanvasFromSource(...)` with an identical parameter list
 * — it added a second name for one function and forced readers through a hop.
 *
 * This loop retires the alias: both production call sites (now inside the
 * hoisted `renderVectorLayer`) call `presentViewportCanvasFromSource` directly,
 * and the alias declaration is deleted. `presentViewportCanvasFromSource` is the
 * canonical name (it is also what the ADR-0034 single-writer sentinel pins).
 *
 * These assertions are source-scan (the presenter needs a live DOM canvas).
 * Written TDD-red before retirement (alias present → red).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';

const SRC = resolve(__dirname, '..');
const CANVAS_HOST = resolve(SRC, 'bridge/render/vector_canvas_host.ts');

/** Every .ts file under src/, excluding __tests__ (this sentinel's own dir). */
function tsFiles(dir: string, acc: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
        if (entry === '__tests__') continue;
        const p = join(dir, entry);
        if (statSync(p).isDirectory()) tsFiles(p, acc);
        else if (entry.endsWith('.ts')) acc.push(p);
    }
    return acc;
}

describe('stageViewportCanvasFromSource alias retirement (refactor §五.2)', () => {
    it('the alias declaration is gone from vector_canvas_host.ts', () => {
        const host = readFileSync(CANVAS_HOST, 'utf8');
        expect(/function\s+stageViewportCanvasFromSource\s*\(/.test(host)).toBe(false);
    });

    it('no source file references the retired alias', () => {
        const offenders = tsFiles(SRC).filter((f) =>
            readFileSync(f, 'utf8').includes('stageViewportCanvasFromSource'),
        );
        expect(offenders).toEqual([]);
    });

    it('the canonical presenter is called at the former alias call sites', () => {
        const host = readFileSync(resolve(SRC, 'bridge/render/vector_host.ts'), 'utf8');
        const calls = host.match(/presentViewportCanvasFromSource\(/g) ?? [];
        // two former alias call sites + the import line = at least 3 mentions
        expect(calls.length).toBeGreaterThanOrEqual(2);
    });
});

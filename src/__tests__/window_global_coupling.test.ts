/**
 * Contract — internal modules must read the current page through injected
 * dependencies, never through a `window.__getCurrentPage` global.
 *
 * The refactoring review (2026-10-06 §二 隐藏耦合) names one concrete
 * violation: "vector_host 绕过注入 deps 直读 window.__getCurrentPage 判 stale".
 * The global is a pure internal-coupling channel — it has zero external
 * consumers (no E2E spec, no index.html, no Rust binding). It is written once
 * in `registerPdfViewerAPI` and read by three internal modules that already
 * have (or can be given) the very same value as an injected dependency.
 *
 * §六 第三批 处置 = Encapsulate Global Reference: retire the global, route
 * every read through the injected reader. This is the "先补哨兵" guard: it
 * asserts on source so the global cannot silently regrow. Follows the repo's
 * established source-contract style (wasm_deprecated_surface / hot_path_logging).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';

const BRIDGE_SRC = resolve(__dirname, '../../src/bridge');
const SRC = resolve(__dirname, '../../src');
const E2E_SPECS = resolve(__dirname, '../../tests/e2e/specs');

/** Recursively collect every *.ts file under a directory. */
function tsFiles(dir: string, acc: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
        const p = join(dir, entry);
        if (statSync(p).isDirectory()) tsFiles(p, acc);
        else if (entry.endsWith('.ts')) acc.push(p);
    }
    return acc;
}

describe('window.__getCurrentPage global is retired (refactor §六 第三批)', () => {
    it('no source file references __getCurrentPage', () => {
        const offenders = tsFiles(SRC)
            .filter((f) => !f.includes(`${join('src', '__tests__')}`))
            .filter((f) => readFileSync(f, 'utf8').includes('__getCurrentPage'));
        expect(offenders).toEqual([]);
    });

    it('no E2E spec references __getCurrentPage', () => {
        const offenders = tsFiles(E2E_SPECS).filter((f) =>
            readFileSync(f, 'utf8').includes('__getCurrentPage'),
        );
        expect(offenders).toEqual([]);
    });

    it('vector_host reads the current page through an injected runtime, not window', () => {
        const src = readFileSync(resolve(BRIDGE_SRC, 'render/vector_host.ts'), 'utf8');
        // The injected seam must exist…
        expect(src).toMatch(/configureVectorHostRuntime/);
        // …and the global must be gone.
        expect(src).not.toMatch(/__getCurrentPage/);
    });

    it('vector_page_bundle resolves asset role via its injected viewerSession', () => {
        const src = readFileSync(resolve(BRIDGE_SRC, 'render/vector_page_bundle.ts'), 'utf8');
        expect(src).not.toMatch(/__getCurrentPage/);
        expect(src).toMatch(/viewerSession\.read\(\)\.currentPage/);
    });
});

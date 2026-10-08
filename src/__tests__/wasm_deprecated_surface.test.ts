/**
 * Contract — the deprecated dual-API surface must not exist.
 *
 * The wasm edge once shipped two names for every read: a legacy `get*`
 * (`getState`, `getViewerSession`, `getSnapshot`, `getTextBlocks`,
 * `getFormatState`, `getZoomState`) and its replacement `read*`. The legacy
 * pair survived only behind `#[deprecated]` + `#[allow(deprecated)]`, which
 * the refactoring review (2026-10-06 §六 第三批) flags as the "双 API 面"
 * symptom. Every real caller has been migrated to the `read*` name, so the
 * legacy exports are dead weight that re-divides the public surface.
 *
 * This is the "先补哨兵" guard the review demands before the清退: it asserts
 * on source (Rust + TS + E2E) so the surface cannot silently regrow. Follows
 * the repo's established source-contract style (hot_path_logging /
 * zoom_raf_contract): assert on the source, not on a runtime path.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';

const UI_SRC = resolve(__dirname, '../../crates/pdf-viewer-ui/src');
const BRIDGE_SRC = resolve(__dirname, '../../src/bridge');
const E2E_SPECS = resolve(__dirname, '../../tests/e2e/specs');

/** Recursively collect every *.rs file under crates/pdf-viewer-ui/src. */
function rustFiles(dir: string, acc: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
        const p = join(dir, entry);
        if (statSync(p).isDirectory()) rustFiles(p, acc);
        else if (entry.endsWith('.rs')) acc.push(p);
    }
    return acc;
}

/** Recursively collect every *.ts file under a directory. */
function tsFiles(dir: string, acc: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
        const p = join(dir, entry);
        if (statSync(p).isDirectory()) tsFiles(p, acc);
        else if (entry.endsWith('.ts')) acc.push(p);
    }
    return acc;
}

const LEGACY_JS_NAMES = [
    'getState',
    'getViewerSession',
    'getSnapshot',
    'getTextBlocks',
    'getFormatState',
    'getZoomState',
] as const;

describe('wasm deprecated surface is retired (refactor §六 第三批)', () => {
    it('no #[deprecated] attribute remains in pdf-viewer-ui', () => {
        const offenders = rustFiles(UI_SRC).filter((f) =>
            /#\[deprecated/.test(readFileSync(f, 'utf8')),
        );
        expect(offenders).toEqual([]);
    });

    it('no #[allow(deprecated)] suppression remains in pdf-viewer-ui', () => {
        const offenders = rustFiles(UI_SRC).filter((f) =>
            /allow\(deprecated\)/.test(readFileSync(f, 'utf8')),
        );
        expect(offenders).toEqual([]);
    });

    it('no #[wasm_bindgen(js_name = "get*")] legacy export remains', () => {
        const offenders: string[] = [];
        for (const f of rustFiles(UI_SRC)) {
            const src = readFileSync(f, 'utf8');
            for (const name of LEGACY_JS_NAMES) {
                if (src.includes(`js_name = "${name}"`)) {
                    offenders.push(`${f}: ${name}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    it('no bridge source calls a legacy wasm export', () => {
        const offenders: string[] = [];
        for (const f of tsFiles(BRIDGE_SRC)) {
            const src = readFileSync(f, 'utf8');
            for (const name of LEGACY_JS_NAMES) {
                // A wasm-boundary call reaches the legacy export through a
                // wasm handle: the module namespace (`wasm.`/`wasmv3?.`/`api.`)
                // or a session accessor (`getSession()?.` / `session()?.`).
                // Local dep names (`deps.getViewerSession()`,
                // `this.deps.getViewerSession()`) are NOT wasm calls and must
                // not be flagged — they are the injected reader used across
                // the bridge.
                const re = new RegExp(
                    `(?:wasm|wasmv3|api|exports|mod|getSession\\(\\)|session\\(\\))\\??\\.${name}\\b`,
                );
                if (re.test(src)) offenders.push(`${f}: ${name}`);
            }
        }
        expect(offenders).toEqual([]);
    });

    it('no E2E spec reads a legacy wasm export', () => {
        const offenders: string[] = [];
        for (const f of tsFiles(E2E_SPECS)) {
            const src = readFileSync(f, 'utf8');
            for (const name of LEGACY_JS_NAMES) {
                if (new RegExp(`\\.${name}\\b`).test(src)) {
                    offenders.push(`${f}: ${name}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    it('the replacement read* exports still exist (retirement is not removal)', () => {
        const dts = readFileSync(
            resolve(__dirname, '../../crates/pdf-viewer-ui/pkg/pdf_viewer_ui.d.ts'),
            'utf8',
        );
        for (const name of [
            'readState',
            'readViewerSession',
            'readSnapshot',
            'readTextBlocks',
            'readFormatState',
            'readZoomState',
        ]) {
            expect(dts).toMatch(new RegExp(`\\b${name}\\b`));
        }
    });
});

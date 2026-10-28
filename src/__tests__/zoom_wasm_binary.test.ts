import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, resolve } from 'path';

/**
 * TDD: Verify the actual WASM binary contains expected exported function names.
 *
 * wasm-opt can strip functions. wasm-pack caching can serve stale binaries.
 * This test reads the raw .wasm binary and checks for the UTF-8 function names
 * that wasm_bindgen embeds in the "name" section.
 *
 * This catches:
 * - Stale WASM binary (old build without new exports)
 * - wasm-opt stripping needed functions
 * - wasm-pack build not picking up Rust changes
 */

const REPO_ROOT = resolve(__dirname, '../..');
const WASM_PATH = resolve(
    REPO_ROOT,
    'crates/pdf-viewer-ui/pkg/pdf_viewer_ui_bg.wasm',
);

const RUST_INPUT_ROOTS = [
    resolve(REPO_ROOT, 'crates/pdf-viewer-core/src'),
    resolve(REPO_ROOT, 'crates/pdf-viewer-core/Cargo.toml'),
    resolve(REPO_ROOT, 'crates/pdf-viewer-ui/src'),
    resolve(REPO_ROOT, 'crates/pdf-viewer-ui/Cargo.toml'),
];

function readWasmBytes(): Buffer {
    return readFileSync(WASM_PATH);
}

function wasmContainsUtf8(buf: Buffer, name: string): boolean {
    const needle = Buffer.from(name, 'utf8');
    return buf.indexOf(needle) !== -1;
}

export function findNewestRustInput(paths: string[]): { path: string; mtimeMs: number } {
    let newest = { path: '', mtimeMs: 0 };

    const visit = (targetPath: string) => {
        const stat = statSync(targetPath);
        if (stat.isDirectory()) {
            for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
                const fullPath = join(targetPath, entry.name);
                if (entry.isDirectory()) {
                    visit(fullPath);
                } else if (entry.isFile() && (entry.name.endsWith('.rs') || entry.name === 'Cargo.toml')) {
                    const fileStat = statSync(fullPath);
                    if (fileStat.mtimeMs > newest.mtimeMs) {
                        newest = { path: fullPath, mtimeMs: fileStat.mtimeMs };
                    }
                }
            }
        } else if (stat.isFile() && stat.mtimeMs > newest.mtimeMs) {
            newest = { path: targetPath, mtimeMs: stat.mtimeMs };
        }
    };

    for (const p of paths) {
        visit(p);
    }
    return newest;
}

export function isWasmFreshAgainstSources(wasmMtimeMs: number, newestSourceMtimeMs: number): boolean {
    return wasmMtimeMs >= newestSourceMtimeMs;
}

describe('WASM binary contains zoom RAF exports', () => {
    const wasm = readWasmBytes();

    const REQUIRED_NAMES = [
        'onWheelEvent',
        'commitRenderedFrameToQueue',
        'startZoomRafLoop',
        'stopZoomRafLoop',
        'isZoomRafLoopRunning',
        '__pdfDrainPendingRenderFrame',
    ];

    for (const name of REQUIRED_NAMES) {
        it(`binary contains "${name}" in name section`, () => {
            expect(wasmContainsUtf8(wasm, name)).toBe(true);
        });
    }

    it('WASM file size is reasonable (>500KB, not stripped to empty)', () => {
        expect(wasm.length).toBeGreaterThan(500_000);
    });

    it('WASM file is newer than all Rust sources in pdf-viewer-core and pdf-viewer-ui', () => {
        const wasmStat = statSync(WASM_PATH);
        const newestSource = findNewestRustInput(RUST_INPUT_ROOTS);
        expect(newestSource.mtimeMs).toBeGreaterThan(0);
        expect(
            isWasmFreshAgainstSources(wasmStat.mtimeMs, newestSource.mtimeMs),
            `Stale WASM binary: ${newestSource.path} (mtime=${new Date(newestSource.mtimeMs).toISOString()}) is newer than ${WASM_PATH} (mtime=${new Date(wasmStat.mtimeMs).toISOString()}). Run "npm run wasm:pdf-viewer-ui".`,
        ).toBe(true);
    });

    it('freshness check rejects stale WASM when a Rust source is newer and accepts idle builds', () => {
        // Simulated edit 1s after WASM build -> must fail (red)
        expect(isWasmFreshAgainstSources(1_000_000, 1_001_000)).toBe(false);
        // WASM built 4 minutes after newest Rust source, even if wall-clock is days later -> must pass (green)
        expect(isWasmFreshAgainstSources(1_240_000, 1_000_000)).toBe(true);
    });
});

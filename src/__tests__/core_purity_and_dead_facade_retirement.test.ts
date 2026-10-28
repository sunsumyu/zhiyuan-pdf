import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';

const REPO_ROOT = resolve(__dirname, '../..');

function readRepoFile(relPath: string): string {
    return readFileSync(resolve(REPO_ROOT, relPath), 'utf8');
}

describe('Core purity & broken quality facade retirement (ADR-0049)', () => {
    it('retires unreferenced dead modules across pdf-viewer-core and pdf-viewer-ui', () => {
        const retiredFiles = [
            'crates/pdf-viewer-core/src/persistence/history_store.rs',
            'crates/pdf-viewer-core/src/persistence/engine.rs',
            'crates/pdf-viewer-core/src/geometry/reflow_engine.rs',
            'crates/pdf-viewer-ui/src/projection_workflow.rs',
        ];
        for (const rel of retiredFiles) {
            expect(existsSync(resolve(REPO_ROOT, rel)), `${rel} should be deleted`).toBe(false);
        }

        const persistenceMod = readRepoFile('crates/pdf-viewer-core/src/persistence/mod.rs');
        expect(persistenceMod).not.toMatch(/\bmod\s+history_store\b/);
        expect(persistenceMod).not.toMatch(/\bmod\s+engine\b/);

        const geometryMod = readRepoFile('crates/pdf-viewer-core/src/geometry/mod.rs');
        expect(geometryMod).not.toMatch(/\bmod\s+reflow_engine\b/);

        const uiLib = readRepoFile('crates/pdf-viewer-ui/src/lib.rs');
        expect(uiLib).not.toMatch(/\bmod\s+projection_workflow\b/);
    });

    it('purifies pdf-viewer-core patch_store: no lazy_static global lock or stateful apply_patch', () => {
        const patchStore = readRepoFile('crates/pdf-viewer-core/src/persistence/patch_store.rs');
        expect(patchStore).not.toMatch(/\blazy_static\b/);
        expect(patchStore).not.toMatch(/\bGLOBAL_PATCH_STATE\b/);
        expect(patchStore).not.toMatch(/\bpub\s+fn\s+apply_patch\s*\(/);
    });

    it('keeps ui_state_store as the single authoritative owner of GLOBAL_PATCH_STATE', () => {
        const uiStateStore = readRepoFile('crates/pdf-viewer-ui/src/ui_state_store.rs');
        expect(uiStateStore).toMatch(/pub\s+static\s+GLOBAL_PATCH_STATE\s*:\s*OnceLock<RwLock<GlobalPatchState>>/);
        expect(uiStateStore).toMatch(/pub\s+fn\s+apply_patch_with_history\s*\(/);
    });

    it('retires disjoint function-local QUALITY_SM statics and dead renderFacade*Quality* exports', () => {
        const wasmFacade = readRepoFile('crates/pdf-viewer-ui/src/render/wasm_facade.rs');
        expect(wasmFacade).not.toMatch(/\bQUALITY_SM\b/);
        expect(wasmFacade).not.toMatch(/\bthread_local!\b/);

        const retiredQualityExports = [
            'renderFacadeStartQualityAnimation',
            'renderFacadeUpdateQuality',
            'renderFacadeGetQuality',
            'renderFacadeGetQualityDpi',
            'renderFacadeGetQualityBudget',
            'renderFacadeSetQuality',
        ];
        for (const exportName of retiredQualityExports) {
            expect(wasmFacade, `${exportName} should be retired`).not.toContain(exportName);
        }
    });
});

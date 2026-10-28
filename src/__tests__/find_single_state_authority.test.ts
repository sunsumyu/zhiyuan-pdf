/**
 * ADR-0051 Contract — Single Find State Authority & Complete `FindSession` Surface.
 *
 * Enforces:
 * 1. `host_find_store.rs`, `controller_facade.rs`, and `core/src/render/find_state.rs`
 *    are retired (`find_store.rs` is the single state owner for the Find domain).
 * 2. `FindSession` in `crates/pdf-viewer-ui/src/find/find_api.rs` exposes the complete
 *    method set required by `src/bridge/find/pdf_find_controller.ts`:
 *    `open`, `close`, `toggle`, `clear`, `setCurrentPage`, `readState`,
 *    `setResult`, `moveActive`, `readToolbarState`, `readReplaceRequests`.
 * 3. `application.rs` no longer needs the `reset_find_controller` gap workaround
 *    because `viewer_controller.rs` resets `find_store` on document/session reset
 *    while preserving active document search across page turns (`set_page`).
 * 4. Dead `searchFacadePage`, `searchFacadeDocument`, `searchFacadeSetSession`,
 *    `searchFacadeClearSession`, `searchFacadeMoveMatch`, and `searchFacadeGetSession`
 *    WASM exports are retired from `editor/search_facade.rs`.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '../..');

describe('ADR-0051: single find state authority and complete FindSession API', () => {
    it('retires host_find_store.rs, controller_facade.rs, and core/src/render/find_state.rs', () => {
        expect(
            existsSync(resolve(REPO_ROOT, 'crates/pdf-viewer-ui/src/find/host_find_store.rs')),
        ).toBe(false);
        expect(
            existsSync(resolve(REPO_ROOT, 'crates/pdf-viewer-ui/src/find/controller_facade.rs')),
        ).toBe(false);
        expect(
            existsSync(resolve(REPO_ROOT, 'crates/pdf-viewer-core/src/render/find_state.rs')),
        ).toBe(false);

        const findMod = readFileSync(
            resolve(REPO_ROOT, 'crates/pdf-viewer-ui/src/find/mod.rs'),
            'utf8',
        );
        expect(findMod).not.toMatch(/\bhost_find_store\b/);
        expect(findMod).not.toMatch(/\bcontroller_facade\b/);
    });

    it('FindSession in find_api.rs implements all 10 methods used by pdf_find_controller.ts', () => {
        const findApi = readFileSync(
            resolve(REPO_ROOT, 'crates/pdf-viewer-ui/src/find/find_api.rs'),
            'utf8',
        );

        for (const jsName of [
            'open',
            'close',
            'toggle',
            'clear',
            'setCurrentPage',
            'readState',
            'setResult',
            'moveActive',
            'readToolbarState',
            'readReplaceRequests',
        ]) {
            expect(findApi).toContain(`js_name = "${jsName}"`);
        }
    });

    it('viewer_controller.rs preserves find session across page turns and application.rs has no reset_find_controller workaround', () => {
        const viewerCtrl = readFileSync(
            resolve(REPO_ROOT, 'crates/pdf-viewer-ui/src/viewer/viewer_controller.rs'),
            'utf8',
        );
        expect(viewerCtrl).not.toMatch(/\bhost_find_store\b/);
        expect(viewerCtrl).not.toMatch(/\bclear_find_session\b/);

        const appSrc = readFileSync(
            resolve(REPO_ROOT, 'crates/pdf-viewer-ui/src/application.rs'),
            'utf8',
        );
        expect(appSrc).not.toMatch(/\breset_find_controller\b/);
    });

    it('retires dead searchFacade* session/query stubs from editor/search_facade.rs', () => {
        const searchFacade = readFileSync(
            resolve(REPO_ROOT, 'crates/pdf-viewer-ui/src/editor/search_facade.rs'),
            'utf8',
        );

        for (const deadExport of [
            'searchFacadePage',
            'searchFacadeDocument',
            'searchFacadeSetSession',
            'searchFacadeClearSession',
            'searchFacadeMoveMatch',
            'searchFacadeGetSession',
        ]) {
            expect(searchFacade).not.toContain(deadExport);
        }
    });
});

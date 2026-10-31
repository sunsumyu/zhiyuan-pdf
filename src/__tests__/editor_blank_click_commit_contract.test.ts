/**
 * ADR-0061 Contract — Editor Blank-Click Commit & Pointer Events Pipeline (Bug 1 Regression Guard)
 *
 * Enforces:
 * 1. `hideInteractionTargets` in `src/bridge/editor/editor_host_view.ts` must NOT disable
 *    pointer events on `nodes.root` (`nodes.root.style.pointerEvents = 'none'`). The interaction
 *    root must remain clickable (`pointer-events: auto`) during active editing so clicking blank
 *    page areas dispatches to `onRootPointerDown`.
 * 2. In `src/bridge/editor/index.ts`, when `onRootPointerDown` registers a hit test miss
 *    (clicking on blank area), it MUST commit the pending edits via `commitEditor()` before
 *    closing/syncing, and must NOT call `api.discard()`, preserving user input across blank-click exits.
 * 3. The editor lifecycle in `src/bridge/editor/index.ts` must bind an outside pointerdown listener
 *    (e.g., on `pdf-scroll-container` / document viewport) that commits and closes active editing
 *    when clicking outside the active editor shell and format toolbar.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '../..');

describe('ADR-0061: Editor blank-click commit and pointer events contract', () => {
    it('Contract 1: hideInteractionTargets preserves nodes.root pointerEvents for blank-click dispatch', () => {
        const hostViewSrc = readFileSync(
            resolve(REPO_ROOT, 'src/bridge/editor/editor_host_view.ts'),
            'utf8',
        );

        // hideInteractionTargets must only hide targetLayer, not kill root pointer events
        const hideFnMatch = hostViewSrc.match(
            /export\s+function\s+hideInteractionTargets\s*\([^)]*\)\s*:\s*void\s*\{([\s\S]*?)\}/,
        );
        expect(hideFnMatch).toBeTruthy();
        const hideFnBody = hideFnMatch ? hideFnMatch[1] : '';

        expect(hideFnBody).not.toMatch(/nodes\.root\.style\.pointerEvents\s*=\s*['"]none['"]/);
    });

    it('Contract 2: onRootPointerDown commits edits on hit miss instead of discarding', () => {
        const indexSrc = readFileSync(
            resolve(REPO_ROOT, 'src/bridge/editor/index.ts'),
            'utf8',
        );

        // Find onRootPointerDown handler block
        const onRootMatch = indexSrc.match(
            /onRootPointerDown\s*:\s*(?:async\s*)?\([^)]*\)\s*=>\s*\{([\s\S]*?)(?=\n\s*onSelectionChanged\b)/,
        );
        expect(onRootMatch).toBeTruthy();
        const onRootBody = onRootMatch ? onRootMatch[1] : '';

        // Hit miss must NOT call api.discard()
        expect(onRootBody).not.toMatch(/if\s*\(!hitResult\?\.ok\s*\|\|\s*!hitResult\.data\?\.blockId\)\s*\{\s*api\.discard\(\)/);
        // Hit miss must call commitEditor()
        expect(onRootBody).toMatch(/commitEditor\(\)/);
    });

    it('Contract 3: editor lifecycle registers an outside-click commit listener for viewport/scroller blanks', () => {
        const indexSrc = readFileSync(
            resolve(REPO_ROOT, 'src/bridge/editor/index.ts'),
            'utf8',
        );

        // Must register or handle outside pointerdown to commit active edit when clicking scroller/blank
        expect(indexSrc).toMatch(/handleOutsidePointerDown|outsidePointerDown|bindOutside|addEventListener\(['"]pointerdown['"]/);
    });
});

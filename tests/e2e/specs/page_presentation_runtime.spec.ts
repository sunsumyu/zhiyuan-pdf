/**
 * Regression coverage for PagePresentationRuntime.
 *
 * Uses a tiny checked-in multi-page PDF so the rapid navigation path exercises
 * actual next/prev transitions instead of silently skipping.
 */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const pagePresentationPath = require('node:path') as typeof import('node:path');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const pagePresentationHelpers = require('../helpers/app') as typeof import('../helpers/app');

const pagePresentationRepoRoot = pagePresentationPath.resolve(__dirname, '..', '..', '..');
const pagePresentationFixturePath = pagePresentationPath.join(
    pagePresentationRepoRoot,
    'tests',
    'e2e',
    'fixtures',
    'multipage.pdf',
);

type DiagnosticWindow = Window & {
    __pagePresentationDiagBaseline?: number;
    __PDF_DIAGNOSTICS_HISTORY?: Array<{ message: string }>;
    targetInvokeV3?: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
    __targetInvokeV3?: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
    pdfNextPage?: () => Promise<void> | void;
    pdfPrevPage?: () => Promise<void> | void;
    toggleAddTextMode?: () => Promise<void> | void;
    __pageShortcutTestAddTextEnabled?: boolean;
};

type PageSearchResult = {
    pageIndex: number;
    totalMatches: number;
    matches: Array<{
        pageIndex: number;
        sourceText: string;
        matchedText: string;
    }>;
};

type AnnotationTargetResult = {
    pageIndex: number;
    targets: Array<{
        pageIndex: number;
        label: string;
        kind: string;
    }>;
};

function normalizedFixturePath(): string {
    return pagePresentationFixturePath.replace(/\\/g, '/');
}

async function invokeTauriCommand<T>(
    command: string,
    args: Record<string, unknown> = {},
): Promise<T> {
    const result = await browser.executeAsync((cmd, commandArgs, done) => {
        const w = window as DiagnosticWindow;
        const invoke = w.targetInvokeV3 ?? w.__targetInvokeV3;
        if (typeof invoke !== 'function') {
            done({ ok: false, error: 'targetInvokeV3 not exposed' });
            return;
        }
        Promise.resolve(invoke(cmd as string, commandArgs as Record<string, unknown>))
            .then((value) => done({ ok: true, value }))
            .catch((error) =>
                done({
                    ok: false,
                    error: error && error.message ? error.message : String(error),
                }),
            );
    }, command, args) as { ok: boolean; value?: unknown; error?: string };

    if (!result?.ok) {
        throw new Error(`Tauri command ${command} failed: ${result?.error ?? 'unknown error'}`);
    }
    return result.value as T;
}

/**
 * Wait until the backend event log stops growing: the initial page render
 * triggered by loadFixturePdf runs asynchronously, and a rapid-turn sequence
 * fired while it is still in flight gets its first turn QUEUED then silently
 * replaced by the scheduler (navigation-replaced drops carry no page-turn
 * diagnostic — stale-render-skipped only reports renders that actually ran).
 * Draining first makes the "running turn gets superseded" scenario
 * deterministic instead of a load race.
 */
async function waitForBackendQuiescence(): Promise<void> {
    await browser.waitUntil(
        async () => {
            const before = (await invokeTauriCommand<string[]>('read_pdf_event_log')).length;
            await browser.pause(200);
            const after = (await invokeTauriCommand<string[]>('read_pdf_event_log')).length;
            return before === after && before > 0;
        },
        {
            timeout: 8000,
            interval: 200,
            timeoutMsg: 'render pipeline did not drain after fixture load',
        },
    );
}

/**
 * Mark the in-page diagnostics-history baseline for THIS test. The history
 * (`__PDF_DIAGNOSTICS_HISTORY`, maintained by the app's emitPdfDiagnostic) is
 * the authoritative probe source — patching console.log loses the race
 * against the app's own sink re-binds (openPdfFile / the ADR-0015 rate-limit
 * sink), which silently emptied the old capture array mid-test.
 */
async function installDiagnosticCapture(): Promise<void> {
    await browser.execute(() => {
        const w = window as DiagnosticWindow;
        w.__pagePresentationDiagBaseline = (w.__PDF_DIAGNOSTICS_HISTORY ?? []).length;
    });
}

async function readViewerState(): Promise<{
    currentPage: number;
    totalPages: number;
    visiblePageText: string;
    diagnostics: string[];
}> {
    return browser.execute(() => {
        const w = window as DiagnosticWindow;
        const pageInput = document.getElementById('pdf-current-page-input') as HTMLInputElement | null;
        const pageText = pageInput?.value ?? '1';
        const totalText = document.getElementById('pdf-total-pages')?.textContent ?? '0';
        return {
            currentPage: Math.max(0, Number(pageText) - 1),
            totalPages: Number(totalText),
            visiblePageText: pageText,
            diagnostics: (w.__PDF_DIAGNOSTICS_HISTORY ?? [])
                .slice(w.__pagePresentationDiagBaseline ?? 0)
                .map((entry) => entry.message),
        };
    }) as Promise<{
        currentPage: number;
        totalPages: number;
        visiblePageText: string;
        diagnostics: string[];
    }>;
}

describe('Page presentation runtime', () => {
    before(async () => {
        await pagePresentationHelpers.waitForApp();
    });

    it('keeps only the latest rapid navigation intent visible', async function () {
        await invokeTauriCommand<void>('clear_pdf_event_log');
        await invokeTauriCommand<void>('set_page_asset_test_delay_ms', { delayMs: 0 });
        await pagePresentationHelpers.loadFixturePdf(pagePresentationFixturePath);

        const initial = await readViewerState();
        if (initial.totalPages < 4) {
            this.skip();
            return;
        }
        await waitForBackendQuiescence();
        // Capture MUST be installed AFTER loadFixturePdf: openPdfFile
        // re-binds the app's diagnostic console sink, which would clobber an
        // earlier console patch and leave the capture array empty for the
        // whole turn sequence (2026-10-07: test 1 failed exactly this way).
        await installDiagnosticCapture();

        await browser.executeAsync((done) => {
            const w = window as DiagnosticWindow;
            Promise.allSettled([
                w.pdfNextPage?.(),
                w.pdfNextPage?.(),
                w.pdfNextPage?.(),
                w.pdfPrevPage?.(),
            ])
                .then(() => done({ ok: true }))
                .catch((error) =>
                    done({
                        ok: false,
                        error: error && error.message ? error.message : String(error),
                    }),
                );
        });

        // Readiness = the LATEST turn's visible-ready diagnostic, NOT the page
        // number: page turns update the page-number DOM synchronously before
        // the heavy render (AGENTS 交互即时性), so currentPage===2 is true the
        // instant the turn DISPATCHES — asserting on it races the renders,
        // which finish 80-320ms later (stale-report diagnostics included).
        try {
            await browser.waitUntil(
                async () => {
                    const state = await readViewerState();
                    return (
                        state.currentPage === 2 &&
                        state.diagnostics.some((line) =>
                            line.includes('page-turn.visible-ready') &&
                            line.includes('pageTurnId=4') &&
                            line.includes('visiblePage=2'),
                        )
                    );
                },
                {
                    timeout: 10_000,
                    interval: 250,
                    timeoutMsg: 'rapid navigation did not settle on the latest expected page',
                },
            );
        } catch (error) {
            const state = await readViewerState();
            throw new Error(
                `rapid navigation wait failed: ${error instanceof Error ? error.message : String(error)}\n` +
                `currentPage=${state.currentPage}\n${state.diagnostics.join('\n')}`,
            );
        }

        const settled = await readViewerState();
        const errorDiagnostics = settled.diagnostics.filter((line) => line.startsWith('[error]'));
        if (errorDiagnostics.length > 0) {
            throw new Error(`unexpected page presentation console errors:\n${errorDiagnostics.join('\n')}`);
        }

        const visibleReady = settled.diagnostics.filter((line) => line.includes('page-turn.visible-ready'));
        const staleVisibleReady = visibleReady.filter((line) => !line.includes('pageTurnId=4'));
        if (staleVisibleReady.length > 0) {
            throw new Error(`stale page turns were presented:\n${staleVisibleReady.join('\n')}`);
        }
        const staleSkipped = settled.diagnostics.filter((line) =>
            line.includes('page-turn.stale-render-skipped'),
        );
        if (!staleSkipped.some((line) => line.includes('pageTurnId=1'))) {
            throw new Error(`stale running page turn was not reported:\n${settled.diagnostics.join('\n')}`);
        }
        if (!visibleReady.some((line) => line.includes('pageTurnId=4') && line.includes('visiblePage=2'))) {
            throw new Error(`latest page turn was not presented:\n${visibleReady.join('\n')}`);
        }

        const backendEvents = await invokeTauriCommand<string[]>('read_pdf_event_log');
        const currentBundleBegin = backendEvents.some((line) =>
            line.includes('pageAsset.bundle.begin') &&
            (line.includes('role=current') || line.includes('role=prefetch')) &&
            line.includes('page=2'),
        );
        const currentBundleEnd = backendEvents.some((line) =>
            line.includes('pageAsset.bundle.end') &&
            (line.includes('role=current') || line.includes('role=prefetch')) &&
            line.includes('page=2') &&
            line.includes('result=accepted'),
        );
        if (!currentBundleBegin || !currentBundleEnd) {
            throw new Error(`backend page asset events missing:\n${backendEvents.join('\n')}`);
        }
    });

    it('skips stale delayed vector results during rapid navigation', async function () {
        await invokeTauriCommand<void>('clear_pdf_event_log');
        await invokeTauriCommand<void>('set_page_asset_test_delay_ms', { delayMs: 0 });
        await pagePresentationHelpers.loadFixturePdf(pagePresentationFixturePath);

        const initial = await readViewerState();
        if (initial.totalPages < 3) {
            this.skip();
            return;
        }

        try {
            await waitForBackendQuiescence();
            // Same ordering rule as the rapid-navigation test above: capture
            // after loadFixturePdf, or openPdfFile's sink re-bind clobbers it.
            await installDiagnosticCapture();
            await invokeTauriCommand<void>('set_page_asset_test_delay_ms', { delayMs: 250 });
            await browser.executeAsync((done) => {
                const w = window as DiagnosticWindow;
                Promise.allSettled([
                    w.pdfNextPage?.(),
                    w.pdfNextPage?.(),
                ])
                    .then(() => done({ ok: true }))
                    .catch((error) =>
                        done({
                            ok: false,
                            error: error && error.message ? error.message : String(error),
                        }),
                    );
            });

            // Readiness = the latest turn's visible-ready diagnostic (see the
            // rapid-navigation test above: the page number is preview-synced).
            await browser.waitUntil(
                async () => {
                    const state = await readViewerState();
                    return (
                        state.currentPage === 2 &&
                        state.diagnostics.some((line) =>
                            line.includes('page-turn.visible-ready') &&
                            line.includes('targetPage=2') &&
                            line.includes('visiblePage=2'),
                        )
                    );
                },
                {
                    timeout: 10_000,
                    interval: 250,
                    timeoutMsg: 'delayed rapid navigation did not settle on the latest expected page',
                },
            );

            const settled = await readViewerState();
            const staleSkipped = settled.diagnostics.filter((line) =>
                line.includes('page-turn.stale-render-skipped'),
            );
            if (!staleSkipped.some((line) => line.includes('targetPage=1'))) {
                throw new Error(`delayed stale page turn was not reported:\n${settled.diagnostics.join('\n')}`);
            }
            const visibleReady = settled.diagnostics.filter((line) => line.includes('page-turn.visible-ready'));
            const staleVisibleReady = visibleReady.filter((line) => !line.includes('targetPage=2'));
            if (staleVisibleReady.length > 0) {
                throw new Error(`delayed stale page turns were presented:\n${staleVisibleReady.join('\n')}`);
            }
            if (!visibleReady.some((line) => line.includes('targetPage=2') && line.includes('visiblePage=2'))) {
                throw new Error(`latest delayed page turn was not presented:\n${visibleReady.join('\n')}`);
            }
        } finally {
            await invokeTauriCommand<void>('set_page_asset_test_delay_ms', { delayMs: 0 });
        }
    });

    it('uses page intermediate data for real PDF search and annotation targets', async () => {
        await invokeTauriCommand<void>('set_page_asset_test_delay_ms', { delayMs: 0 });
        await pagePresentationHelpers.loadFixturePdf(pagePresentationFixturePath);
        const path = normalizedFixturePath();

        const searchResult = await invokeTauriCommand<PageSearchResult>('find_in_page', {
            path,
            pageIndex: 1,
            query: 'Page 2',
            caseSensitive: false,
        });

        if (searchResult.pageIndex !== 1 || searchResult.totalMatches < 1) {
            throw new Error(`real PDF search did not find page text: ${JSON.stringify(searchResult)}`);
        }
        if (!searchResult.matches.some((match) => match.sourceText.includes('Page 2'))) {
            throw new Error(`real PDF search returned unexpected matches: ${JSON.stringify(searchResult)}`);
        }

        const targetResult = await invokeTauriCommand<AnnotationTargetResult>('read_annotation_targets', {
            path,
            pageIndex: 1,
        });

        if (targetResult.pageIndex !== 1 || targetResult.targets.length < 1) {
            throw new Error(
                `real PDF annotation targets were not derived: ${JSON.stringify(targetResult)}`,
            );
        }
        if (!targetResult.targets.some((target) => target.label.includes('Page 2'))) {
            throw new Error(
                `real PDF annotation targets did not include page text: ${JSON.stringify(targetResult)}`,
            );
        }
    });

    it('keeps page navigation shortcuts active when add-text mode is enabled but no text is focused', async function () {
        await invokeTauriCommand<void>('set_page_asset_test_delay_ms', { delayMs: 0 });
        await pagePresentationHelpers.loadFixturePdf(pagePresentationFixturePath);

        const initial = await readViewerState();
        if (initial.totalPages < 2) {
            this.skip();
            return;
        }

        try {
            await browser.executeAsync((done) => {
                const w = window as DiagnosticWindow;
                Promise.resolve(w.toggleAddTextMode?.())
                    .then(() => {
                        w.__pageShortcutTestAddTextEnabled = true;
                        done({ ok: true });
                    })
                    .catch((error) =>
                        done({
                            ok: false,
                            error: error && error.message ? error.message : String(error),
                        }),
                    );
            });
            await browser.execute(() => {
                (document.activeElement as HTMLElement | null)?.blur?.();
                window.dispatchEvent(
                    new KeyboardEvent('keydown', {
                        key: 'PageDown',
                        bubbles: true,
                        cancelable: true,
                    }),
                );
            });

            await browser.waitUntil(
                async () => {
                    const state = await readViewerState();
                    return state.currentPage === 1;
                },
                {
                    timeout: 10_000,
                    interval: 250,
                    timeoutMsg: 'PageDown shortcut did not navigate while add-text mode was enabled',
                },
            );
        } finally {
            await browser.executeAsync((done) => {
                const w = window as DiagnosticWindow;
                if (!w.__pageShortcutTestAddTextEnabled) {
                    done({ ok: true });
                    return;
                }
                Promise.resolve(w.toggleAddTextMode?.())
                    .then(() => {
                        w.__pageShortcutTestAddTextEnabled = false;
                        done({ ok: true });
                    })
                    .catch((error) =>
                        done({
                            ok: false,
                            error: error && error.message ? error.message : String(error),
                        }),
                    );
            });
        }
    });
});

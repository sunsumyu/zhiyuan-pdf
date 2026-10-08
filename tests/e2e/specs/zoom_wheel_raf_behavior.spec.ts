/** Browser-facing wheel → RAF → settle behavior. */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const wheelPath = require('node:path') as typeof import('node:path');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const wheelHelpers = require('../helpers/app') as typeof import('../helpers/app');

const wheelRoot = wheelPath.resolve(__dirname, '..', '..', '..');
const wheelFixture = wheelPath.join(wheelRoot, 'tests', 'e2e', 'fixtures', 'multipage.pdf');

type State = {
    zoom: any;
    container: { width: number; height: number; left: number; top: number } | null;
    scroller: { scrollLeft: number; scrollTop: number } | null;
};

describe('Zoom wheel RAF behavior', () => {
    before(async () => {
        await wheelHelpers.waitForApp();
        await wheelHelpers.loadFixturePdf(wheelFixture);
        await browser.pause(1200);
    });

    it('wakes RAF from a real ctrl-wheel and settles without invalid geometry', async () => {
        const readState = async (): Promise<State> => (await browser.execute(() => {
            const read = (id: string) => {
                const e = document.getElementById(id);
                if (!e) return null;
                const r = e.getBoundingClientRect();
                return { width: r.width, height: r.height, left: r.left, top: r.top };
            };
            const scroller = document.getElementById('pdf-scroll-container');
            return {
                zoom: (window as any).wasmv3?.readZoomState?.(),
                container: read('pdf-page-container'),
                scroller: scroller ? { scrollLeft: scroller.scrollLeft, scrollTop: scroller.scrollTop } : null,
            };
        })) as State;

        const before = await readState();
        await browser.execute(() => {
            const scroller = document.getElementById('pdf-scroll-container');
            if (!scroller) throw new Error('scroll container missing');
            const r = scroller.getBoundingClientRect();
            scroller.dispatchEvent(new WheelEvent('wheel', {
                bubbles: true,
                cancelable: true,
                ctrlKey: true,
                deltaY: -120,
                clientX: r.left + r.width / 2,
                clientY: r.top + r.height / 2,
            }));
        });
        // Order-based invariant sampling (the old fixed +20ms pause was a
        // timing bet: CDP round trips jitter ±300ms and the settle pipeline's
        // re-box lands wherever the ease delivers it). Poll from dispatch to
        // settle and assert the SEQUENCE: while the zoom state still reports
        // an active gesture, the container box must stay the wheel-owned
        // value; the settle re-box may only land after the state reports
        // settled. This holds at any pipeline speed.
        const timeline: Array<{
            t: number;
            settled: boolean;
            box: { w: number; h: number; l: number; t: number };
        }> = await browser.executeAsync((done) => {
            const samples: Array<{
                t: number;
                settled: boolean;
                box: { w: number; h: number; l: number; t: number };
            }> = [];
            const started = performance.now();
            const read = () => {
                const c = document.getElementById('pdf-page-container');
                const z = (window as any).wasmv3?.readZoomState?.();
                if (c && z) {
                    const r = c.getBoundingClientRect();
                    samples.push({
                        t: Math.round(performance.now() - started),
                        settled:
                            Math.abs(z.targetZoom - z.visualZoom) < 0.001 &&
                            z.previewHost?.previewActive === false,
                        box: { w: r.width, h: r.height, l: r.left, t: r.top },
                    });
                }
                if (performance.now() - started < 600) {
                    requestAnimationFrame(read);
                } else {
                    done(samples);
                }
            };
            requestAnimationFrame(read);
        });

        const wheelBox = timeline[0]?.box;
        let geometryViolation: string | null = null;
        for (const sample of timeline) {
            const settledBox =
                Math.abs(sample.box.w - wheelBox.w) >= 0.5 ||
                Math.abs(sample.box.h - wheelBox.h) >= 0.5 ||
                Math.abs(sample.box.l - wheelBox.l) >= 0.5 ||
                Math.abs(sample.box.t - wheelBox.t) >= 0.5;
            if (!sample.settled && settledBox) {
                geometryViolation = `box changed at t=${sample.t}ms while the gesture was still active`;
                break;
            }
        }
        await browser.pause(2200);
        const after = await readState();

        const lastSample = timeline[timeline.length - 1];
        const result = {
            before,
            wheelBox,
            timelineSamples: timeline.length,
            after,
            assertions: {
                targetChanged: Math.abs((lastSample ? after.zoom?.targetZoom ?? 1 : 1) - (before.zoom?.targetZoom ?? 1)) > 0.0001,
                wheelBoxFinite: !!wheelBox &&
                    [wheelBox.w, wheelBox.h, wheelBox.l, wheelBox.t].every(Number.isFinite),
                rafPreservedWheelGeometry: geometryViolation === null,
                afterConverged: Number.isFinite(after.zoom?.targetZoom) &&
                    Math.abs(after.zoom.targetZoom - after.zoom.visualZoom) < 0.001 &&
                    Math.abs(after.zoom.targetZoom - after.zoom.lastRenderedZoom) < 0.001,
                afterGeometryFinite: !!after.container &&
                    [after.container.width, after.container.height, after.container.left, after.container.top].every(Number.isFinite),
                afterScrollFinite: !!after.scroller &&
                    Number.isFinite(after.scroller.scrollLeft) && Number.isFinite(after.scroller.scrollTop),
                settled: after.zoom?.previewHost?.previewActive === false && after.zoom?.drawingDelay?.active === false,
            },
        };
        console.log('[zoom-wheel] snapshot:', JSON.stringify({
            ...result,
            timeline,
        }, null, 2));

        if (!result.assertions.wheelBoxFinite) throw new Error('wheel-owned container geometry missing');
        if (!result.assertions.targetChanged) throw new Error('ctrl-wheel did not change target zoom');
        if (!result.assertions.rafPreservedWheelGeometry) {
            throw new Error(`RAF changed wheel-owned geometry during the active gesture: ${geometryViolation ?? 'unknown'}`);
        }
        if (!result.assertions.afterConverged) throw new Error('wheel zoom did not converge after settle');
        if (!result.assertions.afterGeometryFinite || !result.assertions.afterScrollFinite) {
            throw new Error('wheel settle produced invalid DOM geometry or scroll');
        }
        if (!result.assertions.settled) throw new Error('wheel settle left preview or drawing delay active');
    });
});

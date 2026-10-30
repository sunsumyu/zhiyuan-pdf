/**
 * Comprehensive PDF Zoom Test Suite (实机 PDF 缩放全链路测试)
 *
 * 覆盖全场景真实桌面端缩放测试：
 * 1. 顶部工具栏步进放大与缩小（#pdf-zoom-in-btn / #pdf-zoom-out-btn）
 * 2. 下拉框指定比例直选缩放（#pdf-zoom-select: 50%, 150%, 200%）
 * 3. 滚轮手势缩放（Wheel Zoom / Wheel Burst）与平滑收敛
 * 4. 缩放后水平居中与溢出滚动条几何完整性
 * 5. 极限缩放越界保护（Clamp bounds: MIN_ZOOM ~ MAX_ZOOM）
 */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const path = require('node:path') as typeof import('node:path');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const appHelpers = require('../helpers/app') as typeof import('../helpers/app');

const repoRoot = path.resolve(__dirname, '..', '..', '..');
const fixturePdfPath = path.join(
    repoRoot,
    'tests',
    'e2e',
    'fixtures',
    'multipage.pdf',
);

describe('PDF 缩放全链路实机测试 (Comprehensive Zoom Suite)', () => {
    before(async () => {
        await appHelpers.waitForApp();
        await appHelpers.loadFixturePdf(fixturePdfPath);
        await browser.pause(800);
    });

    it('1. 顶部工具栏放大缩小按钮步进缩放测试', async () => {
        const stepResult = await browser.executeAsync(async (done) => {
            const zoomInBtn = document.getElementById('pdf-zoom-in-btn') as HTMLButtonElement | null;
            const zoomOutBtn = document.getElementById('pdf-zoom-out-btn') as HTMLButtonElement | null;
            const zoomSelect = document.getElementById('pdf-zoom-select') as HTMLSelectElement | null;
            const wasm = (window as any).wasmv3;

            // 确保初始为 1.0 (100%)
            wasm?.applyZoomSelection?.(1.0);
            await new Promise((r) => setTimeout(r, 400));
            const initialZoom = wasm?.readZoomState?.().targetZoom ?? 1.0;

            // 点击放大 (+25%)
            zoomInBtn?.click();
            await new Promise((r) => setTimeout(r, 600));
            const afterInZoom = wasm?.readZoomState?.().targetZoom ?? 1.0;
            const afterInSelectValue = zoomSelect?.value ?? '';

            // 再次放大 (+25%)
            zoomInBtn?.click();
            await new Promise((r) => setTimeout(r, 600));
            const afterIn2Zoom = wasm?.readZoomState?.().targetZoom ?? 1.0;

            // 点击缩小 (-25%)
            zoomOutBtn?.click();
            await new Promise((r) => setTimeout(r, 600));
            const afterOutZoom = wasm?.readZoomState?.().targetZoom ?? 1.0;

            done({
                initialZoom,
                afterInZoom,
                afterIn2Zoom,
                afterOutZoom,
                afterInSelectValue,
            });
        });

        console.log('[Zoom Step Test Results]:', JSON.stringify(stepResult, null, 2));

        // 验证放大：从 1.0 升至 1.25，再升至 1.50
        if (Math.abs(stepResult.afterInZoom - 1.25) > 0.05) {
            throw new Error(`Expected zoom ~1.25 after zoom-in, got ${stepResult.afterInZoom}`);
        }
        if (Math.abs(stepResult.afterIn2Zoom - 1.50) > 0.05) {
            throw new Error(`Expected zoom ~1.50 after second zoom-in, got ${stepResult.afterIn2Zoom}`);
        }
        // 验证缩小：从 1.50 降回 1.25
        if (Math.abs(stepResult.afterOutZoom - 1.25) > 0.05) {
            throw new Error(`Expected zoom ~1.25 after zoom-out, got ${stepResult.afterOutZoom}`);
        }
    });

    it('2. 下拉框指定比例直选缩放测试 (50%, 150%, 200%)', async () => {
        const testTargets = [0.5, 1.5, 2.0];

        for (const target of testTargets) {
            const selectResult = await browser.executeAsync(async (targetZoom, done) => {
                const zoomSelect = document.getElementById('pdf-zoom-select') as HTMLSelectElement | null;
                const wasm = (window as any).wasmv3;
                if (!zoomSelect) {
                    done({ ok: false, error: 'zoomSelect not found' });
                    return;
                }

                // 按浮点数匹配真实 option.value（如 2.0 匹配 "2.0" 而不是 "2"）
                const matchOpt = Array.from(zoomSelect.options).find(
                    (opt) => Math.abs(parseFloat(opt.value) - targetZoom) < 0.01,
                );
                if (matchOpt) {
                    zoomSelect.value = matchOpt.value;
                } else {
                    zoomSelect.value = String(targetZoom);
                }
                zoomSelect.dispatchEvent(new Event('change', { bubbles: true }));

                // 等待渲染调度与 RAF 收敛
                await new Promise((r) => setTimeout(r, 800));

                const state = wasm?.readZoomState?.();
                const canvas = document.getElementById('pdf-vector-main-canvas') as HTMLCanvasElement | null;
                const canvasRect = canvas ? canvas.getBoundingClientRect() : null;

                done({
                    ok: true,
                    targetZoom,
                    state,
                    canvasWidth: canvasRect?.width ?? 0,
                    canvasHeight: canvasRect?.height ?? 0,
                });
            }, target);

            console.log(`[Zoom Select Test (${target * 100}%)]:`, JSON.stringify(selectResult, null, 2));

            if (!selectResult.ok) {
                throw new Error(selectResult.error);
            }

            // 验证收敛
            const diff = Math.abs((selectResult.state?.targetZoom ?? 0) - target);
            if (diff > 0.02) {
                throw new Error(`Expected zoom ${target}, but got ${selectResult.state?.targetZoom}`);
            }

            // 页面原始宽度 595，在指定缩放下的显示宽度应为 595 * target
            const expectedWidth = 595 * target;
            if (Math.abs(selectResult.canvasWidth - expectedWidth) > 3) {
                throw new Error(`Expected canvas width ~${expectedWidth}, got ${selectResult.canvasWidth}`);
            }
        }
    });

    it('3. 滚轮手势缩放 (Wheel Zoom) 与平滑收敛测试', async () => {
        const wheelResult = await browser.executeAsync(async (done) => {
            const scroller = document.getElementById('pdf-scroll-container');
            const wasm = (window as any).wasmv3;
            if (!scroller) {
                done({ error: 'scroller not found' });
                return;
            }

            // 重置回 1.0 (100%) 作为基准
            wasm?.applyZoomSelection?.(1.0);
            await new Promise((r) => setTimeout(r, 400));
            const beforeZoom = wasm?.readZoomState?.().targetZoom ?? 1.0;

            // 触发 5 次带 ctrlKey 的 wheel 事件模拟滚轮放大 (deltaY < 0 为放大)
            for (let i = 0; i < 5; i++) {
                const wheelEvt = new WheelEvent('wheel', {
                    deltaY: -120, // 向上滚轮放大
                    clientX: 600,
                    clientY: 400,
                    ctrlKey: true,
                    bubbles: true,
                    cancelable: true,
                });
                scroller.dispatchEvent(wheelEvt);
                await new Promise((r) => setTimeout(r, 40));
            }

            // 等待 RAF 动画帧播放与 settle 收敛
            await new Promise((r) => setTimeout(r, 1200));

            const afterState = wasm?.readZoomState?.();

            done({
                beforeZoom,
                afterTarget: afterState?.targetZoom,
                afterVisual: afterState?.visualZoom,
                converged: Math.abs((afterState?.targetZoom ?? 0) - (afterState?.visualZoom ?? 1)) < 0.005,
            });
        });

        console.log('[Wheel Zoom Test Result]:', JSON.stringify(wheelResult, null, 2));

        if (!wheelResult.converged) {
            throw new Error(`Wheel zoom did not converge! target=${wheelResult.afterTarget}, visual=${wheelResult.afterVisual}`);
        }
        if (wheelResult.afterTarget <= wheelResult.beforeZoom) {
            throw new Error(`Wheel zoom failed to increase zoom! before=${wheelResult.beforeZoom}, after=${wheelResult.afterTarget}`);
        }
    });

    it('4. 缩放后水平居中与溢出滚动条几何测试', async () => {
        // 恢复到 75%（小于视口可用宽），验证是否依然精确居中
        const smallResult = await browser.executeAsync(async (done) => {
            const zoomSelect = document.getElementById('pdf-zoom-select') as HTMLSelectElement | null;
            if (zoomSelect) {
                zoomSelect.value = '0.75';
                zoomSelect.dispatchEvent(new Event('change', { bubbles: true }));
            }
            // 等待 75% 缩放与垂直滚动条消失后的二次重排
            await new Promise((r) => setTimeout(r, 1000));

            const scroller = document.getElementById('pdf-scroll-container') as HTMLElement | null;
            const canvas = document.getElementById('pdf-vector-main-canvas') as HTMLElement | null;
            if (!scroller || !canvas) {
                done(null);
                return;
            }
            const sRect = scroller.getBoundingClientRect();
            const cRect = canvas.getBoundingClientRect();
            done({
                scrollerLeft: sRect.left,
                scrollerClientWidth: scroller.clientWidth,
                canvasLeft: cRect.left,
                canvasWidth: cRect.width,
            });
        });

        if (!smallResult) throw new Error('DOM elements missing for 75% zoom centering check');

        const expectedCenter = smallResult.scrollerLeft + (smallResult.scrollerClientWidth - smallResult.canvasWidth) / 2;
        const delta = Math.abs(smallResult.canvasLeft - expectedCenter);
        console.log(`[75% Zoom Centering Check] expected=${expectedCenter}, actual=${smallResult.canvasLeft}, delta=${delta}`);

        if (delta > 1.5) {
            throw new Error(`75% zoom is not horizontally centered! delta=${delta}`);
        }

        // 放大到 200%（超出视口可用宽），验证是否产生水平滚动且无负向裁剪
        const largeResult = await browser.executeAsync(async (done) => {
            const zoomSelect = document.getElementById('pdf-zoom-select') as HTMLSelectElement | null;
            if (zoomSelect) {
                zoomSelect.value = '2.0';
                zoomSelect.dispatchEvent(new Event('change', { bubbles: true }));
            }
            await new Promise((r) => setTimeout(r, 1000));

            const scroller = document.getElementById('pdf-scroll-container') as HTMLElement | null;
            const canvas = document.getElementById('pdf-vector-main-canvas') as HTMLElement | null;
            if (!scroller || !canvas) {
                done(null);
                return;
            }
            done({
                scrollWidth: scroller.scrollWidth,
                clientWidth: scroller.clientWidth,
                hasHorizontalScroll: scroller.scrollWidth > scroller.clientWidth,
                canvasWidth: canvas.getBoundingClientRect().width,
            });
        });

        if (!largeResult) throw new Error('DOM elements missing for 200% zoom check');
        console.log('[200% Large Zoom Check]:', JSON.stringify(largeResult, null, 2));

        if (!largeResult.hasHorizontalScroll) {
            throw new Error('Expected horizontal scroll for 200% zoom, but none found');
        }
    });

    it('5. 极限缩放越界保护测试 (0.01 与 100.0)', async () => {
        const clampResult = await browser.executeAsync(async (done) => {
            const wasm = (window as any).wasmv3;
            // 尝试设置极小值 0.01 (下限应为 MIN_ZOOM = 0.1)
            wasm?.applyZoomSelection?.(0.01);
            const stateMin = wasm?.readZoomState?.();

            // 尝试设置极大值 100.0 (上限应为 MAX_ZOOM = 30.0)
            wasm?.applyZoomSelection?.(100.0);
            const stateMax = wasm?.readZoomState?.();

            // 恢复回 1.0 (100%)
            wasm?.applyZoomSelection?.(1.0);

            done({
                stateMinTarget: stateMin?.targetZoom,
                stateMaxTarget: stateMax?.targetZoom,
            });
        });

        console.log('[Clamp Bounds Test Result]:', JSON.stringify(clampResult, null, 2));

        // 验证有下限（>= 0.1）和上限（<= 30.0）
        if (clampResult.stateMinTarget < 0.09) {
            throw new Error(`Zoom fell below safe minimum clamp: ${clampResult.stateMinTarget}`);
        }
        if (clampResult.stateMaxTarget > 30.01) {
            throw new Error(`Zoom exceeded safe maximum clamp: ${clampResult.stateMaxTarget}`);
        }
    });
});

/**
 * Desktop PDF Open & Centering E2E spec (ADR-0055).
 *
 * Verifies that:
 * 1. Opening a PDF file via UI flow loads the document.
 * 2. The rendered page is strictly horizontally centered inside the viewport (within 1.5px tolerance).
 * 3. Toggling sidebar or changing window size automatically triggers responsive centering.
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

describe('Desktop PDF Open and Responsive Centering (ADR-0055)', () => {
    before(async () => {
        await appHelpers.waitForApp();
    });

    it('opens fixture PDF and centers page horizontally in viewport', async () => {
        // 1. 实机加载 PDF
        await appHelpers.loadFixturePdf(fixturePdfPath);
        // 等待首帧内容撑出滚动条后的自适应对齐稳定
        await browser.pause(400);

        // 2. 测量居中几何
        const geo = await browser.execute(() => {
            const scroller = document.getElementById('pdf-scroll-container') as HTMLElement | null;
            const pageContainer = document.getElementById('pdf-page-container') as HTMLElement | null;
            const mainCanvas = document.getElementById('pdf-vector-main-canvas') as HTMLElement | null;
            if (!scroller || !pageContainer || !mainCanvas) {
                return null;
            }
            const scrollerRect = scroller.getBoundingClientRect();
            const canvasRect = mainCanvas.getBoundingClientRect();
            const containerRect = pageContainer.getBoundingClientRect();
            return {
                scroller: {
                    left: scrollerRect.left,
                    width: scrollerRect.width,
                    clientWidth: scroller.clientWidth,
                },
                canvas: {
                    left: canvasRect.left,
                    width: canvasRect.width,
                },
                container: {
                    left: containerRect.left,
                    width: containerRect.width,
                    styleLeft: pageContainer.style.left,
                },
            };
        });

        if (!geo) {
            throw new Error('Required DOM elements (#pdf-scroll-container, #pdf-page-container, #pdf-vector-main-canvas) not found');
        }

        const scrollerLeft = geo.scroller.left;
        const scrollerWidth = geo.scroller.clientWidth;
        const canvasLeft = geo.canvas.left;
        const canvasWidth = geo.canvas.width;

        const expectedCenterLeft = scrollerLeft + (scrollerWidth - canvasWidth) / 2;
        const delta = Math.abs(canvasLeft - expectedCenterLeft);

        console.log(`[E2E Centering Measurement] scrollerLeft=${scrollerLeft}, scrollerClientWidth=${scrollerWidth}, canvasWidth=${canvasWidth}, canvasLeft=${canvasLeft}, expectedCenterLeft=${expectedCenterLeft}, delta=${delta}`);

        // 居中误差在 1.5px 以内（原先有 200px+ 偏移缺陷）
        if (delta > 1.5) {
            throw new Error(`Page is not horizontally centered! expected left ~${expectedCenterLeft}, but got ${canvasLeft} (delta: ${delta}px)`);
        }
    });

    it('re-centers horizontally when sidebar is collapsed', async () => {
        // 1. 点击侧栏折叠按钮
        await browser.execute(() => {
            const sidebarBtn = document.getElementById('pdf-sidebar-toggle-btn');
            sidebarBtn?.click();
        });

        // 稍等 300ms transition 动画结束与重排完成
        await browser.pause(500);

        // 2. 重新测量折叠后的居中几何
        const geoAfterToggle = await browser.execute(() => {
            const scroller = document.getElementById('pdf-scroll-container') as HTMLElement | null;
            const mainCanvas = document.getElementById('pdf-vector-main-canvas') as HTMLElement | null;
            if (!scroller || !mainCanvas) return null;
            const sRect = scroller.getBoundingClientRect();
            const cRect = mainCanvas.getBoundingClientRect();
            return {
                scrollerLeft: sRect.left,
                scrollerWidth: scroller.clientWidth,
                canvasLeft: cRect.left,
                canvasWidth: cRect.width,
            };
        });

        if (!geoAfterToggle) {
            throw new Error('Elements missing after sidebar toggle');
        }

        const expectedCenter = geoAfterToggle.scrollerLeft + (geoAfterToggle.scrollerWidth - geoAfterToggle.canvasWidth) / 2;
        const delta = Math.abs(geoAfterToggle.canvasLeft - expectedCenter);

        console.log(`[E2E Centering After Sidebar Collapse] scrollerLeft=${geoAfterToggle.scrollerLeft}, scrollerClientWidth=${geoAfterToggle.scrollerWidth}, canvasWidth=${geoAfterToggle.canvasWidth}, canvasLeft=${geoAfterToggle.canvasLeft}, expectedCenter=${expectedCenter}, delta=${delta}`);

        if (delta > 1.5) {
            throw new Error(`Page not centered after sidebar collapse! expected ~${expectedCenter}, got ${geoAfterToggle.canvasLeft} (delta: ${delta}px)`);
        }

        // 恢复侧栏状态
        await browser.execute(() => {
            const sidebarBtn = document.getElementById('pdf-sidebar-toggle-btn');
            sidebarBtn?.click();
        });
        await browser.pause(200);
    });

    it('re-centers horizontally when window dimensions change dynamically', async () => {
        // 模拟大屏/拉伸窗口到 1500x900
        await browser.setWindowSize(1500, 900);
        await browser.pause(500);

        const geo = await browser.execute(() => {
            const scroller = document.getElementById('pdf-scroll-container') as HTMLElement | null;
            const mainCanvas = document.getElementById('pdf-vector-main-canvas') as HTMLElement | null;
            if (!scroller || !mainCanvas) return null;
            const sRect = scroller.getBoundingClientRect();
            const cRect = mainCanvas.getBoundingClientRect();
            return {
                scrollerLeft: sRect.left,
                scrollerWidth: scroller.clientWidth,
                canvasLeft: cRect.left,
                canvasWidth: cRect.width,
            };
        });

        if (!geo) throw new Error('Elements missing after window resize');

        const expectedCenter = geo.scrollerLeft + (geo.scrollerWidth - geo.canvasWidth) / 2;
        const delta = Math.abs(geo.canvasLeft - expectedCenter);

        console.log(`[E2E Centering After Window Resize] scrollerLeft=${geo.scrollerLeft}, scrollerClientWidth=${geo.scrollerWidth}, canvasWidth=${geo.canvasWidth}, canvasLeft=${geo.canvasLeft}, expectedCenter=${expectedCenter}, delta=${delta}`);

        if (delta > 1.5) {
            throw new Error(`Page not centered after window resize! expected ~${expectedCenter}, got ${geo.canvasLeft} (delta: ${delta}px)`);
        }

        // 恢复窗口原始尺寸
        await browser.setWindowSize(1200, 800);
        await browser.pause(300);
    });
});

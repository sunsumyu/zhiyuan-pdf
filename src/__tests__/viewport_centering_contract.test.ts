import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createViewportGeometry, invalidateViewportGeometry, resetViewportGeometry } from '../bridge/viewer/viewport_geometry';
import { createLayoutSync } from '../bridge/viewer/pdf_layout_sync';

describe('viewport centering & responsive layout contract (ADR-0055)', () => {
    beforeEach(() => {
        resetViewportGeometry();
        vi.restoreAllMocks();
        vi.stubGlobal('window', {
            devicePixelRatio: 1,
            __PDF_LAYOUT_TRACE_VERBOSE: false,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            requestAnimationFrame: (cb: Function) => setTimeout(cb, 16),
            cancelAnimationFrame: (id: any) => clearTimeout(id),
        });
    });

    it('re-measures immediately when invalidateViewportGeometry is called', () => {
        let currentWidth = 960;
        let currentHeight = 696;
        const fakeScrollContainer = {
            get clientWidth() { return currentWidth; },
            get clientHeight() { return currentHeight; },
            getBoundingClientRect() {
                return { left: 240, top: 48, width: currentWidth, height: currentHeight } as DOMRect;
            },
        } as unknown as HTMLElement;

        const geo = createViewportGeometry({
            getScrollContainer: () => fakeScrollContainer,
            getPageContainer: () => null,
        });

        // 首次读取，缓存 960x696
        expect(geo.read().width).toBe(960);

        // 窗口最大化为 1800
        currentWidth = 1800;
        // 未失效前返回旧值
        expect(geo.read().width).toBe(960);

        // 失效后必须反映新的 1800
        geo.invalidate();
        expect(geo.read().width).toBe(1800);
    });

    it('re-calculates contentLeft to center the page when viewport expands', () => {
        let currentWidth = 960;
        const fakeScrollContainer = {
            get clientWidth() { return currentWidth; },
            get clientHeight() { return 800; },
            getBoundingClientRect() {
                return { left: 240, top: 48, width: currentWidth, height: 800 } as DOMRect;
            },
            style: {} as any,
        } as unknown as HTMLElement;

        const fakeWrapper = {
            style: {} as any,
        } as unknown as HTMLElement;

        const fakeContainer = {
            style: {} as any,
        } as unknown as HTMLElement;

        // Mock DOM getters
        vi.stubGlobal('document', {
            getElementById: (id: string) => {
                if (id === 'pdf-content-wrapper') return fakeWrapper;
                if (id === 'pdf-page-container') return fakeContainer;
                if (id === 'pdf-scroll-container') return fakeScrollContainer;
                return null;
            },
        });

        const syncHostLayoutMock = vi.fn((req: any) => {
            const vpW = req.viewportWidth;
            const pageW = req.pageWidth;
            const contentLeft = Math.max(0, (vpW - pageW) * 0.5);
            return {
                domWidth: pageW,
                domHeight: req.pageHeight,
                displayWidth: pageW,
                displayHeight: req.pageHeight,
                hostWidth: Math.max(pageW, vpW),
                hostHeight: req.pageHeight,
                contentLeft,
                contentTop: 0,
            };
        });

        const wasmApi = {
            syncHostLayout: syncHostLayoutMock,
            resolveLayoutFallback: vi.fn(),
        } as any;

        const layoutSync = createLayoutSync({
            getWasmApi: () => wasmApi,
            getPageWidth: () => 595,
            getPageHeight: () => 842,
            readZoomState: () => ({ currentZoom: 1, targetZoom: 1, visualZoom: 1, lastRenderedZoom: 1 }),
        });

        // 1. 初始视口 960 下计算
        layoutSync.syncLayoutBox(1.0, 1.0);
        // (960 - 595) / 2 = 182.5
        expect(fakeContainer.style.left).toBe('182.5px');

        // 2. 窗口放大到 1800，但未调用 invalidate 时，读取的是旧缓存 960
        currentWidth = 1800;
        layoutSync.syncLayoutBox(1.0, 1.0);
        expect(fakeContainer.style.left).toBe('182.5px');

        // 3. 调用 invalidate 后再次 syncLayoutBox，必须准确居中为 (1800 - 595) / 2 = 602.5px
        invalidateViewportGeometry();
        layoutSync.syncLayoutBox(1.0, 1.0);
        expect(fakeContainer.style.left).toBe('602.5px');
    });

    it('requires responsive resize listener registration to handle window resize automatically', async () => {
        // 契约：必须在应用运行环境中暴露或注册 resize 监听与视口失效机制
        const { bindResponsiveViewportResize } = await import('../bridge/viewer/viewport_resize');
        expect(typeof bindResponsiveViewportResize).toBe('function');

        let resizeHandler: (() => void) | null = null;
        const fakeWindow = {
            addEventListener: vi.fn((event: string, handler: any) => {
                if (event === 'resize') resizeHandler = handler;
            }),
            removeEventListener: vi.fn(),
        };

        const renderSchedulerMock = {
            requestRender: vi.fn().mockResolvedValue(undefined),
        };
        const invalidateMock = vi.fn();

        const cleanup = bindResponsiveViewportResize({
            windowTarget: fakeWindow as any,
            requestRender: () => renderSchedulerMock.requestRender('default', 'default'),
            invalidate: invalidateMock,
            debounceMs: 0,
        });

        expect(fakeWindow.addEventListener).toHaveBeenCalledWith('resize', expect.any(Function));
        expect(typeof resizeHandler).toBe('function');

        // 模拟触发 resize
        resizeHandler!();
        expect(invalidateMock).toHaveBeenCalledTimes(1);

        cleanup();
        expect(fakeWindow.removeEventListener).toHaveBeenCalledWith('resize', expect.any(Function));
    });
});

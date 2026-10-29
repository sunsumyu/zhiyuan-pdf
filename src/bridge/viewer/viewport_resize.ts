// ─────────────────────────────────────────────────────────────────────────────
// viewport_resize — responsive window & layout resize binding (ADR-0055).
//
// Automatically invalidates ViewportGeometry on window resize, sidebar animation,
// and scroll-container dimension shifts, then schedules viewport layout so
// page centering is strictly maintained.
// ─────────────────────────────────────────────────────────────────────────────

import { invalidateViewportGeometry } from './viewport_geometry';
import { getScrollContainer } from './pdf_viewer_dom';

export type ViewportResizeOptions = {
    windowTarget?: Window | {
        addEventListener: (event: string, handler: any) => void;
        removeEventListener: (event: string, handler: any) => void;
        requestAnimationFrame?: (cb: () => void) => number;
        cancelAnimationFrame?: (id: number) => void;
    };
    targetElement?: HTMLElement | null | (() => HTMLElement | null);
    invalidate?: () => void;
    requestRender?: () => void | Promise<void>;
    debounceMs?: number;
};

export function bindResponsiveViewportResize(options: ViewportResizeOptions = {}): () => void {
    const win = options.windowTarget ?? (typeof window !== 'undefined' ? window : null);
    const invalidate = options.invalidate ?? invalidateViewportGeometry;
    const requestRender = options.requestRender;
    const debounceMs = options.debounceMs ?? 60;

    let timerId: any = null;
    let rafId: any = null;

    const handleResize = () => {
        // Immediate invalidation so any subsequent synchronous read gets fresh rect
        invalidate();

        if (!requestRender) return;

        if (debounceMs <= 0) {
            void requestRender();
            return;
        }

        if (timerId !== null) {
            clearTimeout(timerId);
        }

        timerId = setTimeout(() => {
            timerId = null;
            if (win && typeof win.requestAnimationFrame === 'function') {
                if (rafId !== null) {
                    win.cancelAnimationFrame?.(rafId);
                }
                rafId = win.requestAnimationFrame(() => {
                    rafId = null;
                    void requestRender();
                });
            } else {
                void requestRender();
            }
        }, debounceMs);
    };

    if (win) {
        win.addEventListener('resize', handleResize);
    }

    // Also observe the scroll-container directly via ResizeObserver so sidebar transitions
    // and container resizing are captured reliably even without a window resize event.
    let resizeObserver: ResizeObserver | null = null;
    const resolveTarget = (): HTMLElement | null => {
        if (typeof options.targetElement === 'function') {
            return options.targetElement();
        }
        if (options.targetElement) {
            return options.targetElement;
        }
        return getScrollContainer();
    };

    if (typeof ResizeObserver !== 'undefined') {
        const el = resolveTarget();
        if (el) {
            resizeObserver = new ResizeObserver(() => {
                handleResize();
            });
            resizeObserver.observe(el);
        }
    }

    return () => {
        if (timerId !== null) {
            clearTimeout(timerId);
            timerId = null;
        }
        if (rafId !== null && win) {
            win.cancelAnimationFrame?.(rafId);
            rafId = null;
        }
        if (win) {
            win.removeEventListener('resize', handleResize);
        }
        if (resizeObserver) {
            resizeObserver.disconnect();
            resizeObserver = null;
        }
    };
}

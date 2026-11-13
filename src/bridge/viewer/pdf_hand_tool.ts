/**
 * PDF Hand Tool (平移抓手工具)
 *
 * 负责在手形模式（Hand Tool）下激活抓手光标，
 * 并支持通过拖拽阅读区域视口平移滚动。
 */

let isHandActive = false;
let isDragging = false;
let startX = 0;
let startY = 0;
let startScrollLeft = 0;
let startScrollTop = 0;
let cleanupFn: (() => void) | null = null;

export function isHandToolActive(): boolean {
    return isHandActive;
}

function syncTextLayerHandShield(active: boolean): void {
    const textLayer = document.getElementById('pdf-text-layer');
    if (!textLayer) return;
    textLayer.style.pointerEvents = active ? 'none' : 'auto';
    textLayer.style.userSelect = active ? 'none' : 'text';
    (textLayer.style as any).webkitUserSelect = active ? 'none' : 'text';
}

export function setHandToolActive(active: boolean): void {
    syncTextLayerHandShield(active);
    if (isHandActive === active && (active ? cleanupFn !== null : true)) return;
    isHandActive = active;

    const scroller = document.getElementById('pdf-scroll-container');
    if (!scroller) {
        if (cleanupFn) {
            cleanupFn();
            cleanupFn = null;
        }
        isDragging = false;
        return;
    }

    if (cleanupFn) {
        cleanupFn();
        cleanupFn = null;
    }

    if (!active) {
        scroller.style.cursor = '';
        scroller.style.userSelect = '';
        isDragging = false;
        return;
    }

    scroller.style.cursor = 'grab';
    scroller.style.userSelect = 'none';

    let activeMoveListener: ((moveEvent: PointerEvent) => void) | null = null;
    let activeUpListener: (() => void) | null = null;

    const detachWindowDragListeners = () => {
        if (activeMoveListener) {
            window.removeEventListener('pointermove', activeMoveListener);
            activeMoveListener = null;
        }
        if (activeUpListener) {
            window.removeEventListener('pointerup', activeUpListener);
            activeUpListener = null;
        }
    };

    // 真实输入链：编辑器交互根（#pdf-interaction-root-vector）对页面区域的 pointerdown
    // 无条件 preventDefault + stopPropagation，按规范这会抑制兼容性 mousedown 的派发，
    // 且 root 是 scroller 的后代、其 stopPropagation 同时阻断 bubble 到 scroller。
    // 因此拖拽必须在 window capture 阶段由 pointerdown 接管（capture 先于 root 的
    // target 阶段，stopPropagation 无法阻断 capture 路径）。
    const onPointerDown = (e: PointerEvent) => {
        if (e.button !== 0) return;
        const target = e.target as HTMLElement | null;
        if (!target || !target.closest?.('#pdf-scroll-container')) return;
        detachWindowDragListeners();
        isDragging = true;
        startX = e.clientX;
        startY = e.clientY;
        startScrollLeft = scroller.scrollLeft ?? 0;
        startScrollTop = scroller.scrollTop ?? 0;
        scroller.style.cursor = 'grabbing';

        const onPointerMove = (moveEvent: PointerEvent) => {
            if (!isDragging) return;
            const dx = moveEvent.clientX - startX;
            const dy = moveEvent.clientY - startY;
            scroller.scrollLeft = startScrollLeft - dx;
            scroller.scrollTop = startScrollTop - dy;
        };

        const onPointerUp = () => {
            isDragging = false;
            if (isHandActive) {
                scroller.style.cursor = 'grab';
            }
            detachWindowDragListeners();
        };

        activeMoveListener = onPointerMove;
        activeUpListener = onPointerUp;
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', onPointerUp);
    };

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('pointerdown', onPointerDown, { capture: true });
    }
    cleanupFn = () => {
        detachWindowDragListeners();
        if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('pointerdown', onPointerDown, { capture: true });
        }
        scroller.style.cursor = '';
        scroller.style.userSelect = '';
        isDragging = false;
    };
}

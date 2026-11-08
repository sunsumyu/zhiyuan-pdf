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

    let activeMoveListener: ((moveEvent: MouseEvent) => void) | null = null;
    let activeUpListener: (() => void) | null = null;

    const detachWindowDragListeners = () => {
        if (activeMoveListener) {
            window.removeEventListener('mousemove', activeMoveListener);
            activeMoveListener = null;
        }
        if (activeUpListener) {
            window.removeEventListener('mouseup', activeUpListener);
            activeUpListener = null;
        }
    };

    const onMouseDown = (e: MouseEvent) => {
        if (e.button !== 0) return;
        detachWindowDragListeners();
        isDragging = true;
        startX = e.clientX;
        startY = e.clientY;
        startScrollLeft = scroller.scrollLeft ?? 0;
        startScrollTop = scroller.scrollTop ?? 0;
        scroller.style.cursor = 'grabbing';

        const onMouseMove = (moveEvent: MouseEvent) => {
            if (!isDragging) return;
            const dx = moveEvent.clientX - startX;
            const dy = moveEvent.clientY - startY;
            scroller.scrollLeft = startScrollLeft - dx;
            scroller.scrollTop = startScrollTop - dy;
        };

        const onMouseUp = () => {
            isDragging = false;
            if (isHandActive) {
                scroller.style.cursor = 'grab';
            }
            detachWindowDragListeners();
        };

        activeMoveListener = onMouseMove;
        activeUpListener = onMouseUp;
        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
    };

    scroller.addEventListener('mousedown', onMouseDown);
    cleanupFn = () => {
        detachWindowDragListeners();
        scroller.removeEventListener('mousedown', onMouseDown);
        scroller.style.cursor = '';
        scroller.style.userSelect = '';
        isDragging = false;
    };
}

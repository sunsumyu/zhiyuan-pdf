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

export function setHandToolActive(active: boolean): void {
    if (isHandActive === active && (active ? cleanupFn !== null : true)) return;
    isHandActive = active;

    const scroller = document.getElementById('pdf-scroll-container');
    if (!scroller) return;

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

    const onMouseDown = (e: MouseEvent) => {
        if (e.button !== 0) return;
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
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
        };

        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
    };

    scroller.addEventListener('mousedown', onMouseDown);
    cleanupFn = () => {
        scroller.removeEventListener('mousedown', onMouseDown);
        scroller.style.cursor = '';
        scroller.style.userSelect = '';
        isDragging = false;
    };
}

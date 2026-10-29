import { VECTOR_CONTAINER_ID } from '../render/vector_host';

export type PdfKeyboardShortcutDeps = {
    isTextEditEnabled: () => boolean;
    getScrollContainer: () => HTMLElement | null;
    openFind: () => void;
    closeFind?: () => void;
    exitTextEditMode?: () => void;
    save?: () => void;
    undo: () => void;
    redo: () => void;
    toggleBold: () => void;
    toggleItalic: () => void;
    toggleUnderline: () => void;
    prevPage: () => void;
    nextPage: () => void;
    runPageTurnBench?: (direction: 'next' | 'prev') => void;
};

function isPdfViewerKeyboardScope(getScrollContainer: () => HTMLElement | null): boolean {
    const scrollContainer = getScrollContainer();
    if (!scrollContainer || scrollContainer.offsetParent === null) return false;
    const active = document.activeElement as HTMLElement | null;
    if (!active || active === document.body) return true;
    if (active.closest(`#${VECTOR_CONTAINER_ID}`)) return true;
    if (active.closest('#pdf-content-wrapper')) return true;
    if (active.closest('#pdf-scroll-container')) return true;
    if (active.closest('[data-plugin-id="pdf-viewer"]')) return true;
    // Toolbar buttons / selects等非编辑控件不应拦截方向键翻页。
    if (!isPlainEditableTarget(active)) return true;
    return false;
}

function isPlainEditableTarget(target: EventTarget | null): boolean {
    const element = target as HTMLElement | null;
    if (!element) return false;
    const tag = element.tagName?.toLowerCase();
    return tag === 'input' || tag === 'textarea' || element.isContentEditable;
}

export function createPdfKeyboardShortcutHandler(
    deps: PdfKeyboardShortcutDeps,
): (event: KeyboardEvent) => void {
    return (event: KeyboardEvent) => {
        // --- Escape: exit find or text-edit mode ---
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            if (deps.closeFind) deps.closeFind();
            if (deps.isTextEditEnabled() && deps.exitTextEditMode) {
                deps.exitTextEditMode();
            }
            return;
        }

        // --- Page navigation with arrow keys / PageUp / PageDown ---
        if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
            const navKey = event.key;
            const isPrev = navKey === 'ArrowLeft' || navKey === 'ArrowUp' || navKey === 'PageUp';
            const isNext = navKey === 'ArrowRight' || navKey === 'ArrowDown' || navKey === 'PageDown';
            if (isPrev || isNext) {
                const editable = isPlainEditableTarget(event.target);
                if (editable) return;
                const scope = isPdfViewerKeyboardScope(deps.getScrollContainer);
                if (!scope) return;
                event.preventDefault();
                event.stopPropagation();
                if (isPrev) deps.prevPage(); else deps.nextPage();
                return;
            }
        }

        if (event.ctrlKey && event.shiftKey && event.altKey && !event.metaKey) {
            const navKey = event.key;
            const isPrevBench = navKey === 'ArrowLeft' || navKey === 'ArrowUp' || navKey === 'PageUp';
            const isNextBench = navKey === 'ArrowRight' || navKey === 'ArrowDown' || navKey === 'PageDown';
            if ((isPrevBench || isNextBench) && deps.runPageTurnBench) {
                if (!isPdfViewerKeyboardScope(deps.getScrollContainer)) return;
                event.preventDefault();
                event.stopPropagation();
                deps.runPageTurnBench(isPrevBench ? 'prev' : 'next');
                return;
            }
        }

        if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
        const key = event.key.toLowerCase();
        if (key === 'f' && !event.shiftKey) {
            if (!deps.isTextEditEnabled() && isPlainEditableTarget(event.target)) return;
            if (!isPdfViewerKeyboardScope(deps.getScrollContainer)) return;
            event.preventDefault();
            event.stopPropagation();
            deps.openFind();
            return;
        }
        if (key === 's' && !event.shiftKey) {
            if (!isPdfViewerKeyboardScope(deps.getScrollContainer)) return;
            event.preventDefault();
            event.stopPropagation();
            deps.save?.();
            return;
        }
        if (key === 'b' && !event.shiftKey) {
            if (!isPdfViewerKeyboardScope(deps.getScrollContainer)) return;
            event.preventDefault();
            event.stopPropagation();
            deps.toggleBold();
            return;
        }
        if (key === 'i' && !event.shiftKey) {
            if (!isPdfViewerKeyboardScope(deps.getScrollContainer)) return;
            event.preventDefault();
            event.stopPropagation();
            deps.toggleItalic();
            return;
        }
        if (key === 'u' && !event.shiftKey) {
            if (!isPdfViewerKeyboardScope(deps.getScrollContainer)) return;
            event.preventDefault();
            event.stopPropagation();
            deps.toggleUnderline();
            return;
        }
        const wantsUndo = key === 'z' && !event.shiftKey;
        const wantsRedo = key === 'y' || (key === 'z' && event.shiftKey);
        if (!wantsUndo && !wantsRedo) return;

        if (!deps.isTextEditEnabled() && isPlainEditableTarget(event.target)) return;
        if (!isPdfViewerKeyboardScope(deps.getScrollContainer)) return;

        event.preventDefault();
        event.stopPropagation();
        if (wantsUndo) {
            deps.undo();
        } else {
            deps.redo();
        }
    };
}

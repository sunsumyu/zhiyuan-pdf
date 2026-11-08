import { VECTOR_CONTAINER_ID } from '../render/vector_host';

export type PdfKeyboardShortcutDeps = {
    isTextEditEnabled: () => boolean;
    getScrollContainer: () => HTMLElement | null;
    openFind: () => void;
    closeFind?: () => void;
    exitTextEditMode?: () => void;
    resetToolMode?: () => void;
    save?: () => void;
    undo: () => void;
    redo: () => void;
    toggleBold: () => void;
    toggleItalic: () => void;
    toggleUnderline: () => void;
    prevPage: () => void;
    nextPage: () => void;
    firstPage?: () => void;
    lastPage?: () => void;
    zoomIn?: () => void;
    zoomOut?: () => void;
    resetZoom?: () => void;
    print?: () => void;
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
        // --- Escape: exit find or reset active tool / comment / text-edit mode ---
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            if (deps.closeFind) deps.closeFind();
            if (deps.isTextEditEnabled() && deps.exitTextEditMode) {
                deps.exitTextEditMode();
            }
            if (deps.resetToolMode) {
                deps.resetToolMode();
            }
            return;
        }

        // --- Document boundary navigation: Home / End (and Ctrl+Home / Ctrl+End) ---
        const isHome = event.key === 'Home';
        const isEnd = event.key === 'End';
        if ((isHome || isEnd) && !event.altKey && !event.shiftKey) {
            const editable = isPlainEditableTarget(event.target);
            if (editable) return;
            const scope = isPdfViewerKeyboardScope(deps.getScrollContainer);
            if (!scope) return;
            event.preventDefault();
            event.stopPropagation();
            if (isHome) {
                deps.firstPage?.();
            } else {
                deps.lastPage?.();
            }
            return;
        }

        // --- Page navigation with arrow keys / PageUp / PageDown ---
        if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
            const navKey = event.key;
            const isPrevPage = navKey === 'ArrowLeft' || navKey === 'PageUp';
            const isNextPage = navKey === 'ArrowRight' || navKey === 'PageDown';
            if (isPrevPage || isNextPage) {
                const editable = isPlainEditableTarget(event.target);
                if (editable) return;
                const scope = isPdfViewerKeyboardScope(deps.getScrollContainer);
                if (!scope) return;
                event.preventDefault();
                event.stopPropagation();
                if (isPrevPage) deps.prevPage(); else deps.nextPage();
                return;
            }

            if (navKey === 'ArrowUp' || navKey === 'ArrowDown') {
                const editable = isPlainEditableTarget(event.target);
                if (editable) return;
                const scope = isPdfViewerKeyboardScope(deps.getScrollContainer);
                if (!scope) return;

                const scroller = deps.getScrollContainer();
                if (scroller) {
                    const scrollHeight = scroller.scrollHeight ?? 0;
                    const clientHeight = scroller.clientHeight ?? 0;
                    const scrollTop = scroller.scrollTop ?? 0;
                    const hasVerticalOverflow = scrollHeight > clientHeight + 2;

                    if (hasVerticalOverflow) {
                        if (navKey === 'ArrowDown') {
                            const atBottom = scrollTop + clientHeight >= scrollHeight - 5;
                            if (!atBottom) {
                                event.preventDefault();
                                event.stopPropagation();
                                scroller.scrollTop = Math.min(scrollHeight - clientHeight, scrollTop + 60);
                                return;
                            }
                        } else if (navKey === 'ArrowUp') {
                            const atTop = scrollTop <= 5;
                            if (!atTop) {
                                event.preventDefault();
                                event.stopPropagation();
                                scroller.scrollTop = Math.max(0, scrollTop - 60);
                                return;
                            }
                        }
                    }
                }

                // If not scrollable within page (or reached boundary), flip page
                event.preventDefault();
                event.stopPropagation();
                if (navKey === 'ArrowUp') deps.prevPage(); else deps.nextPage();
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

        // --- Zoom shortcuts: Ctrl+= / Ctrl+- / Ctrl+0 (and Cmd on macOS, Numpad) ---
        const key = event.key?.toLowerCase();
        const isZoomIn = key === '=' || key === '+' || event.code === 'Equal' || event.code === 'NumpadAdd';
        const isZoomOut = key === '-' || key === '_' || event.code === 'Minus' || event.code === 'NumpadSubtract';
        const isZoomReset = key === '0' || event.code === 'Digit0' || event.code === 'Numpad0';
        if (isZoomIn || isZoomOut || isZoomReset) {
            if (!isPdfViewerKeyboardScope(deps.getScrollContainer)) return;
            event.preventDefault();
            event.stopPropagation();
            if (isZoomIn) {
                deps.zoomIn?.();
            } else if (isZoomOut) {
                deps.zoomOut?.();
            } else if (isZoomReset) {
                deps.resetZoom?.();
            }
            return;
        }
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
        if (key === 'p' && !event.shiftKey) {
            if (!isPdfViewerKeyboardScope(deps.getScrollContainer)) return;
            event.preventDefault();
            event.stopPropagation();
            deps.print?.();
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

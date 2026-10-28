// Review WASM bridge — delegates all Review state, filtering, and actions to
// the Rust `ReviewSession` struct API (`crates/pdf-viewer-ui/src/review/review_api.rs`).

import { getReviewSession } from '../shared/session_singletons';

// ── Review types ──

export type ReviewScope = 'page' | 'document';

export type ReviewChangeEntry = {
    patchKey: string;
    pageIndex: number;
    regionId: string;
    kind: string | null;
    originalText: string;
    currentText: string;
    source: string;
};

export type ReviewCardView = ReviewChangeEntry & {
    headingSummary: string;
    originalSummary: string;
    currentSummary: string;
    selected: boolean;
};

export type ReviewPanelView = {
    panelOpen: boolean;
    scope: ReviewScope;
    query: string;
    selectedPatchKey: string | null;
    revision: number;
    pendingCount: number;
    metaText: string;
    emptyText: string;
    visibleChanges: ReviewCardView[];
};

export type ReviewFeedResult = {
    revision: number;
    pendingCount: number;
    changes: ReviewChangeEntry[];
};

export type ReviewLocateResult = {
    pageIndex: number;
    regionId: string;
    kind: string | null;
    originalText: string;
};

export type ReviewFacadeResult = {
    changed: boolean;
    feed: ReviewFeedResult | null;
    locateResult: ReviewLocateResult | null;
    renderFrame: unknown | null;
};

// ── Helpers ──

function callMethod<T>(method: string, ...args: unknown[]): T | null {
    const session = getReviewSession();
    const sessionRecord = session as unknown as Record<string, unknown>;
    const fn = sessionRecord?.[method];
    if (typeof fn !== 'function') return null;
    try {
        return (fn as (...a: unknown[]) => T).apply(session, args);
    } catch {
        return null;
    }
}

// ── Review API ──

export function getReviewFeed(): ReviewFeedResult | null {
    return callMethod<ReviewFeedResult>('readFeed');
}

export function acceptChange(patchKey: string): ReviewFacadeResult | null {
    const r = callMethod<{ changed: boolean }>('accept', patchKey);
    return r ? { changed: r.changed, feed: null, locateResult: null, renderFrame: null } : null;
}

export function rejectChange(patchKey: string): ReviewFacadeResult | null {
    const r = callMethod<{ changed: boolean }>('reject', patchKey);
    return r ? { changed: r.changed, feed: null, locateResult: null, renderFrame: null } : null;
}

export function acceptAllChanges(): ReviewFacadeResult | null {
    const r = callMethod<{ changed: boolean }>('acceptAll');
    return r ? { changed: r.changed, feed: null, locateResult: null, renderFrame: null } : null;
}

export function rejectAllChanges(): ReviewFacadeResult | null {
    const r = callMethod<{ changed: boolean }>('rejectAll');
    return r ? { changed: r.changed, feed: null, locateResult: null, renderFrame: null } : null;
}

export function locateChange(patchKey: string): ReviewLocateResult | null {
    return callMethod<ReviewLocateResult>('locate', patchKey);
}

export function readReviewPanelView(currentPage: number): ReviewPanelView | null {
    return callMethod<ReviewPanelView>('readPanelView', currentPage);
}

export function toggleReviewPanel(currentPage: number): ReviewPanelView | null {
    return callMethod<ReviewPanelView>('togglePanel', currentPage);
}

export function setReviewPanelOpen(panelOpen: boolean, currentPage: number): ReviewPanelView | null {
    return callMethod<ReviewPanelView>('setPanelOpen', panelOpen, currentPage);
}

export function setReviewScope(scope: ReviewScope, currentPage: number): ReviewPanelView | null {
    return callMethod<ReviewPanelView>('setScope', scope, currentPage);
}

export function setReviewQuery(query: string, currentPage: number): ReviewPanelView | null {
    return callMethod<ReviewPanelView>('setQuery', query, currentPage);
}

export function selectReviewPatch(patchKey: string | null, currentPage: number): ReviewPanelView | null {
    return callMethod<ReviewPanelView>('selectPatch', patchKey, currentPage);
}

export function clearReviewPanel(currentPage: number): ReviewPanelView | null {
    return callMethod<ReviewPanelView>('clearPanel', currentPage);
}

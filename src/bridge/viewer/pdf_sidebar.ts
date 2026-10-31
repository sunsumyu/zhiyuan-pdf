/**
 * pdf_sidebar.ts - Single writer for the left navigation sidebar.
 * 
 * Manages thumbnails, document outline, and bookmark views.
 * Preserves clean single-writer boundaries (ADR-0010/ADR-0011).
 */

export type PdfSidebarTab = 'thumbnails' | 'outline' | 'bookmarks';

export type PdfBookmarkItem = {
    pageIndex: number;
    title: string;
    createdAt?: number;
};

export type PdfSidebarDeps = {
    getContainer: () => HTMLElement | null;
    getSidebarElement: () => HTMLElement | null;
    goToPage: (pageIndex: number) => void | Promise<void>;
    getCurrentPage: () => number;
    getPageCount: () => number;
    onSidebarStateChange?: (isCollapsed: boolean) => void;
};

export class PdfSidebarController {
    private deps: PdfSidebarDeps;
    private currentTab: PdfSidebarTab = 'thumbnails';
    private bookmarks: PdfBookmarkItem[] = [];
    private pageCount = 0;
    private currentPage = 0;

    constructor(deps: PdfSidebarDeps) {
        this.deps = deps;
    }

    getCurrentTab(): PdfSidebarTab {
        return this.currentTab;
    }

    setTab(tab: PdfSidebarTab): void {
        this.currentTab = tab;
        this.renderCurrentView();
    }

    syncDocumentPages(pageCount: number, currentPage: number): void {
        this.pageCount = Math.max(0, pageCount);
        this.currentPage = Math.max(0, Math.min(pageCount > 0 ? pageCount - 1 : 0, currentPage));
        this.renderCurrentView();
    }

    setCurrentPage(currentPage: number): void {
        const maxPage = this.pageCount > 0 ? this.pageCount - 1 : 0;
        this.currentPage = Math.max(0, Math.min(maxPage, currentPage));
        if (this.currentTab === 'thumbnails') {
            this.updateActiveThumbnail();
        } else if (this.currentTab === 'bookmarks') {
            this.renderBookmarksView();
        }
    }

    addBookmark(pageIndex: number, title?: string): void {
        const pageLabel = `Page ${pageIndex + 1}`;
        const itemTitle = title?.trim() || pageLabel;
        const exists = this.bookmarks.some((b) => b.pageIndex === pageIndex);
        if (!exists) {
            this.bookmarks.push({
                pageIndex,
                title: itemTitle,
                createdAt: Date.now(),
            });
            this.bookmarks.sort((a, b) => a.pageIndex - b.pageIndex);
        }
        if (this.currentTab === 'bookmarks') {
            this.renderBookmarksView();
        }
    }

    removeBookmark(pageIndex: number): void {
        this.bookmarks = this.bookmarks.filter((b) => b.pageIndex !== pageIndex);
        if (this.currentTab === 'bookmarks') {
            this.renderBookmarksView();
        }
    }

    getBookmarks(): PdfBookmarkItem[] {
        return [...this.bookmarks];
    }

    toggleSidebar(): boolean {
        const sidebar = this.deps.getSidebarElement();
        if (!sidebar) return false;
        const isCollapsed = sidebar.classList.toggle('collapsed');
        sidebar.style.width = isCollapsed ? '0px' : 'var(--sidebar-width)';
        sidebar.style.minWidth = isCollapsed ? '0px' : 'var(--sidebar-width)';
        this.deps.onSidebarStateChange?.(isCollapsed);
        return isCollapsed;
    }

    clear(): void {
        this.pageCount = 0;
        this.currentPage = 0;
        this.bookmarks = [];
        this.renderCurrentView();
    }

    private renderCurrentView(): void {
        const container = this.deps.getContainer();
        if (!container) return;

        if (this.currentTab === 'thumbnails') {
            this.renderThumbnailsView();
        } else if (this.currentTab === 'bookmarks') {
            this.renderBookmarksView();
        } else {
            this.renderOutlineView();
        }
    }

    private renderThumbnailsView(): void {
        const container = this.deps.getContainer();
        if (!container) return;

        if (this.pageCount <= 0) {
            container.innerHTML = `
                <div class="sidebar-empty">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 576 512" width="32" height="28" fill="currentColor" style="opacity:0.3">
                        <path d="M160 80H512c8.8 0 16 7.2 16 16V320c0 8.8-7.2 16-16 16H490.8L388.1 178.9c-4.4-6.8-12-10.9-20.1-10.9s-15.7 4.1-20.1 10.9l-52.2 79.8-12.4-16.9c-4.5-6.2-11.7-9.8-19.4-9.8s-14.9 3.6-19.4 9.8L175.6 336H160c-8.8 0-16-7.2-16-16V96c0-8.8 7.2-16 16-16zM96 96V320c0 35.3 28.7 64 64 64H512c35.3 0 64-28.7 64-64V96c0-35.3-28.7-64-64-64H160c-35.3 0-64 28.7-64 64z"/>
                    </svg>
                    <p>Open a document to see thumbnails</p>
                </div>
            `;
            return;
        }

        container.innerHTML = '';
        const listWrapper = document.createElement('div');
        listWrapper.className = 'pdf-thumbnails-list';

        for (let i = 0; i < this.pageCount; i++) {
            const item = document.createElement('div');
            item.className = `thumbnail-item ${i === this.currentPage ? 'active' : ''}`;
            item.setAttribute('data-page-index', String(i));
            item.title = `Page ${i + 1}`;

            const previewBox = document.createElement('div');
            previewBox.className = 'thumbnail-preview-box';

            const pageNum = document.createElement('span');
            pageNum.className = 'thumbnail-page-number';
            pageNum.textContent = String(i + 1);
            previewBox.appendChild(pageNum);

            const label = document.createElement('div');
            label.className = 'thumbnail-label';
            label.textContent = `Page ${i + 1}`;

            item.appendChild(previewBox);
            item.appendChild(label);

            item.addEventListener('click', () => {
                void this.deps.goToPage(i);
            });

            listWrapper.appendChild(item);
        }

        container.appendChild(listWrapper);
        this.scrollActiveThumbnailIntoView();
    }

    private updateActiveThumbnail(): void {
        const container = this.deps.getContainer();
        if (!container) return;

        const items = container.querySelectorAll('.thumbnail-item');
        items.forEach((item) => {
            const idx = Number(item.getAttribute('data-page-index'));
            if (idx === this.currentPage) {
                item.classList.add('active');
            } else {
                item.classList.remove('active');
            }
        });
        this.scrollActiveThumbnailIntoView();
    }

    private scrollActiveThumbnailIntoView(): void {
        const container = this.deps.getContainer();
        if (!container) return;
        const activeItem = container.querySelector('.thumbnail-item.active') as HTMLElement | null;
        if (activeItem && typeof activeItem.scrollIntoView === 'function') {
            activeItem.scrollIntoView({ block: 'nearest' });
        }
    }

    private renderBookmarksView(): void {
        const container = this.deps.getContainer();
        if (!container) return;

        container.innerHTML = '';
        const wrapper = document.createElement('div');
        wrapper.className = 'bookmarks-view-wrapper';

        // Add Bookmark Action Bar
        const actionBar = document.createElement('div');
        actionBar.className = 'bookmarks-action-bar';
        const addBtn = document.createElement('button');
        addBtn.className = 'outline-btn compact';
        addBtn.textContent = `+ Bookmark Page ${this.currentPage + 1}`;
        addBtn.addEventListener('click', () => {
            this.addBookmark(this.currentPage);
        });
        actionBar.appendChild(addBtn);
        wrapper.appendChild(actionBar);

        if (this.bookmarks.length === 0) {
            const emptyMsg = document.createElement('div');
            emptyMsg.className = 'sidebar-empty';
            emptyMsg.innerHTML = '<p>No bookmarks saved for this document</p>';
            wrapper.appendChild(emptyMsg);
        } else {
            const list = document.createElement('div');
            list.className = 'bookmarks-list';

            this.bookmarks.forEach((bm) => {
                const bmItem = document.createElement('div');
                bmItem.className = 'bookmark-item';

                const titleSpan = document.createElement('span');
                titleSpan.className = 'bookmark-title';
                titleSpan.textContent = bm.title;
                titleSpan.addEventListener('click', () => {
                    void this.deps.goToPage(bm.pageIndex);
                });

                const delBtn = document.createElement('button');
                delBtn.className = 'bookmark-delete-btn';
                delBtn.textContent = '×';
                delBtn.title = 'Remove bookmark';
                delBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.removeBookmark(bm.pageIndex);
                });

                bmItem.appendChild(titleSpan);
                bmItem.appendChild(delBtn);
                list.appendChild(bmItem);
            });

            wrapper.appendChild(list);
        }

        container.appendChild(wrapper);
    }

    private renderOutlineView(): void {
        const container = this.deps.getContainer();
        if (!container) return;
        container.innerHTML = `
            <div class="sidebar-empty">
                <p>No document outline available</p>
            </div>
        `;
    }
}

export function createPdfSidebarController(deps: PdfSidebarDeps): PdfSidebarController {
    return new PdfSidebarController(deps);
}

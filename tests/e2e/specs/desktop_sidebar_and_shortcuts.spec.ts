const path = require('node:path');
const helpers = require('../helpers/app');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const FIXTURE_PATH = path.join(REPO_ROOT, 'tests', 'e2e', 'fixtures', 'multipage.pdf');

describe('Desktop Sidebar Navigation & Shortcuts Suite', () => {
    before(async () => {
        await helpers.waitForApp();
        await helpers.loadFixturePdf(FIXTURE_PATH);
        await browser.pause(400);
    });

    it('1. 文档打开后自动加载全部页面缩略图并高亮首页', async () => {
        const thumbnails = await browser.execute(() => {
            const container = document.getElementById('pdf-thumbnails-container');
            const items = container?.querySelectorAll('.thumbnail-item') || [];
            return {
                count: items.length,
                firstActive: items[0]?.classList.contains('active'),
                secondActive: items[1]?.classList.contains('active'),
            };
        });

        console.log('[E2E Sidebar Thumbnails]:', JSON.stringify(thumbnails, null, 2));
        expect(thumbnails.count).toBe(4);
        expect(thumbnails.firstActive).toBe(true);
        expect(thumbnails.secondActive).toBe(false);
    });

    it('2. 点击第 3 页缩略图能精准跳转且更新高亮', async () => {
        const jumpResult = await browser.executeAsync((done: (res: any) => void) => {
            const container = document.getElementById('pdf-thumbnails-container');
            const items = container?.querySelectorAll('.thumbnail-item');
            if (!items || items.length < 3) {
                done({ error: 'Not enough thumbnails' });
                return;
            }
            // 点击第 3 页 (index 2)
            (items[2] as HTMLElement).click();

            setTimeout(() => {
                const pageInput = document.getElementById('pdf-current-page-input') as HTMLInputElement | null;
                const updatedItems = container.querySelectorAll('.thumbnail-item');
                done({
                    currentPageInput: pageInput?.value,
                    page3Active: updatedItems[2]?.classList.contains('active'),
                    page1Active: updatedItems[0]?.classList.contains('active'),
                });
            }, 500);
        });

        console.log('[E2E Jump by Thumbnail]:', JSON.stringify(jumpResult, null, 2));
        expect(jumpResult.currentPageInput).toBe('3');
        expect(jumpResult.page3Active).toBe(true);
        expect(jumpResult.page1Active).toBe(false);
    });

    it('3. 侧边栏折叠/展开双按钮切换正常', async () => {
        const toggleResult = await browser.executeAsync((done: (res: any) => void) => {
            const sidebar = document.getElementById('pdf-sidebar-left');
            const topBtn = document.getElementById('pdf-sidebar-toggle-top-btn');
            const bottomBtn = document.getElementById('pdf-sidebar-toggle-btn');
            const api = (window as any).getPdfViewerAPI?.();

            const debugInfo: any = {
                hasSidebar: !!sidebar,
                hasTopBtn: !!topBtn,
                hasBottomBtn: !!bottomBtn,
                hasApi: !!api,
                hasController: !!api?.getSidebarController?.(),
            };

            if (!sidebar || !topBtn || !bottomBtn) {
                done({ error: 'Elements not found', debugInfo });
                return;
            }

            // 1. 点击顶部按钮折叠
            topBtn.click();
            debugInfo.collapsedAfterTopBtn = sidebar.classList.contains('collapsed');

            // 2. 点击底部按钮展开
            bottomBtn.click();
            debugInfo.collapsedAfterBottomBtn = sidebar.classList.contains('collapsed');

            done(debugInfo);
        });

        console.log('[E2E Toggle Sidebar Debug]:', JSON.stringify(toggleResult, null, 2));
        expect(toggleResult.collapsedAfterTopBtn).toBe(true);
        expect(toggleResult.collapsedAfterBottomBtn).toBe(false);
    });

    it('4. 书签添加与跳转功能正常', async () => {
        const bookmarkResult = await browser.executeAsync((done: (res: any) => void) => {
            const tabs = document.querySelectorAll('.sidebar-tab');
            const bookmarkTab = Array.from(tabs).find((t) => t.getAttribute('title') === 'Bookmarks') as HTMLElement | null;
            if (!bookmarkTab) {
                done({ error: 'Bookmark tab not found' });
                return;
            }

            // 切换到书签标签
            bookmarkTab.click();

            setTimeout(() => {
                const container = document.getElementById('pdf-thumbnails-container');
                const addBtn = container?.querySelector('.bookmarks-action-bar button') as HTMLElement | null;
                if (!addBtn) {
                    done({ error: 'Add bookmark button not found' });
                    return;
                }
                // 当前页面在 Page 3，添加书签
                addBtn.click();

                const bmItems = container?.querySelectorAll('.bookmark-item') || [];
                done({
                    bookmarkCount: bmItems.length,
                    bookmarkText: bmItems[0]?.querySelector('.bookmark-title')?.textContent,
                });
            }, 300);
        });

        console.log('[E2E Bookmark Operation]:', JSON.stringify(bookmarkResult, null, 2));
        expect(bookmarkResult.bookmarkCount).toBe(1);
        expect(bookmarkResult.bookmarkText).toContain('Page 3');
    });

    it('5. 处于书签标签下翻页时动态更新添加按钮目标，点击书签跳页及删除书签', async () => {
        // 1. 翻页至 Page 1
        await browser.execute(() => {
            const pageInput = document.getElementById('pdf-current-page-input') as HTMLInputElement | null;
            if (pageInput) {
                pageInput.value = '1';
                pageInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
            }
        });

        // 2. 验证处于书签标签下时，添加按钮文案同步更新为 "+ Bookmark Page 1"
        await browser.waitUntil(
            async () => {
                const text = await browser.execute(() => {
                    const btn = document.querySelector('.bookmarks-action-bar button');
                    return btn?.textContent?.trim() ?? '';
                });
                return text === '+ Bookmark Page 1';
            },
            { timeout: 5000, interval: 100, timeoutMsg: 'Add bookmark button text did not update to Page 1' },
        );

        // 3. 点击已存在的 Page 3 书签标题，验证页面精准跳转至 Page 3
        await browser.execute(() => {
            const title = document.querySelector('.bookmark-item .bookmark-title') as HTMLElement | null;
            title?.click();
        });

        await browser.waitUntil(
            async () => {
                const page = await browser.execute(() => {
                    const pageInput = document.getElementById('pdf-current-page-input') as HTMLInputElement | null;
                    return pageInput?.value;
                });
                return page === '3';
            },
            { timeout: 5000, interval: 100, timeoutMsg: 'Clicking bookmark did not navigate back to Page 3' },
        );

        // 4. 点击删除书签按钮 ×
        await browser.execute(() => {
            const delBtn = document.querySelector('.bookmark-item .bookmark-delete-btn') as HTMLElement | null;
            delBtn?.click();
        });

        // 5. 验证书签列表清空并显示空提示
        const emptyState = await browser.execute(() => {
            const items = document.querySelectorAll('.bookmark-item');
            const empty = document.querySelector('.bookmarks-view-wrapper .sidebar-empty');
            return {
                itemCount: items.length,
                hasEmpty: !!empty,
            };
        });
        expect(emptyState.itemCount).toBe(0);
        expect(emptyState.hasEmpty).toBe(true);
    });
});

const path = require('node:path');
const helpers = require('../helpers/app');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const FIXTURE_PATH = path.join(REPO_ROOT, 'tests', 'e2e', 'fixtures', 'multipage.pdf');

describe('Desktop App Interactive Bug Analysis', () => {
    before(async () => {
        await helpers.waitForApp();
        await helpers.loadFixturePdf(FIXTURE_PATH);
    });

    it('1. 分析 Hand Tool（手形平移工具）交互行为', async () => {
        // 先放大到 200% 产生滚动溢出
        await browser.execute(() => {
            const zoomSelect = document.getElementById('pdf-zoom-select') as HTMLSelectElement | null;
            if (zoomSelect) {
                zoomSelect.value = '2.0';
                zoomSelect.dispatchEvent(new Event('change', { bubbles: true }));
            }
        });
        await browser.pause(500);

        // 点击 Hand Tool 按钮。模式经 tool-mode authority 异步生效（ADR-0063），
        // 不得在同一次同步 execute 内点击后立即读态/派发拖拽——与 editor_bugs
        // 的 click + waitUntil 模式保持一致。
        await browser.execute(() => {
            (document.getElementById('pdf-hand-mode-btn') as HTMLElement | null)?.click();
        });
        await browser.waitUntil(
            async () =>
                (await browser.execute(() => {
                    const scroller = document.getElementById('pdf-scroll-container');
                    return scroller ? window.getComputedStyle(scroller).cursor : '';
                })) === 'grab',
            { timeout: 5000, timeoutMsg: 'hand mode failed to activate (cursor never became grab)' },
        );

        // 模拟鼠标在 scroller 内部按下并拖拽 100px。
        // B1 修复（postmortem 2026-11-14-hand-tool-pan-dead-on-real-input）后，
        // 平移由 window capture 阶段 pointerdown 驱动，scroller mousedown 旧路径
        // 已移除；触发方式与 escape_hand_comment_mode_contract CONTRACT 1 的订正一致。
        const handResult = await browser.execute(() => {
            const scroller = document.getElementById('pdf-scroll-container');
            const initialScroll = {
                left: scroller?.scrollLeft ?? 0,
                top: scroller?.scrollTop ?? 0,
                cursor: scroller ? window.getComputedStyle(scroller).cursor : '',
            };

            if (scroller) {
                const rect = scroller.getBoundingClientRect();
                const startX = rect.left + 300;
                const startY = rect.top + 300;
                const pointerInit = (x: number, y: number) => ({
                    bubbles: true,
                    clientX: x,
                    clientY: y,
                    button: 0,
                    pointerId: 1,
                    isPrimary: true,
                });
                scroller.dispatchEvent(new PointerEvent('pointerdown', pointerInit(startX, startY)));
                window.dispatchEvent(new PointerEvent('pointermove', pointerInit(startX - 100, startY - 100)));
                window.dispatchEvent(new PointerEvent('pointerup', pointerInit(startX - 100, startY - 100)));
            }

            const afterScroll = {
                left: scroller?.scrollLeft ?? 0,
                top: scroller?.scrollTop ?? 0,
            };

            return {
                initialScroll,
                afterScroll,
                panned: afterScroll.left !== initialScroll.left || afterScroll.top !== initialScroll.top,
            };
        });

        // 切回 Select 模式
        await browser.execute(() => {
            (document.getElementById('pdf-select-mode-btn') as HTMLElement | null)?.click();
        });

        console.log('[Hand Tool Analysis]:', JSON.stringify(handResult, null, 2));

        if (!handResult.panned) {
            throw new Error(`Hand tool failed to pan scroll container: initial=${JSON.stringify(handResult.initialScroll)}, after=${JSON.stringify(handResult.afterScroll)}`);
        }
    });

    it('2. 分析 ArrowDown / ArrowUp 滚动与翻页冲突行为', async () => {
        // 确保在第 1 页
        await browser.execute(() => {
            const wasm = (window as any).wasmv3;
            wasm?.applyZoomSelection?.(1.5); // 150% 缩放，页面垂直超出视口
        });
        await browser.pause(400);

        const navResult = await browser.execute(() => {
            const scroller = document.getElementById('pdf-scroll-container');
            const pageInput = document.getElementById('pdf-current-page-input') as HTMLInputElement | null;
            if (!scroller || !pageInput) return null;

            scroller.scrollTop = 0;
            const beforePage = pageInput.value;
            const beforeScrollTop = scroller.scrollTop;

            // 聚焦在阅读区，模拟用户按 ArrowDown 期望向下滚动阅读
            window.dispatchEvent(new KeyboardEvent('keydown', {
                key: 'ArrowDown',
                code: 'ArrowDown',
                bubbles: true,
                cancelable: true,
            }));

            return {
                beforePage,
                beforeScrollTop,
                afterPage: pageInput.value,
                afterScrollTop: scroller.scrollTop,
            };
        });

        console.log('[ArrowDown Key Analysis]:', JSON.stringify(navResult, null, 2));

        if (!navResult) throw new Error('DOM elements missing for ArrowDown test');
        if (navResult.afterPage !== '1' || navResult.afterScrollTop <= 0) {
            throw new Error(`Expected ArrowDown to scroll vertically on page 1, but got page=${navResult.afterPage}, scrollTop=${navResult.afterScrollTop}`);
        }
    });

    it('3. 分析保存按钮（Save）是否有用户状态反馈', async () => {
        const saveFeedback = await browser.executeAsync(async (done) => {
            const saveBtn = document.getElementById('pdf-save-btn');
            const pathSpan = document.getElementById('file-path');
            const beforeText = pathSpan?.textContent ?? '';
            saveBtn?.click();
            await new Promise((r) => setTimeout(r, 400));
            const afterText = pathSpan?.textContent ?? '';
            done({
                beforeText,
                afterText,
                hasFeedback: beforeText !== afterText,
            });
        });

        console.log('[Save Button Feedback Analysis]:', JSON.stringify(saveFeedback, null, 2));

        if (!saveFeedback.hasFeedback || saveFeedback.afterText !== 'Document saved.') {
            throw new Error(`Expected Save feedback 'Document saved.', got '${saveFeedback.afterText}'`);
        }
    });

    it('4. 分析文本编辑模式点击段落与光标聚焦', async () => {
        // 恢复 100% 缩放，进入 Add Text 模式
        await browser.execute(() => {
            const wasm = (window as any).wasmv3;
            wasm?.applyZoomSelection?.(1.0);
            document.getElementById('pdf-add-text-btn')?.click();
        });
        await browser.pause(500);

        const editResult = await browser.execute(() => {
            const paragraphs = Array.from(document.querySelectorAll<HTMLElement>('[data-paragraph-id]'));
            if (paragraphs.length === 0) {
                return { hasParagraphs: false, count: 0 };
            }

            const targetP = paragraphs[0];
            const pRect = targetP.getBoundingClientRect();
            const clickX = pRect.left + 20;
            const clickY = pRect.top + pRect.height / 2;

            // 模拟点击段落文字
            targetP.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: clickX, clientY: clickY, button: 0 }));
            targetP.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: clickX, clientY: clickY, button: 0 }));
            targetP.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: clickX, clientY: clickY, button: 0 }));
            targetP.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: clickX, clientY: clickY, button: 0 }));

            const ta = document.getElementById('pdf-editor-textarea-vector') as HTMLTextAreaElement | null
                ?? document.querySelector('textarea[data-pdf-editor-textarea]') as HTMLTextAreaElement | null;

            return {
                hasParagraphs: true,
                count: paragraphs.length,
                paragraphId: targetP.dataset.paragraphId,
                textareaFound: !!ta,
                textareaValue: ta?.value,
                textareaFocused: document.activeElement === ta,
            };
        });

        console.log('[Text Edit Click Analysis]:', JSON.stringify(editResult, null, 2));

        // 恢复 Select 模式
        await browser.execute(() => {
            document.getElementById('pdf-select-mode-btn')?.click();
        });
        await browser.pause(200);
    });

    it('5. 分析页面跳转越界与非法输入保护', async () => {
        const jumpResult = await browser.execute(() => {
            const pageInput = document.getElementById('pdf-current-page-input') as HTMLInputElement | null;
            if (!pageInput) return null;

            const results: Record<string, string> = {};

            // 测试 1：输入非法负数 "-1"
            pageInput.value = '-1';
            pageInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
            results.afterNegative = pageInput.value;

            // 测试 2：输入非数字字符 "abc"
            pageInput.value = 'abc';
            pageInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
            results.afterNaN = pageInput.value;

            // 测试 3：输入超大页码 "999"（总页数 4）
            pageInput.value = '999';
            pageInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
            results.afterOverflow = pageInput.value;

            return results;
        });

        console.log('[Page Input Validation Analysis]:', JSON.stringify(jumpResult, null, 2));
    });
});

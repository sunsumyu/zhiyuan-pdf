/**
 * Editor interaction regression suite (ADR-0050 / Bug 1 & Bug 2)
 *
 * Bug 1: clicking blank area exits editor and preserves edits.
 * Bug 2: caret on first click lands at click position.
 */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const editorBugsPath = require('node:path') as typeof import('node:path');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const editorBugsHelpers = require('../helpers/app') as typeof import('../helpers/app');

const editorBugsRepoRoot = editorBugsPath.resolve(__dirname, '..', '..', '..');
const editorBugsFixturePath = editorBugsPath.join(
    editorBugsRepoRoot,
    'tests',
    'e2e',
    'fixtures',
    'multipage.pdf',
);

/**
 * Trigger pointerdown / mousedown / mouseup / click at the given viewport coordinates.
 */
async function clickAtViewportPoint(x: number, y: number): Promise<void> {
    await browser.execute(
        (cx: number, cy: number) => {
            const target = document.elementFromPoint(cx, cy) as HTMLElement | null;
            if (!target) return;
            const init = { bubbles: true, cancelable: true, clientX: cx, clientY: cy, button: 0 };
            target.dispatchEvent(new PointerEvent('pointerdown', { ...init, pointerType: 'mouse' }));
            target.dispatchEvent(new MouseEvent('mousedown', init));
            target.dispatchEvent(new MouseEvent('mouseup', init));
            target.dispatchEvent(new MouseEvent('click', init));
        },
        x,
        y,
    );
}

async function getParagraphCenterPoint(): Promise<{ x: number; y: number } | null> {
    return (await browser.execute(() => {
        const p = document.querySelector<HTMLElement>('[data-paragraph-id]');
        if (!p) return null;
        const rect = p.getBoundingClientRect();
        return {
            x: Math.round(rect.left + rect.width / 2),
            y: Math.round(rect.top + rect.height / 2),
        };
    })) as { x: number; y: number } | null;
}

async function getBlankPoint(): Promise<{ x: number; y: number } | null> {
    return (await browser.execute(() => {
        // 首选：当前激活段落正下方 100px 处的页面白底空白区域
        const shell = document.getElementById('pdf-editor-shell-vector');
        if (shell && shell.style.display !== 'none') {
            const rect = shell.getBoundingClientRect();
            const candidateY = rect.bottom + 80;
            if (candidateY < window.innerHeight - 50) {
                return {
                    x: Math.round(rect.left + 50),
                    y: Math.round(candidateY),
                };
            }
        }
        // 备选：页面右侧空白边距
        const page = document.getElementById('pdf-page-container');
        if (page) {
            const rect = page.getBoundingClientRect();
            return {
                x: Math.round(rect.right - 20),
                y: Math.round(rect.top + 50),
            };
        }
        const scroller = document.getElementById('pdf-scroll-container');
        if (!scroller) return null;
        const rect = scroller.getBoundingClientRect();
        return {
            x: Math.round(rect.left + 50),
            y: Math.round(rect.top + 80),
        };
    })) as { x: number; y: number } | null;
}

async function readActiveTextarea(): Promise<{ value: string; selectionStart: number } | null> {
    return (await browser.execute(() => {
        const ta = (document.getElementById('pdf-editor-textarea-vector') as HTMLTextAreaElement | null)
            ?? (document.querySelector('textarea[data-pdf-editor-textarea]') as HTMLTextAreaElement | null)
            ?? (document.querySelector('.pdf-editor-textarea') as HTMLTextAreaElement | null)
            ?? (document.querySelector('textarea:focus') as HTMLTextAreaElement | null);
        if (!ta) return null;
        return { value: ta.value, selectionStart: ta.selectionStart };
    })) as { value: string; selectionStart: number } | null;
}

describe('Editor interaction bugs', () => {
    before(async () => {
        await editorBugsHelpers.waitForApp();
        await editorBugsHelpers.loadFixturePdf(editorBugsFixturePath);

        // 进入文本编辑模式使段落高亮与可编辑层生效
        await browser.execute(() => {
            const addTextBtn = document.getElementById('pdf-add-text-btn');
            addTextBtn?.click();
        });
        await browser.pause(400);
    });

    it('Bug 1: clicking blank area exits editor and preserves edits', async () => {
        const pPoint = await getParagraphCenterPoint();
        if (!pPoint) throw new Error('No paragraph found for Bug 1 test');
        await clickAtViewportPoint(pPoint.x, pPoint.y);
        await browser.pause(400);

        // 输入测试文本
        await browser.execute(() => {
            const ta = (document.getElementById('pdf-editor-textarea-vector') as HTMLTextAreaElement | null)
                ?? (document.querySelector('textarea[data-pdf-editor-textarea]') as HTMLTextAreaElement | null);
            if (!ta) throw new Error('editor textarea not focused after click');
            ta.value = `${ta.value}__E2E_INSERT__`;
            ta.dispatchEvent(new Event('input', { bubbles: true }));
        });

        // 点击空白处退出编辑模式
        const bPoint = await getBlankPoint();
        if (!bPoint) throw new Error('No blank point found for Bug 1 test');
        await clickAtViewportPoint(bPoint.x, bPoint.y);
        await browser.pause(400);

        // 编辑器应已退出（textarea 移除或隐藏）
        const stillOpen = (await browser.execute(() => {
            const shell = document.getElementById('pdf-editor-shell-vector');
            const ta = document.getElementById('pdf-editor-textarea-vector') ?? document.querySelector('textarea[data-pdf-editor-textarea]');
            if (!ta && !shell) return false;
            if (shell && getComputedStyle(shell).display === 'none') return false;
            if (!ta) return false;
            return getComputedStyle(ta).display !== 'none';
        })) as boolean;
        if (stillOpen) throw new Error('editor still open after blank click — Bug 1 regressed');

        // 重新点击段落看 textarea 初始值是否保留了输入
        await clickAtViewportPoint(pPoint.x, pPoint.y);
        await browser.pause(400);
        const ta = await readActiveTextarea();
        if (!ta) throw new Error('cannot reopen paragraph editor for verification');
        if (!ta.value.includes('__E2E_INSERT__')) {
            throw new Error(`edits not preserved across blank-click exit: textarea value="${ta.value}"`);
        }
    });

    it('Bug 2: caret on first click lands at click position', async () => {
        // 先点击空白退出可能存留的编辑
        const bPoint = await getBlankPoint();
        if (bPoint) await clickAtViewportPoint(bPoint.x, bPoint.y);
        await browser.pause(300);

        const pPoint = await getParagraphCenterPoint();
        if (!pPoint) throw new Error('No paragraph found for Bug 2 test');

        // 偏移段落起始 50px 处点击
        const targetX = await browser.execute(() => {
            const p = document.querySelector<HTMLElement>('[data-paragraph-id]');
            if (!p) return 0;
            return Math.round(p.getBoundingClientRect().left + 50);
        });
        await clickAtViewportPoint(targetX, pPoint.y);

        // 等异步 caret 矫正稳定，光标应落在合理位置 (selectionStart > 0)
        await browser.waitUntil(
            async () => {
                const ta = await readActiveTextarea();
                if (!ta) return false;
                return ta.selectionStart > 0;
            },
            {
                timeout: 5000,
                interval: 100,
                timeoutMsg: 'caret never settled at positive index',
            },
        );
    });

    it('Bug 3: undo inside active editor reverts in-block edits without closing editor', async () => {
        // 1. Ensure we have an active editor
        let ta = await readActiveTextarea();
        if (!ta) {
            const pPoint = await getParagraphCenterPoint();
            if (pPoint) await clickAtViewportPoint(pPoint.x, pPoint.y);
            await browser.waitUntil(async () => !!(await readActiveTextarea()), { timeout: 3000 });
            ta = await readActiveTextarea();
        }
        if (!ta) throw new Error('Active editor textarea not found');

        // 2. Insert new text via input event
        await browser.execute((insertStr: string) => {
            const textarea = (document.getElementById('pdf-editor-textarea-vector') as HTMLTextAreaElement | null)
                ?? document.querySelector('textarea:focus') as HTMLTextAreaElement | null;
            if (!textarea) return;
            textarea.value = textarea.value + insertStr;
            textarea.dispatchEvent(new Event('input', { bubbles: true }));
        }, ' [TEST_UNDO]');

        await browser.waitUntil(
            async () => {
                const current = await readActiveTextarea();
                return current?.value.includes('[TEST_UNDO]');
            },
            { timeout: 3000, timeoutMsg: 'New text was not applied to textarea' },
        );

        // 3. Trigger Undo via api().undo()
        await browser.execute(async () => {
            const api = (window as any).getPdfViewerAPI?.();
            await api?.undo();
        });

        // 4. Verify that editor remains open and the text is reverted
        await browser.waitUntil(
            async () => {
                const state = await browser.execute(() => {
                    const ta = (document.getElementById('pdf-editor-textarea-vector') as HTMLTextAreaElement | null)
                        ?? document.querySelector('textarea:focus') as HTMLTextAreaElement | null;
                    const shell = document.getElementById('pdf-editor-shell-vector');
                    const isOpen = shell ? getComputedStyle(shell).display !== 'none' : false;
                    return {
                        isOpen,
                        value: ta?.value ?? '',
                    };
                });
                return state.isOpen && !state.value.includes('[TEST_UNDO]');
            },
            { timeout: 5000, interval: 100, timeoutMsg: 'In-block undo failed to revert text or prematurely closed editor' },
        );
    });

    it('Bug 4: clicking format toolbar button does NOT close active editor and toggles formatting', async () => {
        // 1. Ensure active editor exists
        let ta = await readActiveTextarea();
        if (!ta) {
            const pPoint = await getParagraphCenterPoint();
            if (pPoint) await clickAtViewportPoint(pPoint.x, pPoint.y);
            await browser.waitUntil(async () => !!(await readActiveTextarea()), { timeout: 3000 });
            ta = await readActiveTextarea();
        }
        if (!ta) throw new Error('Active editor textarea not found');

        // 2. Insert some draft changes so hasSessionChanges is true
        await browser.execute((insertStr: string) => {
            const textarea = (document.getElementById('pdf-editor-textarea-vector') as HTMLTextAreaElement | null)
                ?? (document.querySelector('textarea:focus') as HTMLTextAreaElement | null);
            if (!textarea) return;
            textarea.value = textarea.value + insertStr;
            textarea.dispatchEvent(new Event('input', { bubbles: true }));
        }, ' [TEST_FORMAT]');

        await browser.waitUntil(
            async () => {
                const current = await readActiveTextarea();
                return current?.value.includes('[TEST_FORMAT]');
            },
            { timeout: 3000 },
        );

        // 3. Click the Bold button in #format-toolbar
        await browser.execute(() => {
            const boldBtn = document.getElementById('pdf-format-bold-btn');
            if (boldBtn) {
                boldBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
                boldBtn.click();
            }
        });

        // 4. Verify editor shell remains open (display !== 'none') and format button toggled
        await browser.waitUntil(
            async () => {
                const state = await browser.execute(() => {
                    const shell = document.getElementById('pdf-editor-shell-vector');
                    const boldBtn = document.getElementById('pdf-format-bold-btn');
                    const isOpen = shell ? getComputedStyle(shell).display !== 'none' : false;
                    const isBoldActive = boldBtn ? boldBtn.classList.contains('active') : false;
                    return {
                        isOpen,
                        isBoldActive,
                    };
                });
                return state.isOpen && state.isBoldActive;
            },
            { timeout: 5000, interval: 100, timeoutMsg: 'Clicking format button closed active editor or failed to toggle bold' },
        );
    });

    it('Bug 5: highlight mode is strictly mutually exclusive with select / hand / add-text tools (ADR-0063)', async () => {
        const readMode = async () => (await browser.execute(() => {
            const hl = document.getElementById('pdf-highlight-btn');
            const sel = document.getElementById('pdf-select-mode-btn');
            const hand = document.getElementById('pdf-hand-mode-btn');
            const addText = document.getElementById('pdf-add-text-btn');
            const targets = document.getElementById('pdf-annotation-target-overlay');
            return {
                highlightActive: !!hl?.classList.contains('active'),
                selectActive: !!sel?.classList.contains('active'),
                handActive: !!hand?.classList.contains('active'),
                addTextActive: !!addText?.classList.contains('active'),
                targetsIntercept: targets ? targets.style.pointerEvents === 'auto' : false,
            };
        })) as {
            highlightActive: boolean;
            selectActive: boolean;
            handActive: boolean;
            addTextActive: boolean;
            targetsIntercept: boolean;
        };

        const click = async (id: string) => {
            await browser.execute((btnId: string) => {
                (document.getElementById(btnId) as HTMLElement | null)?.click();
            }, id);
        };

        // 1. Highlight on → Select must turn OFF visually and behaviourally
        await click('pdf-highlight-btn');
        await browser.waitUntil(
            async () => {
                const m = await readMode();
                return m.highlightActive && !m.selectActive && !m.handActive && !m.addTextActive && m.targetsIntercept;
            },
            { timeout: 5000, timeoutMsg: 'highlight on failed to deactivate select button' }
        );

        // 2. Select click → Highlight must turn OFF and Select turns ON
        await click('pdf-select-mode-btn');
        await browser.waitUntil(
            async () => {
                const m = await readMode();
                return !m.highlightActive && m.selectActive && !m.handActive && !m.addTextActive && !m.targetsIntercept;
            },
            { timeout: 5000, timeoutMsg: 'Select tool failed to activate or left highlight intercepting' }
        );

        // 3. Hand click → Select turns OFF, Hand turns ON
        await click('pdf-hand-mode-btn');
        await browser.waitUntil(
            async () => {
                const m = await readMode();
                return !m.highlightActive && !m.selectActive && m.handActive && !m.addTextActive;
            },
            { timeout: 5000, timeoutMsg: 'Hand tool failed to activate or left select button active' }
        );

        // 4. Add Text click → Hand turns OFF, Add Text turns ON
        await click('pdf-add-text-btn');
        await browser.waitUntil(
            async () => {
                const m = await readMode();
                return !m.highlightActive && !m.selectActive && !m.handActive && m.addTextActive;
            },
            { timeout: 5000, timeoutMsg: 'Add text failed to activate or left other tools active' }
        );

        // 5. Select click → Add Text turns OFF, Select turns ON
        await click('pdf-select-mode-btn');
        await browser.waitUntil(
            async () => {
                const m = await readMode();
                return !m.highlightActive && m.selectActive && !m.handActive && !m.addTextActive;
            },
            { timeout: 5000, timeoutMsg: 'Return to select tool failed' }
        );
    });

    it('Bug 6: Hand tool shields #pdf-text-layer from selection capture and Escape resets any active tool mode back to Select', async () => {
        // 1. Switch to Hand tool
        await browser.execute(() => {
            (document.getElementById('pdf-hand-mode-btn') as HTMLElement | null)?.click();
        });

        await browser.waitUntil(
            async () => {
                return (await browser.execute(() => {
                    const handBtn = document.getElementById('pdf-hand-mode-btn');
                    const scroller = document.getElementById('pdf-scroll-container');
                    const textLayer = document.getElementById('pdf-text-layer');
                    return (
                        !!handBtn?.classList.contains('active') &&
                        scroller?.style.cursor === 'grab' &&
                        textLayer?.style.pointerEvents === 'none'
                    );
                })) as boolean;
            },
            { timeout: 5000, timeoutMsg: 'Hand tool did not shield #pdf-text-layer or set grab cursor' },
        );

        // 2. Press Escape -> should reset Hand tool back to Select mode and restore #pdf-text-layer pointer-events: auto
        await browser.execute(() => {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        });

        await browser.waitUntil(
            async () => {
                return (await browser.execute(() => {
                    const selectBtn = document.getElementById('pdf-select-mode-btn');
                    const handBtn = document.getElementById('pdf-hand-mode-btn');
                    const scroller = document.getElementById('pdf-scroll-container');
                    const textLayer = document.getElementById('pdf-text-layer');
                    return (
                        !!selectBtn?.classList.contains('active') &&
                        !handBtn?.classList.contains('active') &&
                        scroller?.style.cursor === '' &&
                        textLayer?.style.pointerEvents === 'auto'
                    );
                })) as boolean;
            },
            { timeout: 5000, timeoutMsg: 'Escape failed to reset Hand tool back to Select mode' },
        );

        // 3. Switch to Highlight mode and press Escape -> should reset Highlight mode back to Select mode
        await browser.execute(() => {
            (document.getElementById('pdf-highlight-btn') as HTMLElement | null)?.click();
        });

        await browser.waitUntil(
            async () => {
                return (await browser.execute(() => {
                    const hlBtn = document.getElementById('pdf-highlight-btn');
                    const targets = document.getElementById('pdf-annotation-target-overlay');
                    return !!hlBtn?.classList.contains('active') && targets?.style.pointerEvents === 'auto';
                })) as boolean;
            },
            { timeout: 5000, timeoutMsg: 'Highlight mode failed to activate before Escape test' },
        );

        await browser.execute(() => {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        });

        await browser.waitUntil(
            async () => {
                return (await browser.execute(() => {
                    const selectBtn = document.getElementById('pdf-select-mode-btn');
                    const hlBtn = document.getElementById('pdf-highlight-btn');
                    const targets = document.getElementById('pdf-annotation-target-overlay');
                    return (
                        !!selectBtn?.classList.contains('active') &&
                        !hlBtn?.classList.contains('active') &&
                        targets?.style.pointerEvents === 'none'
                    );
                })) as boolean;
            },
            { timeout: 5000, timeoutMsg: 'Escape failed to exit Highlight mode back to Select mode' },
        );
    });

    it('Bug 7: clicking #pdf-scroll-container outside page commits active block and keeps text-edit mode intact', async () => {
        // 1. Re-enter Add Text mode
        await browser.execute(() => {
            const addTextBtn = document.getElementById('pdf-add-text-btn');
            if (!addTextBtn?.classList.contains('active')) {
                addTextBtn?.click();
            }
        });
        await browser.pause(300);

        // 2. Click a paragraph to open the active editor block
        const pPoint = await getParagraphCenterPoint();
        if (!pPoint) throw new Error('No paragraph found for Bug 7 test');
        await clickAtViewportPoint(pPoint.x, pPoint.y);

        await browser.waitUntil(
            async () => !!(await readActiveTextarea()),
            { timeout: 3000, timeoutMsg: 'Editor did not open on paragraph click in Bug 7' },
        );

        // 3. Edit text inside the block
        await browser.execute(() => {
            const ta = document.getElementById('pdf-editor-textarea-vector') as HTMLTextAreaElement | null;
            if (!ta) return;
            ta.value = `${ta.value} [OUTSIDE_COMMIT]`;
            ta.dispatchEvent(new Event('input', { bubbles: true }));
        });

        // 4. Dispatch pointerdown on #pdf-scroll-container (outside #pdf-page-container)
        await browser.execute(() => {
            const scroller = document.getElementById('pdf-scroll-container');
            scroller?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
        });

        // 5. Verify editor shell closes, Add Text mode stays active, and reopening the block shows committed text
        await browser.waitUntil(
            async () => {
                return (await browser.execute(() => {
                    const shell = document.getElementById('pdf-editor-shell-vector');
                    const addTextBtn = document.getElementById('pdf-add-text-btn');
                    const shellClosed = !shell || getComputedStyle(shell).display === 'none';
                    return shellClosed && !!addTextBtn?.classList.contains('active');
                })) as boolean;
            },
            { timeout: 5000, timeoutMsg: 'Outside pointerdown on #pdf-scroll-container failed to commit/close editor or deactivated Add Text mode' },
        );

        // 6. Re-open paragraph to confirm edit was committed
        await clickAtViewportPoint(pPoint.x, pPoint.y);
        await browser.waitUntil(
            async () => {
                const ta = await readActiveTextarea();
                return !!ta?.value.includes('[OUTSIDE_COMMIT]');
            },
            { timeout: 5000, timeoutMsg: 'Outside click on #pdf-scroll-container did not preserve committed text' },
        );
    });
});

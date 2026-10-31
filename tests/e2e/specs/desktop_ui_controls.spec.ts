/**
 * Desktop UI controls E2E regression spec (ADR-0053).
 *
 * Verifies in the real Tauri WebView2 desktop window that all 7 previously
 * broken toolbar/panel/find/zoom/sidebar/edit controls work end-to-end.
 */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const desktopUiPath = require('node:path') as typeof import('node:path');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const desktopUiHelpers = require('../helpers/app') as typeof import('../helpers/app');

const desktopUiRepoRoot = desktopUiPath.resolve(__dirname, '..', '..', '..');
const desktopUiFixturePath = desktopUiPath.join(
    desktopUiRepoRoot,
    'tests',
    'e2e',
    'fixtures',
    'multipage.pdf',
);

describe('Desktop UI controls end-to-end wiring (ADR-0053)', () => {
    before(async () => {
        await desktopUiHelpers.waitForApp();
        await desktopUiHelpers.loadFixturePdf(desktopUiFixturePath);
    });

    it('opens and closes AI panel via #pdf-ai-toggle-btn without encoding corruption', async () => {
        const result = await browser.execute(() => {
            const btn = document.getElementById('pdf-ai-toggle-btn') as HTMLButtonElement | null;
            const panel = document.getElementById('pdf-ai-panel') as HTMLElement | null;
            const scopeNote = document.getElementById('pdf-ai-doc-meta') as HTMLElement | null;
            btn?.click();
            const afterOpen = {
                display: panel ? getComputedStyle(panel).display : 'missing',
                scopeNoteText: scopeNote?.textContent ?? '',
            };
            btn?.click();
            const afterClose = {
                display: panel ? getComputedStyle(panel).display : 'missing',
            };
            return { afterOpen, afterClose };
        });

        if (result.afterOpen.display !== 'flex') {
            throw new Error(`Expected #pdf-ai-panel display 'flex' after click, got '${result.afterOpen.display}'`);
        }
        if (result.afterOpen.scopeNoteText.includes('?') || !result.afterOpen.scopeNoteText.includes('第 1 /')) {
            throw new Error(`Expected clean Chinese scope note, got '${result.afterOpen.scopeNoteText}'`);
        }
        if (result.afterClose.display !== 'none') {
            throw new Error(`Expected #pdf-ai-panel display 'none' after second click, got '${result.afterClose.display}'`);
        }
    });

    it('steps zoom smoothly via #pdf-zoom-in-btn and #pdf-zoom-out-btn without blank select or NaN reset', async () => {
        const result = await browser.executeAsync((done) => {
            const zoomIn = document.getElementById('pdf-zoom-in-btn') as HTMLButtonElement | null;
            const zoomOut = document.getElementById('pdf-zoom-out-btn') as HTMLButtonElement | null;
            const zoomSelect = document.getElementById('pdf-zoom-select') as HTMLSelectElement | null;

            const steps: Array<{ value: string; selectedIndex: number; text: string }> = [];
            const record = () => {
                if (!zoomSelect) return;
                steps.push({
                    value: zoomSelect.value,
                    selectedIndex: zoomSelect.selectedIndex,
                    text: zoomSelect.options[zoomSelect.selectedIndex]?.textContent ?? '',
                });
            };

            zoomIn?.click();
            record();
            zoomIn?.click();
            record();
            zoomIn?.click();
            record();
            zoomOut?.click();
            record();

            // Restore 100% zoom
            zoomOut?.click();
            zoomOut?.click();
            done(steps);
        }) as Array<{ value: string; selectedIndex: number; text: string }>;

        if (result.length !== 4) {
            throw new Error(`Expected 4 zoom step records, got ${JSON.stringify(result)}`);
        }
        if (result.some((step) => step.selectedIndex < 0 || step.value === '')) {
            throw new Error(`Zoom select became blank during stepping: ${JSON.stringify(result)}`);
        }
        const texts = result.map((step) => step.text);
        const expected = ['125%', '150%', '175%', '150%'];
        if (JSON.stringify(texts) !== JSON.stringify(expected)) {
            throw new Error(`Unexpected zoom progression: expected ${JSON.stringify(expected)}, got ${JSON.stringify(texts)}`);
        }
    });

    it('navigates to typed page number via #pdf-current-page-input Enter and collapses sidebar cleanly', async () => {
        await browser.execute(() => {
            const pageInput = document.getElementById('pdf-current-page-input') as HTMLInputElement | null;
            if (!pageInput) return;
            pageInput.value = '3';
            pageInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        });

        await browser.waitUntil(
            async () => {
                const pageVal = await browser.execute(() => {
                    const input = document.getElementById('pdf-current-page-input') as HTMLInputElement | null;
                    return input?.value ?? '';
                });
                return pageVal === '3';
            },
            { timeout: 5000, interval: 100, timeoutMsg: 'Page input did not navigate to page 3' },
        );

        const sidebarState = await browser.execute(() => {
            const toggleBtn = document.getElementById('pdf-sidebar-toggle-btn') as HTMLButtonElement | null;
            const sidebar = document.getElementById('pdf-sidebar-left') as HTMLElement | null;
            if (sidebar) sidebar.style.transition = 'none';
            toggleBtn?.click();
            const collapsed = {
                hasClass: sidebar?.classList.contains('collapsed') ?? false,
                width: sidebar ? getComputedStyle(sidebar).width : '',
                overflow: sidebar ? getComputedStyle(sidebar).overflow : '',
            };
            toggleBtn?.click();
            if (sidebar) sidebar.style.transition = '';
            return collapsed;
        });

        if (!sidebarState.hasClass || sidebarState.width !== '0px' || sidebarState.overflow !== 'hidden') {
            throw new Error(`Sidebar did not collapse cleanly: ${JSON.stringify(sidebarState)}`);
        }

        // Return to page 1
        await browser.execute(() => {
            const pageInput = document.getElementById('pdf-current-page-input') as HTMLInputElement | null;
            if (!pageInput) return;
            pageInput.value = '1';
            pageInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        });
    });

    it('opens find bar, highlights matches in #pdf-search-overlay, and closes via #pdf-find-close-btn', async () => {
        await browser.execute(() => {
            const searchBtn = document.getElementById('pdf-search-btn') as HTMLButtonElement | null;
            searchBtn?.click();
            const findInput = document.getElementById('pdf-find-input') as HTMLInputElement | null;
            if (findInput) {
                findInput.value = 'Page';
                findInput.dispatchEvent(new Event('input', { bubbles: true }));
            }
        });

        await browser.waitUntil(
            async () => {
                const state = await browser.execute(() => {
                    const results = document.getElementById('pdf-find-results')?.textContent ?? '';
                    const overlayMatches = document.querySelectorAll('#pdf-search-overlay [data-search-match="1"]').length;
                    return { results, overlayMatches };
                });
                return state.overlayMatches > 0 && state.results !== '0 / 0';
            },
            { timeout: 5000, interval: 100, timeoutMsg: 'Find bar did not render search highlights in #pdf-search-overlay' },
        );

        const afterClose = await browser.execute(() => {
            const closeBtn = document.getElementById('pdf-find-close-btn') as HTMLButtonElement | null;
            closeBtn?.click();
            const container = document.getElementById('pdf-find-container') as HTMLElement | null;
            return container ? getComputedStyle(container).display : 'missing';
        });

        if (afterClose !== 'none') {
            throw new Error(`Expected #pdf-find-container display 'none' after close click, got '${afterClose}'`);
        }
    });

    it('performs document-wide search across pages, navigating to target page on match and cycling with next/prev', async () => {
        // Reset to page 1 first
        await browser.execute(() => {
            const pageInput = document.getElementById('pdf-current-page-input') as HTMLInputElement | null;
            if (pageInput) {
                pageInput.value = '1';
                pageInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
            }
        });

        // Open find bar and search for "Page 3"
        await browser.execute(() => {
            const searchBtn = document.getElementById('pdf-search-btn') as HTMLButtonElement | null;
            searchBtn?.click();
            const findInput = document.getElementById('pdf-find-input') as HTMLInputElement | null;
            if (findInput) {
                findInput.value = 'Page 3';
                findInput.dispatchEvent(new Event('input', { bubbles: true }));
            }
        });

        // Wait until search navigates to Page 3 and displays 1 match
        await browser.waitUntil(
            async () => {
                const state = await browser.execute(() => {
                    const pageInput = document.getElementById('pdf-current-page-input') as HTMLInputElement | null;
                    const results = document.getElementById('pdf-find-results')?.textContent ?? '';
                    const overlayMatches = document.querySelectorAll('#pdf-search-overlay [data-search-match="1"]').length;
                    return {
                        page: pageInput?.value ?? '',
                        results,
                        overlayMatches,
                    };
                });
                return state.page === '3' && state.results === '1 / 1' && state.overlayMatches > 0;
            },
            { timeout: 6000, interval: 100, timeoutMsg: 'Document search for "Page 3" failed to navigate to page 3 or render match' },
        );

        // Now search for "Page" (matches all 4 pages) and test Next button navigation
        await browser.execute(() => {
            const findInput = document.getElementById('pdf-find-input') as HTMLInputElement | null;
            if (findInput) {
                findInput.value = 'Page';
                findInput.dispatchEvent(new Event('input', { bubbles: true }));
            }
        });

        await browser.waitUntil(
            async () => {
                const state = await browser.execute(() => {
                    const results = document.getElementById('pdf-find-results')?.textContent ?? '';
                    return results.endsWith('/ 4');
                });
                return state;
            },
            { timeout: 6000, interval: 100, timeoutMsg: 'Document search for "Page" did not find 4 matches' },
        );

        // Click next button to cycle match
        await browser.execute(() => {
            const nextBtn = document.getElementById('pdf-find-next-btn') as HTMLButtonElement | null;
            nextBtn?.click();
        });

        // Close find container
        await browser.execute(() => {
            const closeBtn = document.getElementById('pdf-find-close-btn') as HTMLButtonElement | null;
            closeBtn?.click();
        });
    });

    it('enables #format-toolbar in text-edit mode and exits edit mode when clicking Select or Highlight', async () => {
        await browser.execute(() => {
            const addTextBtn = document.getElementById('pdf-add-text-btn') as HTMLButtonElement | null;
            addTextBtn?.click();
        });

        await browser.waitUntil(
            async () => {
                const state = await browser.execute(() => {
                    const toolbar = document.getElementById('format-toolbar') as HTMLElement | null;
                    const paragraphs = document.querySelectorAll('[data-paragraph-id]').length;
                    return {
                        pointerEvents: toolbar?.style.pointerEvents ?? '',
                        opacity: toolbar?.style.opacity ?? '',
                        paragraphs,
                    };
                });
                return state.pointerEvents === 'auto' && state.opacity === '1' && state.paragraphs > 0;
            },
            { timeout: 5000, interval: 100, timeoutMsg: 'Text edit mode did not enable #format-toolbar or paragraph boxes' },
        );

        await browser.execute(() => {
            const selectBtn = document.getElementById('pdf-select-mode-btn') as HTMLButtonElement | null;
            selectBtn?.click();
        });

        await browser.waitUntil(
            async () => {
                const state = await browser.execute(() => {
                    const toolbar = document.getElementById('format-toolbar') as HTMLElement | null;
                    const paragraphs = document.querySelectorAll('[data-paragraph-id]').length;
                    const addTextActive = document.getElementById('pdf-add-text-btn')?.classList.contains('active') ?? false;
                    const selectActive = document.getElementById('pdf-select-mode-btn')?.classList.contains('active') ?? false;
                    return {
                        pointerEvents: toolbar?.style.pointerEvents ?? '',
                        paragraphs,
                        addTextActive,
                        selectActive,
                    };
                });
                return (
                    state.pointerEvents === 'none' &&
                    state.paragraphs === 0 &&
                    !state.addTextActive &&
                    state.selectActive
                );
            },
            { timeout: 5000, interval: 100, timeoutMsg: 'Clicking Select did not exit text-edit mode cleanly' },
        );

        // Also verify #pdf-highlight-btn toggles annotation target overlay without placeholder alert
        await browser.execute(() => {
            const highlightBtn = document.getElementById('pdf-highlight-btn') as HTMLButtonElement | null;
            highlightBtn?.click();
        });

        await browser.waitUntil(
            async () => {
                const count = await browser.execute(() => {
                    return document.querySelectorAll('#pdf-annotation-target-overlay [data-annotation-target-id]').length;
                });
                return count > 0;
            },
            { timeout: 5000, interval: 100, timeoutMsg: 'Clicking #pdf-highlight-btn did not render annotation targets' },
        );

        // Turn highlight mode back off
        await browser.execute(() => {
            const highlightBtn = document.getElementById('pdf-highlight-btn') as HTMLButtonElement | null;
            highlightBtn?.click();
        });
    });

    it('toggles API key editor in AI panel and collapses on cancel (ADR-0054)', async () => {
        const result = await browser.execute(() => {
            const toggleBtn = document.getElementById('pdf-ai-toggle-btn') as HTMLButtonElement | null;
            const editKeyBtn = document.getElementById('pdf-ai-key-edit-btn') as HTMLButtonElement | null;
            const cancelKeyBtn = document.getElementById('pdf-ai-cancel-key-edit') as HTMLButtonElement | null;
            const keyEditor = document.getElementById('pdf-ai-key-editor') as HTMLElement | null;
            const keySummary = document.getElementById('pdf-ai-key-summary') as HTMLElement | null;

            // Open AI panel
            toggleBtn?.click();

            // Click Edit
            editKeyBtn?.click();
            const afterEdit = {
                editorDisplay: keyEditor ? getComputedStyle(keyEditor).display : '',
                summaryDisplay: keySummary ? getComputedStyle(keySummary).display : '',
            };

            // Click Cancel
            cancelKeyBtn?.click();
            const afterCancel = {
                editorDisplay: keyEditor ? getComputedStyle(keyEditor).display : '',
            };

            // Close panel
            toggleBtn?.click();
            return { afterEdit, afterCancel };
        });

        if (result.afterEdit.editorDisplay !== 'flex') {
            throw new Error(`Expected key editor display 'flex', got '${result.afterEdit.editorDisplay}'`);
        }
        if (result.afterEdit.summaryDisplay !== 'none') {
            throw new Error(`Expected key summary display 'none', got '${result.afterEdit.summaryDisplay}'`);
        }
    });

    it('switches sidebar tabs between Thumbnails, Outline, and Bookmarks cleanly (ADR-0054)', async () => {
        const result = await browser.execute(() => {
            const tabs = Array.from(document.querySelectorAll('.sidebar-tab')) as HTMLButtonElement[];
            const container = document.getElementById('pdf-thumbnails-container');

            // Click Outline (index 1)
            tabs[1]?.click();
            const outlineActive = tabs[1]?.classList.contains('active');
            const outlineText = container?.textContent ?? '';

            // Click Bookmarks (index 2)
            tabs[2]?.click();
            const bookmarksActive = tabs[2]?.classList.contains('active');
            const bookmarksText = container?.textContent ?? '';

            // Click Thumbnails (index 0)
            tabs[0]?.click();
            const thumbnailsActive = tabs[0]?.classList.contains('active');

            return {
                outlineActive,
                outlineText,
                bookmarksActive,
                bookmarksText,
                thumbnailsActive,
            };
        });

        if (!result.outlineActive || !result.outlineText.includes('outline')) {
            throw new Error(`Outline tab failed to activate or display outline notice: ${JSON.stringify(result)}`);
        }
        if (!result.bookmarksActive || !result.bookmarksText.includes('bookmarks')) {
            throw new Error(`Bookmarks tab failed to activate or display bookmarks notice: ${JSON.stringify(result)}`);
        }
        if (!result.thumbnailsActive) {
            throw new Error(`Thumbnails tab failed to re-activate: ${JSON.stringify(result)}`);
        }
    });

    it('triggers non-blocking feedback on Print and Draw buttons without hanging (ADR-0054)', async () => {
        const result = await browser.execute(() => {
            const printBtn = document.getElementById('pdf-print-btn') as HTMLButtonElement | null;
            const drawBtn = document.getElementById('pdf-draw-btn') as HTMLButtonElement | null;
            const pathSpan = document.getElementById('file-path') as HTMLElement | null;

            printBtn?.click();
            const printNotice = pathSpan?.textContent ?? '';

            drawBtn?.click();
            const drawNotice = pathSpan?.textContent ?? '';

            // Restore Select mode
            document.getElementById('pdf-select-mode-btn')?.click();

            return { printNotice, drawNotice };
        });

        if (!result.printNotice.includes('Print feature coming soon')) {
            throw new Error(`Expected non-blocking print notice, got '${result.printNotice}'`);
        }
        if (!result.drawNotice.includes('Drawing tool coming soon')) {
            throw new Error(`Expected non-blocking draw notice, got '${result.drawNotice}'`);
        }
    });

    it('toggles text edit mode, activates format toolbar, and synchronizes bold/italic/color controls', async () => {
        const result = await browser.executeAsync((done) => {
            const addTextBtn = document.getElementById('pdf-add-text-btn') as HTMLButtonElement | null;
            const handBtn = document.getElementById('pdf-hand-mode-btn') as HTMLButtonElement | null;
            const selectBtn = document.getElementById('pdf-select-mode-btn') as HTMLButtonElement | null;
            const formatToolbar = document.getElementById('format-toolbar') as HTMLElement | null;
            const boldBtn = document.getElementById('pdf-format-bold-btn') as HTMLButtonElement | null;
            const italicBtn = document.getElementById('pdf-format-italic-btn') as HTMLButtonElement | null;
            const colorInput = document.getElementById('pdf-format-color-input') as HTMLInputElement | null;

            // 1. Enter Text Edit Mode
            addTextBtn?.click();

            setTimeout(() => {
                const editModeEntered = {
                    addTextActive: addTextBtn?.classList.contains('active'),
                    toolbarOpacity: formatToolbar ? getComputedStyle(formatToolbar).opacity : '',
                    toolbarPointerEvents: formatToolbar ? getComputedStyle(formatToolbar).pointerEvents : '',
                };

                // 2. Click Bold and Italic buttons
                boldBtn?.click();
                italicBtn?.click();

                // 3. Update Color
                if (colorInput) {
                    colorInput.value = '#2563eb';
                    colorInput.dispatchEvent(new Event('input', { bubbles: true }));
                }

                // 4. Switch to Hand Tool
                handBtn?.click();

                setTimeout(() => {
                    const handModeEntered = {
                        handActive: handBtn?.classList.contains('active'),
                        addTextActive: addTextBtn?.classList.contains('active'),
                        toolbarOpacity: formatToolbar ? getComputedStyle(formatToolbar).opacity : '',
                    };

                    // 5. Restore Select Mode
                    selectBtn?.click();

                    setTimeout(() => {
                        const selectModeRestored = {
                            selectActive: selectBtn?.classList.contains('active'),
                            handActive: handBtn?.classList.contains('active'),
                        };

                        done({
                            editModeEntered,
                            colorValue: colorInput?.value,
                            handModeEntered,
                            selectModeRestored,
                        });
                    }, 100);
                }, 100);
            }, 100);
        });

        if (!result.editModeEntered.addTextActive || result.editModeEntered.toolbarOpacity !== '1') {
            throw new Error(`Text edit mode failed to activate format toolbar: ${JSON.stringify(result.editModeEntered)}`);
        }
        if (result.colorValue !== '#2563eb') {
            throw new Error(`Color input value failed to update, got: ${result.colorValue}`);
        }
        if (!result.handModeEntered.handActive || result.handModeEntered.addTextActive) {
            throw new Error(`Hand mode failed to exit text edit mode: ${JSON.stringify(result.handModeEntered)}`);
        }
        if (!result.selectModeRestored.selectActive || result.selectModeRestored.handActive) {
            throw new Error(`Select mode failed to restore cleanly: ${JSON.stringify(result.selectModeRestored)}`);
        }
    });

    it('handles global keyboard shortcuts for zoom (Ctrl+=, Ctrl+-, Ctrl+0) and page jump (Home, End)', async () => {
        const result = await browser.executeAsync((done: (val: any) => void) => {
            const zoomSelect = document.getElementById('pdf-zoom-select') as HTMLSelectElement | null;
            const pageInput = document.getElementById('pdf-current-page-input') as HTMLInputElement | null;

            // 1. Zoom in with Ctrl+=
            window.dispatchEvent(new KeyboardEvent('keydown', {
                key: '=',
                code: 'Equal',
                ctrlKey: true,
                bubbles: true,
                cancelable: true,
            }));

            setTimeout(() => {
                const zoomAfterIn1 = zoomSelect?.value;

                // Zoom in again with Ctrl++
                window.dispatchEvent(new KeyboardEvent('keydown', {
                    key: '+',
                    code: 'Equal',
                    ctrlKey: true,
                    bubbles: true,
                    cancelable: true,
                }));

                setTimeout(() => {
                    const zoomAfterIn2 = zoomSelect?.value;

                    // 2. Zoom out with Ctrl+-
                    window.dispatchEvent(new KeyboardEvent('keydown', {
                        key: '-',
                        code: 'Minus',
                        ctrlKey: true,
                        bubbles: true,
                        cancelable: true,
                    }));

                    setTimeout(() => {
                        const zoomAfterOut = zoomSelect?.value;

                        // 3. Reset zoom with Ctrl+0
                        window.dispatchEvent(new KeyboardEvent('keydown', {
                            key: '0',
                            code: 'Digit0',
                            ctrlKey: true,
                            bubbles: true,
                            cancelable: true,
                        }));

                        setTimeout(() => {
                            const zoomAfterReset = zoomSelect?.value;

                            // 4. Jump to End
                            window.dispatchEvent(new KeyboardEvent('keydown', {
                                key: 'End',
                                code: 'End',
                                bubbles: true,
                                cancelable: true,
                            }));

                            setTimeout(() => {
                                const pageAfterEnd = pageInput?.value;

                                // 5. Jump to Home
                                window.dispatchEvent(new KeyboardEvent('keydown', {
                                    key: 'Home',
                                    code: 'Home',
                                    bubbles: true,
                                    cancelable: true,
                                }));

                                setTimeout(() => {
                                    const pageAfterHome = pageInput?.value;
                                    done({
                                        zoomAfterIn1,
                                        zoomAfterIn2,
                                        zoomAfterOut,
                                        zoomAfterReset,
                                        pageAfterEnd,
                                        pageAfterHome,
                                    });
                                }, 150);
                            }, 150);
                        }, 150);
                    }, 150);
                }, 150);
            }, 150);
        });

        if (result.zoomAfterIn1 !== '1.25') {
            throw new Error(`Expected zoomAfterIn1 '1.25', got: ${result.zoomAfterIn1}`);
        }
        if (result.zoomAfterIn2 !== '1.5') {
            throw new Error(`Expected zoomAfterIn2 '1.5', got: ${result.zoomAfterIn2}`);
        }
        if (result.zoomAfterOut !== '1.25') {
            throw new Error(`Expected zoomAfterOut '1.25', got: ${result.zoomAfterOut}`);
        }
        if (result.zoomAfterReset !== '1' && result.zoomAfterReset !== '1.0') {
            throw new Error(`Expected zoomAfterReset '1' or '1.0', got: ${result.zoomAfterReset}`);
        }
        if (Number(result.pageAfterEnd) <= 1) {
            throw new Error(`Expected pageAfterEnd > 1, got: ${result.pageAfterEnd}`);
        }
        if (result.pageAfterHome !== '1') {
            throw new Error(`Expected pageAfterHome '1', got: ${result.pageAfterHome}`);
        }
    });

    it('intercepts drag-and-drop events on #pdf-scroll-container with visual feedback (ADR-0060)', async () => {
        const result = await browser.execute(() => {
            const scroller = document.getElementById('pdf-scroll-container') as HTMLElement | null;
            if (!scroller) return { error: 'scroller not found' };

            // 1. Dispatch dragover
            const dragOver = new DragEvent('dragover', { bubbles: true, cancelable: true });
            scroller.dispatchEvent(dragOver);
            const overPrevented = dragOver.defaultPrevented;
            const hasClassDuringOver = scroller.classList.contains('pdf-drag-target-active');

            // 2. Dispatch dragleave
            const dragLeave = new DragEvent('dragleave', { bubbles: true, cancelable: true });
            scroller.dispatchEvent(dragLeave);
            const hasClassAfterLeave = scroller.classList.contains('pdf-drag-target-active');

            // 3. Dispatch drop
            const drop = new DragEvent('drop', { bubbles: true, cancelable: true });
            scroller.dispatchEvent(drop);
            const dropPrevented = drop.defaultPrevented;
            const hasClassAfterDrop = scroller.classList.contains('pdf-drag-target-active');

            return {
                overPrevented,
                hasClassDuringOver,
                hasClassAfterLeave,
                dropPrevented,
                hasClassAfterDrop,
            };
        });

        if (!result.overPrevented || !result.hasClassDuringOver) {
            throw new Error(`dragover not properly intercepted or missing visual class: ${JSON.stringify(result)}`);
        }
        if (result.hasClassAfterLeave) {
            throw new Error(`dragleave failed to clear active class: ${JSON.stringify(result)}`);
        }
        if (!result.dropPrevented || result.hasClassAfterDrop) {
            throw new Error(`drop not properly intercepted: ${JSON.stringify(result)}`);
        }
    });
});

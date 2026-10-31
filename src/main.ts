// Icons are inlined as SVG in index.html — no FontAwesome dependency needed.

import { plugin } from './bridge';
import { getPdfViewerAPI } from './bridge/viewer/pdf_viewer_api';
import { invalidateViewportGeometry } from './bridge/viewer/viewport_geometry';
import { setHandToolActive } from './bridge/viewer/pdf_hand_tool';
import { bindPdfDragDrop } from './bridge/viewer/pdf_drag_drop';
import { invoke } from '@tauri-apps/api/core';
// 开发期自验证探针：仅 dev 构建加载（挂 `window.verifyEditorBugs()`，DevTools 可直调）；
// 生产 bundle 中 import.meta.env.DEV 为 false，该分支被整体剔除。
if (import.meta.env.DEV) {
    void import('./dev/verify_editor_bugs');
}

function api() {
    return getPdfViewerAPI();
}

async function init() {
    performance.mark('viewer-init-start');
    console.log('Initializing Sovereignty PDF Viewer...');

    const openBtn = document.getElementById('open-btn');
    const openEmptyStateBtn = document.getElementById('open-empty-state-btn');
    // 不阻塞 UI：plugin.initialize() (含 WASM 加载) 在后台并行进行。
    // 用户点击"打开"时，openPdfFile 内部会自己 await ensureWasmInitialized()。
    performance.mark('plugin-init-start');
    const initPromise = plugin.initialize()
        .then(() => {
            performance.mark('plugin-init-end');
            performance.measure('plugin-initialize', 'plugin-init-start', 'plugin-init-end');
        })
        .catch((err) => {
            console.error('[PDF] Plugin initialization failed (buttons will still work):', err);
        });
    void initPromise;

    // --- Navbar Actions ---

    // 1. Open Button
    const pathSpan = document.getElementById('file-path');
    const hiddenInput = document.getElementById('pdf-hidden-file-input') as HTMLInputElement;

    const handleFileOpen = async (filePath: string) => {
        try {
            invalidateViewportGeometry();
            await api()?.openPdfFile(filePath);
            pathSpan!.textContent = filePath;
        } catch (err) {
            console.error('[PDF] Failed to open file:', filePath, err);
            pathSpan!.textContent = '';
        }
    };

    // 注册高级处理器，替换 index.html 里的 inline fallback
    (window as any).__pdfOpenHandler = async () => {
        if ((window as any).__TAURI_INTERNALS__ || (window as any).__TAURI__) {
            try {
                const selected = await invoke<string | null>('pick_file', {});
                if (selected) {
                    await handleFileOpen(selected);
                }
            } catch (err) {
                console.error('Tauri open failed:', err);
            }
        } else {
            hiddenInput?.click();
        }
        (document.activeElement as HTMLElement | null)?.blur?.();
    };

    openEmptyStateBtn?.addEventListener('click', () => {
        openBtn?.click();
    });

    // 拖拽打开 PDF 文件（支持桌面文件拖入与浏览器环境，防止 WebView2 页面导航）
    bindPdfDragDrop({
        container: document.getElementById('pdf-scroll-container') ?? document.body,
        onFileDropped: async (pathOrUrl, fileName) => {
            await handleFileOpen(pathOrUrl);
            if (fileName && pathSpan && !pathOrUrl.includes(fileName)) {
                pathSpan.textContent = fileName;
            }
        },
    });

    // 消费 inline script 已经选好的文件，或者通过 URL 参数传入的文件
    const urlParams = new URLSearchParams(window.location.search);
    const fileParam = urlParams.get('file');
    const pendingPath = fileParam || (window as any).__pendingPdfPath;
    if (pendingPath) {
        delete (window as any).__pendingPdfPath;
        handleFileOpen(pendingPath);
    }

    hiddenInput?.addEventListener('change', (e) => {
        const file = (e.target as HTMLInputElement).files?.[0];
        if (file) {
            // In browser, we can't get the full path, but we can use URL.createObjectURL
            const url = URL.createObjectURL(file);
            handleFileOpen(url);
            pathSpan!.textContent = file.name;
        }
    });

    // 2. Save Button
    document.getElementById('pdf-save-btn')?.addEventListener('click', async () => {
        await api()?.save();
        const pathSpan = document.getElementById('file-path');
        if (pathSpan) {
            const prev = pathSpan.textContent;
            pathSpan.textContent = 'Document saved.';
            setTimeout(() => {
                if (pathSpan.textContent === 'Document saved.') {
                    pathSpan.textContent = prev;
                }
            }, 2000);
        }
    });

    // 3. Print Button (Non-blocking notification, ADR-0054)
    document.getElementById('pdf-print-btn')?.addEventListener('click', () => {
        const pathSpan = document.getElementById('file-path');
        if (pathSpan) {
            const prev = pathSpan.textContent;
            pathSpan.textContent = 'Print feature coming soon in standalone version.';
            setTimeout(() => {
                if (pathSpan.textContent?.includes('coming soon')) pathSpan.textContent = prev;
            }, 2500);
        }
    });

    // 4. Undo / Redo
    document.getElementById('pdf-undo-btn')?.addEventListener('click', () => api()?.undo());
    document.getElementById('pdf-redo-btn')?.addEventListener('click', () => api()?.redo());

    // 5. Page Navigation
    document.getElementById('pdf-prev-page-btn')?.addEventListener('click', () => {
        void api()?.prevPage();
    });
    document.getElementById('pdf-next-page-btn')?.addEventListener('click', () => {
        void api()?.nextPage();
    });
    const currentPageInput = document.getElementById('pdf-current-page-input') as HTMLInputElement | null;
    const commitPageInputJump = () => {
        if (!currentPageInput) return;
        const parsed = parseInt(currentPageInput.value, 10);
        if (!Number.isFinite(parsed)) {
            void api()?.goToPage(NaN);
            return;
        }
        void api()?.goToPage(parsed - 1);
    };
    currentPageInput?.addEventListener('change', commitPageInputJump);
    currentPageInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            commitPageInputJump();
            currentPageInput.blur();
        }
    });

    // 6. Zoom
    const zoomSelect = document.getElementById('pdf-zoom-select') as HTMLSelectElement;
    zoomSelect?.addEventListener('change', (e) => {
        const val = (e.target as HTMLSelectElement).value;
        void api()?.setZoom(val);
    });

    document.getElementById('pdf-zoom-in-btn')?.addEventListener('click', () => {
        void api()?.stepZoom(0.25);
    });

    document.getElementById('pdf-zoom-out-btn')?.addEventListener('click', () => {
        void api()?.stepZoom(-0.25);
    });

    // 7. Search Toggle
    document.getElementById('pdf-search-btn')?.addEventListener('click', () => {
        api()?.toggleFind();
    });

    // 8. AI Assistant Toggle
    document.getElementById('pdf-ai-toggle-btn')?.addEventListener('click', () => {
        api()?.toggleAiPanel();
    });

    // --- Sub-Toolbar (Editing Tools) ---

    // Select Mode
    document.getElementById('pdf-select-mode-btn')?.addEventListener('click', (e) => {
        document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
        (e.currentTarget as HTMLElement).classList.add('active');
        setHandToolActive(false);
        void api()?.exitTextEditMode();
        void api()?.exitAnnotationMode();
    });

    // Hand Tool
    document.getElementById('pdf-hand-mode-btn')?.addEventListener('click', (e) => {
        document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
        (e.currentTarget as HTMLElement).classList.add('active');
        void api()?.exitTextEditMode();
        void api()?.exitAnnotationMode();
        setHandToolActive(true);
    });

    // Add Text Mode
    document.getElementById('pdf-add-text-btn')?.addEventListener('click', () => {
        setHandToolActive(false);
        void api()?.toggleTextEditMode();
    });

    // Draw (Placeholder)
    document.getElementById('pdf-draw-btn')?.addEventListener('click', (e) => {
        document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
        (e.currentTarget as HTMLElement).classList.add('active');
        setHandToolActive(false);
        void api()?.exitTextEditMode();
        void api()?.exitAnnotationMode();
        const pathSpan = document.getElementById('file-path');
        if (pathSpan) {
            const prev = pathSpan.textContent;
            pathSpan.textContent = 'Drawing tool coming soon.';
            setTimeout(() => {
                if (pathSpan.textContent?.includes('coming soon')) pathSpan.textContent = prev;
            }, 2500);
        }
    });

    // Highlight Annotation Mode
    document.getElementById('pdf-highlight-btn')?.addEventListener('click', () => {
        setHandToolActive(false);
        void api()?.toggleAnnotation();
    });

    // Formatting
    const formatToolbar = document.getElementById('format-toolbar');
    formatToolbar?.addEventListener('mousedown', (e) => {
        const target = e.target as HTMLElement | null;
        if (target && target.tagName.toLowerCase() !== 'input') {
            e.preventDefault();
        }
    });

    document.getElementById('pdf-format-bold-btn')?.addEventListener('click', () => api()?.toggleBold());
    document.getElementById('pdf-format-italic-btn')?.addEventListener('click', () => api()?.toggleItalic());
    document.getElementById('pdf-format-underline-btn')?.addEventListener('click', () => api()?.toggleUnderline());

    document.getElementById('pdf-format-color-input')?.addEventListener('input', (e) => {
        const color = (e.target as HTMLInputElement).value;
        api()?.setColor(color);
    });

    // --- Sidebar ---
    const sidebarTabs = document.querySelectorAll('.sidebar-tab');
    sidebarTabs.forEach((tab) => {
        tab.addEventListener('click', () => {
            sidebarTabs.forEach((t) => t.classList.remove('active'));
            tab.classList.add('active');
            const title = tab.getAttribute('title')?.toLowerCase() as 'thumbnails' | 'outline' | 'bookmarks';
            if (title) {
                api()?.setSidebarTab(title);
            }
        });
    });

    const sidebar = document.getElementById('pdf-sidebar-left');
    sidebar?.addEventListener('transitionend', (e) => {
        if (e.target === sidebar) {
            invalidateViewportGeometry();
            void api()?.renderCurrentPage?.();
        }
    });

    const handleSidebarToggle = () => {
        api()?.toggleSidebar();
        invalidateViewportGeometry();
        void api()?.renderCurrentPage?.();
    };

    document.getElementById('pdf-sidebar-toggle-btn')?.addEventListener('click', handleSidebarToggle);
    document.getElementById('pdf-sidebar-toggle-top-btn')?.addEventListener('click', handleSidebarToggle);

    void openBtn; // kept for future use; no longer disabled during init
    performance.mark('viewer-init-end');
    performance.measure('viewer-init-total', 'viewer-init-start', 'viewer-init-end');
    console.log('PDF Viewer Logic Wired Up.');
}

// Start the app
init().catch(err => {
    console.error('Failed to initialize PDF viewer:', err);
});

# ADR-0059: 桌面端全局快捷键与视口缩放导航闭环 (Desktop Keyboard Shortcuts for Zoom & Page Navigation)

- **状态**: Accepted
- **日期**: 2026-10-31
- **关联**: ADR-0053, ADR-0054, ADR-0057, docs/architecture-principles.md

## 背景与问题 (Context)

在桌面端（Tauri + WebView2）运行环境下，用户普遍依赖经典 PDF 阅读器的标准全局快捷键进行文档操作。此前查看器存在以下关键交互缺陷：

1. **WebView2 原生缩放劫持与破坏**：当用户按下 `Ctrl + =` / `Ctrl + +` / `Ctrl + -` / `Ctrl + 0` 时，由于前端键盘事件未做消费拦截并执行 `event.preventDefault()`，Windows WebView2 会触发浏览器引擎级别的全窗口缩放，导致顶部工具栏、侧边栏按钮几何变形，且破坏了 Rust Vector Canvas 的 DPR 与像素级对齐渲染管线。
2. **文档首尾跳转缺失**：在非编辑状态下按下 `Home` / `End`（或 `Ctrl + Home` / `Ctrl + End`），未能实现跳转至文档第一页与最后一页的标准翻页行为。
3. **文本编辑保护机制**：在文本输入域（如查找输入框、页码输入框、文本框等 `isPlainEditableTarget`）处于活动状态时，必须保留光标跳至行首/行尾的原生行为，不得误触发全局跳页。

## 架构决策 (Decisions)

1. **扩展键盘快捷键依赖契约 (`PdfKeyboardShortcutDeps`)**：
   在 `src/bridge/viewer/pdf_keyboard.ts` 中扩展可选依赖项：
   ```ts
   firstPage?: () => void;
   lastPage?: () => void;
   zoomIn?: () => void;
   zoomOut?: () => void;
   resetZoom?: () => void;
   ```

2. **精准拦截缩放快捷键并阻止 WebView2 默认缩放**：
   在 `(event.ctrlKey || event.metaKey) && !event.altKey` 分支下检测：
   - 放大：`=`、`+`、`Equal`、`NumpadAdd` 派发至 `deps.zoomIn?.()` (+0.25)。
   - 缩小：`-`、`_`、`Minus`、`NumpadSubtract` 派发至 `deps.zoomOut?.()` (-0.25)。
   - 复位：`0`、`Digit0`、`Numpad0` 派发至 `deps.resetZoom?.()` (1.0)。
   所有匹配事件立即调用 `event.preventDefault()` 与 `event.stopPropagation()`，彻底杜绝 WebView2 视口变形。

3. **文档首尾导航与可编辑元素守卫**：
   在按键为 `Home` 或 `End`（且无 Alt/Shift 修饰键）时：
   - 先行校验 `isPlainEditableTarget(event.target)`，若处于可编辑目标则立即放行；
   - 校验当前处于查看器视口有效范围 `isPdfViewerKeyboardScope(deps.getScrollContainer)`；
   - 阻止默认行为并分别派发至 `deps.firstPage?.()` 与 `deps.lastPage?.()`。

4. **补全 `PdfViewerAPI` 权威端点与运行时连线**：
   - 在 `PdfViewerAPI` 增加 `firstPage(): Promise<void>`、`lastPage(): Promise<void>` 以及 `resetZoom(): Promise<void>`；
   - 在 `src/bridge/viewer/pdf_runtime.ts` 将 `createPdfKeyboardShortcutHandler` 的对应槽位连接至 `getPdfViewerAPI()`；
   - 在 `registerPdfViewerAPI` 中注册 `window.pdfFirstPage`、`window.pdfLastPage` 和 `window.pdfResetZoom`。

## 验证与门禁 (Verification)

1. **红灯先行契约测试**：
   - `src/__tests__/desktop_ui_interactions_contract.test.ts` 补充 contract 7（`Ctrl+=`, `Ctrl+-`, `Ctrl+0` 拦截与委托）与 contract 8（`Home`, `End` 文档首尾跳转与可编辑保护），先红灯后实现转绿。
2. **桌面端实机 E2E 验证**：
   - `tests/e2e/specs/desktop_ui_controls.spec.ts` 新增全局快捷键实机测试：
     - 在真实 Tauri WebView2 桌面窗口中分发 `Ctrl+=`（缩放至 125%）、`Ctrl++`（缩放至 150%）、`Ctrl+-`（缩放至 125%）、`Ctrl+0`（复位至 100%）；
     - 分发 `End`（跳至尾页第 4 页）与 `Home`（跳回首页第 1 页）；
     - 10 个测试用例全数通过。
3. **全流程门禁全绿**：
   - Vitest: 58 files passed (298 passed)
   - Core Unit Tests: 289 passed
   - WASM Tests: 29 passed
   - Clippy (Native & wasm32 dual target): 0 warnings
   - TypeScript Check & Vite Build: 0 errors

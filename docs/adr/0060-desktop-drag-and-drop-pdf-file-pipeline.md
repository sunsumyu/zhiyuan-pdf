# ADR-0060: 桌面端拖拽打开 PDF 文件管线与 WebView2 默认导航拦截 (Desktop Drag-and-Drop PDF Pipeline & WebView2 Navigation Interception)

- **状态**: Accepted
- **日期**: 2026-10-31
- **关联**: ADR-0053, ADR-0054, ADR-0059, docs/architecture-principles.md

## 背景与问题 (Context)

在桌面端（Tauri + WebView2）运行环境中，从文件资源管理器直接向查看器窗口拖拽文件是核心的高频操作之一。但此前系统未接入拖拽事件监听，存在重大安全与体验隐患：

1. **WebView2 原生页面劫持与奔溃**：在 Chromium / WebView2 环境中，若未在全局消费 `dragover` 与 `drop` 事件并调用 `event.preventDefault()`，浏览器默认行为是将当前窗口直接导航跳转至 `file:///...` 本地文件 URL。这会导致整个 Tauri 前端应用上下文（DOM 树、样式、TypeScript 运行时、WASM 实例及编辑会话）瞬间被销毁，退化为 Edge 内置的简陋查看器，用户已编辑但未保存的内容彻底丢失。
2. **缺乏拖拽入库统一通道**：无论是从外部直接拖拽 PDF，还是在开发预览模式下，均缺乏统一的单写者拖拽监听器与文件过滤管道。
3. **视觉反馈缺失**：拖拽悬停视口时，界面无任何响应式边框或遮罩高亮提示，用户无法得知是否允许释放。

## 架构决策 (Decisions)

1. **实现单责任拖拽管道 (`src/bridge/viewer/pdf_drag_drop.ts`)**：
   封装 `bindPdfDragDrop(deps: PdfDragDropDeps): () => void`，提供完备的双通道支持与解绑清理机制：
   - **通道一（Web 标准 Drag-and-Drop）**：监听目标容器上的 `dragenter`, `dragover`, `dragleave`, `drop` 事件。在 `dragover` 中设置 `e.dataTransfer.dropEffect = 'copy'` 并阻止默认行为；在 `drop` 中提取文件，优先使用 `(file as any).path`（WebView2/Electron 文件路径），无路径时回退至 `URL.createObjectURL(file)`。
   - **通道二（Tauri 2.0 WebviewWindow 原生事件）**：在桌面环境中动态挂载 `getCurrentWebviewWindow().onDragDropEvent`，精准解析 OS 级文件拖拽 payload 中的 `paths`。
   - **安全底线**：在 `window` 上安装全局 `dragover`/`drop` 拦截哨兵，杜绝任何未被捕获的拖拽逃逸导致窗口跳转。

2. **文档类型守卫与批量筛选**：
   通过 `isPdfFile` 校验：
   - 文件名或路径以 `.pdf` 结尾；
   - MIME 类型为 `application/pdf`；
   - 过滤批量拖拽中的无效杂项文件（如 `.png`, `.txt`），命中第一个合法 PDF 文件即刻交给单入口 `onFileDropped` 异步打开。

3. **视口悬停反馈样式**：
   在 `src/index.css` 声明 `.pdf-drag-target-active`，当文件拖拽进入视口有效区域时，高亮显示主题虚线框与柔和底色，拖出或释放后即刻恢复。

## 验证与门禁 (Verification)

1. **契约测试先行**：
   - `src/__tests__/desktop_ui_interactions_contract.test.ts` 补充 contract 9（拖拽拦截 preventDefault、文件提取与回调）与 contract 10（非 PDF 过滤与批量 PDF 提取），先红灯后绿灯。
2. **桌面端实机 E2E 验证**：
   - `tests/e2e/specs/desktop_ui_controls.spec.ts` 新增实机用例：
     - 在真实 Tauri WebView2 桌面窗口中模拟 `#pdf-scroll-container` 上的 `dragover`, `dragleave`, `drop`；
     - 验证 `defaultPrevented === true`，成功阻断原生跳转；
     - 验证 `.pdf-drag-target-active` 类名正确随悬停进入与离开动态增删。
3. **门禁全绿**：
   - Vitest: 58 files passed (300 passed)
   - Core Unit Tests: 289 passed
   - WASM Tests: 29 passed
   - Clippy (Native & wasm32 dual target): 0 warnings
   - TypeScript Check & Vite Build: 0 errors

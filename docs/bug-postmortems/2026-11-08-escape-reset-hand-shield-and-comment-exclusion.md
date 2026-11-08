# Postmortem: 抓手模式文本层抢占、`Escape` 全工具重置与批注模式互斥收敛 (2026-11-08)

## 1. 现象与复现

1. **抓手工具（Hand Tool）被 `#pdf-text-layer` 原生选区抢占与中断监听残留**：
   - 激活抓手工具（`#pdf-hand-mode-btn`）后，鼠标移过 PDF 页面文本上方时，光标从 `grab` 跳回文本 I-beam（`text`）；按住拖拽平移页面时，浏览器同时触发原生文本选区（蓝底高亮），并在 WebView2 下争夺 `mousemove` 事件导致拖拽卡顿。
   - 若在按住鼠标拖拽途中按 `Escape` 或切换其他工具触发 `setHandToolActive(false)`，绑定在 `window` 上的 `mousemove` / `mouseup` 监听器未被移除。
2. **`Escape` 键无法退出非文本编辑类的工具模式**：
   - 当用户处于 `highlight`（高亮标注）、`hand`（抓手平移）、`draw`（绘图）或 `comment`（区域批注）模式时，按下 `Escape` 键不会退出当前模式回到默认 `'select'` 模式，`#pdf-annotation-target-overlay` 或 `#pdf-comment-target-overlay` 依然保持 `pointer-events: auto` 拦截页面点击。
3. **区域批注模式（`commentController`）游离于 `ToolMode` 互斥体系之外**：
   - 开启区域批注（`toggleComment()`）后切换到 `text-edit`、`highlight`、`hand` 或 `select` 时，`#pdf-comment-target-overlay` 未关闭，继续以 `pointer-events: auto` 遮挡页面；反之，在 `text-edit` 或 `highlight` 模式下开启 `comment` 模式时，原有工具模式也未退出，导致双层目标覆盖层同时拦截点击。

## 2. 根因定位

- **根因 A（内联 `user-select: text` 覆盖父级抓手样式）**：
  - `src/bridge/render/vector_canvas_host.ts:210` 与 `src/bridge/render/text_layer.ts:64` 在 `#pdf-text-layer` 及其子节点上设置了内联 `pointer-events: auto; user-select: text`。根据 CSS 规范，子元素显式的 `user-select: text` 优先级高于父容器 `#pdf-scroll-container` 的 `user-select: none`。
  - `src/bridge/viewer/pdf_hand_tool.ts:42-78` 在 `onMouseDown` 内向 `window` 注册了 `onMouseMove` / `onMouseUp`，但 `cleanupFn` 仅解绑了 `scroller` 的 `mousedown`。
- **根因 B（`pdf_keyboard.ts` 的 `Escape` 分支仅判断 `isTextEditEnabled()`）**：
  - `src/bridge/viewer/pdf_keyboard.ts:52-60` 处理 `Escape` 时只调用了 `closeFind()` 与 `exitTextEditMode()`，缺少统一的 `resetToolMode()` 回调来重置 `PdfViewerAPI` 的当前工具与批注模式。
- **根因 C（`PdfCommentController` 缺少幂等 `setEnabled` 接口且未接入 `PdfViewerAPI.setToolMode`）**：
  - `src/bridge/comment/pdf_comment_controller.ts` 仅暴露了翻转式的 `toggle()`，未暴露幂等的 `setEnabled(boolean)` / `isEnabled()`，且 `PdfViewerAPI.setToolMode()` 与 `toggleComment()` 未做双向互斥清理。

## 3. 修复方案

1. **抓手工具文本层屏蔽与拖拽监听生命周期收敛（`src/bridge/viewer/pdf_hand_tool.ts`、`src/bridge/render/text_layer.ts`）**：
   - 在 `setHandToolActive(active)` 与 `updateTextLayer()` 中同步 `#pdf-text-layer` 的 `pointerEvents`（`active ? 'none' : 'auto'`）与 `userSelect`（`active ? 'none' : 'text'`）。
   - 在 `pdf_hand_tool.ts` 中维护 `detachWindowDragListeners()`，确保 `cleanupFn` 在拖拽中途被调用时立即解绑 `window` 上的 `mousemove` 与 `mouseup`。
2. **`PdfCommentController` 幂等开关与 `PdfViewerAPI` 双向互斥（`src/bridge/comment/pdf_comment_controller.ts`、`src/bridge/viewer/pdf_viewer_api.ts`、`src/bridge/shared/session_singletons.ts`）**：
   - 为 `PdfCommentController` 补齐 `setEnabled(next: boolean)` 与 `isEnabled()`，关闭时立即清空 `#pdf-comment-target-overlay` 并设 `pointer-events: none`。
   - `PdfViewerAPI.setToolMode(mode)` 切换任何主工具模式时无条件调用 `await this.deps.commentController.setEnabled?.(false)`；`toggleComment()` 开启批注前若处于非 `'select'` 模式则先回退到 `'select'`。
   - 新增 `PdfViewerAPI.resetToolMode()`，统一回退至 `'select'` 并关闭批注目标层。
3. **`Escape` 键全模式重置（`src/bridge/viewer/pdf_keyboard.ts`、`src/bridge/viewer/pdf_runtime.ts`）**：
   - 在 `PdfKeyboardShortcutDeps` 中新增 `resetToolMode?: () => void`，并在 `Escape` 分支中触发，接线至 `api.resetToolMode()`。

## 4. 契约与实机验证

- **单测契约**：`src/__tests__/escape_hand_comment_mode_contract.test.ts`（3 项红灯转绿契约：抓手文本层防抢占与中途解绑、`Escape` 全工具重置、批注模式幂等开关与 `ToolMode` 双向互斥）。
- **实机 E2E**：`tests/e2e/specs/editor_bugs.spec.ts` Bug 6（验证抓手模式屏蔽 `#pdf-text-layer` 及 `Escape` 退出抓手/高亮模式回到 `Select`）。

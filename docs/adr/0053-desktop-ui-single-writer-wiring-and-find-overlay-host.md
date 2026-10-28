# ADR-0053：桌面端 UI 控件单写者收口与查找/标注覆盖层宿主挂载

- **状态**：已采纳（Accepted）
- **日期**：2026-10-29
- **关联取证**：`docs/bug-postmortems/2026-10-29-desktop-ui-wiring-defects.md`
- **关联契约**：
  - `src/__tests__/desktop_ui_wiring_contract.test.ts`
  - `tests/e2e/specs/desktop_ui_controls.spec.ts`

## 背景与问题

在通过 Tauri + WebView2 启动桌面端实机（`target/debug/pdf-viewer-standalone.exe`）并对主工具栏、副工具栏、侧边栏、页码跳转、查找栏、AI 面板进行全量界面交互测试后，定位出 7 项阻断桌面端正常使用的 UI 缺陷：

1. **AI 助手按钮点击后瞬间自关 + 中文乱码**：`src/main.ts` 与 `src/bridge/ai/resume_ai_controller.ts` 同时监听 `#pdf-ai-toggle-btn` 并各自读写 `#pdf-ai-panel.style.display`，同一点击事件内先开后关；且 `resume_ai_controller.ts` 中 `第` 字损坏为 `?`。
2. **缩放按钮（`+` / `-`）导致缩放下拉框变空白并重置回 `100%`**：`src/main.ts` 在调用 `setZoom` 后用 `.toFixed(2)`（如 `"1.50"`、`"1.75"`）覆写 `zoomSelect.value`，与 `index.html`（`"1.5"`）及 `syncZoomSelect`（`.toFixed(3)`）均不匹配，导致 `selectedIndex = -1`；再次点击时 `parseFloat("") -> NaN` 重置为 `1.0`。
3. **查找栏（`Ctrl+F` / `#pdf-search-btn`）完全失效**：`pdf_find_controller.ts` 查询旧版 DOM ID（`#pdf-find-bar`、`#pdf-find-count`），与 `index.html` 的 `#pdf-find-container`、`#pdf-find-results` 失配；`ensureVectorCanvasHost` 未创建 `#pdf-search-overlay`；`prev`/`next`/`close` 按钮未绑定点击事件。
4. **格式工具栏（`#format-toolbar`）永久禁用 + 模式按钮状态失步**：`index.html` 初始设置 `opacity: 0.5; pointer-events: none`，进入文本编辑模式后从未启用；点击 `Select` / `Hand` 未退出文本编辑模式。
5. **页码输入框（`#pdf-current-page-input`）只读无响应**：未绑定 `Enter` / `change` 跳转事件。
6. **高亮按钮（`#pdf-highlight-btn`）残留占位弹窗 + 缺少标注覆盖层**：`src/main.ts` 弹出 `alert('Highlight tool coming soon.')`，未委派 `api()?.toggleAnnotation()`，且 `ensureVectorCanvasHost` 未创建 `#pdf-annotation-overlay` 与 `#pdf-annotation-target-overlay`。
7. **左侧边栏折叠后子元素溢出**：`.pdf-sidebar-left` 缺少 `overflow: hidden`。

## 决策

遵循 `AGENTS.md` §〇.2「单写者铁律」，消除 `src/main.ts` 对受控 DOM 状态的旁路直接写入，统一由对应 Controller / Owner 持有：

1. **AI 面板开关单一入口**：移除 `resume_ai_controller.ts` 对 `toggleButton.onclick` 的重复绑定，`src/main.ts` 统一调用 `api()?.toggleAiPanel()`；修复 `第 ${session.currentPage + 1} / ${session.pageCount} 页` 文案。
2. **缩放下拉框单一写者（`syncZoomSelect`）**：新增 `PdfViewerAPI.stepZoom(delta)`，直接基于权威 `getViewerState().zoom` 步进并交由 `syncZoomSelect` 同步 `#pdf-zoom-select`，禁止 `src/main.ts` 读写 `zoomSelect.value`。
3. **查找栏与覆盖层宿主对齐**：
   - `pdf_find_controller.ts` 兼容 `#pdf-find-container`、`#pdf-find-results`、`#pdf-search-btn`，并在 `initialize()` 中绑定 `prev`、`next`、`close` 点击事件；
   - `ensureVectorCanvasHost` 在 `#pdf-page-container` 内统一创建 `#pdf-search-overlay`、`#pdf-annotation-overlay`、`#pdf-annotation-target-overlay`，并将非编辑态 `#pdf-interaction-layer` 设为 `pointer-events: none`。
4. **文本编辑与工具栏模式联动**：
   - `syncTextEditButton(active)` 同步切换 `#format-toolbar` 的 `opacity` 与 `pointerEvents`；
   - 新增 `PdfViewerAPI.exitTextEditMode()`，点击 `Select`、`Hand` 或 `Highlight` 时自动退出文本编辑模式并同步按钮激活态。
5. **页码输入跳转与高亮接线**：新增 `PdfViewerAPI.goToPage(pageIndex)` 并绑定 `#pdf-current-page-input` 的 `Enter` / `change`；`#pdf-highlight-btn` 委派 `api()?.toggleAnnotation()`。
6. **侧边栏折叠样式收口**：`.pdf-sidebar-left` 增加 `overflow: hidden`，`.pdf-sidebar-left.collapsed` 设置 `width: 0px; min-width: 0px; border-right: none;`。

## 验证

- **红灯契约先行**：`npx vitest run src/__tests__/desktop_ui_wiring_contract.test.ts`（修复前 5 项全红，修复后 5/5 全绿）。
- **全量 TS 契约**：`npx vitest run src/__tests__/`（52 个测试文件、275 项测试全绿）。
- **桌面端 WebView2 E2E 实机回归**：`npm run e2e:build` 后执行 `npm run e2e -- --spec "tests/e2e/specs/desktop_ui_controls.spec.ts"`（5/5 全绿）。

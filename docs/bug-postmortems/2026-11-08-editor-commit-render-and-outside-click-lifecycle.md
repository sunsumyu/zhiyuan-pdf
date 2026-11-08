# Postmortem: 段落编辑提交漏重绘底图、`clear()` 误删外部点击监听与活跃块状态混淆 (2026-11-08)

## 1. 现象与复现

1. **段落提交退出后底图未重绘（导致被抑制的段落消失或残留旧文本）**：
   - 用户在 `Add Text` 模式下点击段落并输入文字时，`onBeforeInputRequested` 触发 `renderCurrentPage('editorVisibility')`，将底图 `#pdf-vector-main-canvas` 上的原段落抑制擦除（仅由编辑浮层 `#pdf-editor-canvas-vector` 绘制新草稿）。
   - 当用户点击空白处、切换工具模式或按 `Escape` 提交退出该段落时，`commitEditor()` 将 `#pdf-editor-shell-vector` 设为 `display: none`，但**未触发底图重绘**，导致已提交的段落直接从 PDF 页面底图上消失（白底空洞）或停留为编辑前的旧文本，直到下一次缩放或翻页才刷出。
2. **打开 PDF 后点击 `#pdf-scroll-container` 灰色背景边距或侧边栏无法提交关闭编辑器**：
   - `createEditorHost` 初始化时注册了 `window.addEventListener('pointerdown', handleOutsidePointerDown, { capture: true })`，但在打开文档（`openTextPdfFlow`）或预览帧（`render_flow.ts`）调用 `editorHost.clear()` 时，`clear()` 执行了 `window.removeEventListener('pointerdown', handleOutsidePointerDown, { capture: true })` 且永不恢复。
   - 此外，`handleOutsidePointerDown` 在 `commitEditor()` 之后又调用了 `closeEditor(true)`（内部调用 `api.closeBlock()` 将 Rust 侧 `text_edit_mode` 设为 `false`），导致外部点击会静默退出 `Add Text` 模式，与工具栏按钮激活态失步。
3. **无活跃块时 `editorHost.isActive()` 恒为 `true`**：
   - Rust 侧 `EditorSession::is_active()` 对 `SessionState::Editing`（仅开启 `Add Text` 模式但未打开任何段落块）与 `SessionState::EditingBlock` 均返回 `true`。
   - `src/bridge/editor/index.ts` 使用 `!!snapshot?.activeTarget || api.isActive()` 判断是否有活跃编辑块，导致开启 `Add Text` 模式但未打开段落时 `editorHost.isActive()` 仍返回 `true`。

## 2. 根因定位

- **根因 A**：`crates/pdf-viewer-ui/src/editor/orchestrator/render_transaction.rs:165-169` 的 `commit_editor_tx` 明确约定不自动分配 `frame_token`，由 JS 宿主在 `commit` 后调用 `renderCurrentPage('documentMutation')` 触发 `refreshMutatedDocument()`；但 `src/bridge/editor/index.ts:475-510` 的 `commitEditor()` 在迁移至 `api.commit()` 后遗漏了 `await deps.renderCurrentPage(...)` 与 `deps.syncViewerState?.()`。
- **根因 B**：`src/bridge/editor/index.ts:768-776` 将运行时单例级 `window` 监听器的解绑写进了每次打开文档/预览都会调用的 `clear()` 中，并在 `handleOutsidePointerDown` 尾部多余调用了会关闭 `EditMode` 的 `closeEditor(true)`。
- **根因 C**：混淆了「编辑模式已开启（`SessionState::Editing`）」与「段落编辑块已打开（`SessionState::EditingBlock` / `snapshot.activeTarget != null`）」。

## 3. 修复方案

1. **`commitEditor()` 补齐底图重绘与状态同步（`src/bridge/editor/index.ts`）**：
   - 捕获 `const commitResult = api.commit({ draftText, caretIndex })`，在隐藏编辑壳与同步目标框后，调用 `await deps.renderCurrentPage(commitResult?.data?.changed ? 'documentMutation' : 'default')` 及 `deps.syncViewerState?.()`。
2. **保持 `handleOutsidePointerDown` 绑定并收敛外部点击行为（`src/bridge/editor/index.ts`）**：
   - 从 `clear()` 中移除 `window.removeEventListener('pointerdown', handleOutsidePointerDown, { capture: true })`；
   - `handleOutsidePointerDown` 仅调用 `void commitEditor()`，与页面空白处点击（`onRootPointerDown` hit-miss）行为严格一致，保留 `Add Text` 模式与段落虚线框。
3. **提炼 `isBlockActive()` 精确判定活跃段落块（`src/bridge/editor/index.ts`）**：
   - 当 `readLegacySnapshot()` 非空时严格以 `!!snapshot.activeTarget` 判定是否处于活跃块编辑中，统一应用于 `isActive()`、`onRootPointerDown`、`handleOutsidePointerDown`、`undo()` 与 `redo()`。

## 4. 契约与实机验证

- **单测契约**：`src/__tests__/editor_commit_render_and_outside_click_contract.test.ts`（3 项红灯转绿契约）。
- **实机 E2E**：`tests/e2e/specs/editor_bugs.spec.ts` Bug 7（验证点击 `#pdf-scroll-container` 外部区域提交并关闭活跃段落编辑器、保持 `Add Text` 模式激活并保留已提交文本）。

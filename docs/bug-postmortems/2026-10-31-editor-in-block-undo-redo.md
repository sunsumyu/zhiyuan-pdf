# Bug Postmortem — 段落编辑态撤销/重做误杀草稿与早提交缺陷

- **日期**：2026-10-31
- **影响范围**：文本段落编辑与历史管理（`src/bridge/editor/`、`src/bridge/viewer/pdf_viewer_api.ts`、`crates/pdf-viewer-ui/src/editor/`）
- **严重级别**：P1（编辑激活态下按 Ctrl+Z 导致正在编辑的草稿被强制固化提交，无法字符级撤销且错误回滚外部历史）

---

## 一、现象与问题背景

在对桌面端实机编辑器交互进行深层排查时，发现一个严重的编辑交互缺陷：
1. 用户双击或点击段落进入编辑状态，并键入若干文本（例如原文字为 `Page 1`，输入为 `Page 1 [NEW]`）；
2. 此时用户发现打错字并按下快捷键 `Ctrl+Z`（或点击应用界面的 Undo 按钮）；
3. **预期行为**：撤销刚才键入的字词（如回退到 `Page 1`），段落继续保持活跃编辑状态供用户修改。
4. **实际缺陷行为**：
   - 包含打错内容的半成品文本被瞬间强制提交（Commit）为只读渲染，并写入不可逆的文档级 patch；
   - 系统紧接着尝试对外部文档历史执行 `history.undo()`，回滚上一条操作甚至磁盘文件；
   - 用户无法撤销段落内的编辑历史，反而被固化了错误内容。

---

## 二、深度根因分析（Root Cause Analysis）

### 根因 1：`pdf_viewer_api.ts` 的 `undo()` / `redo()` 无条件盲目执行 `commitActiveEditor()`
- 在 `src/bridge/viewer/pdf_viewer_api.ts` 中：
  ```typescript
  async undo(): Promise<void> {
      await this.deps.editorHost.commitActiveEditor();
      // ... 接着直接调用 this.history.undo()
  }
  ```
- 只要段落处于编辑状态，任何 `undo()` / `redo()` 请求都首先触发 `commitActiveEditor()`。这直接摧毁了编辑态的历史上下文，剥夺了字符级/词级撤销能力。

### 根因 2：段落级历史与文档级历史的分层路由断路
- Rust WASM 侧在 `crates/pdf-viewer-ui/src/editor/session/history.rs` 和 `session.rs` 中完整实现了 `LocalEditHistory`（包含撤销栈、重做栈、caret 记录等能力），且 `src/bridge/editor/api.ts` 也导出了 `activeEditorUndo()` / `activeEditorRedo()`；
- 但是在 `src/bridge/editor/index.ts` 中，`editorHost` 根本没有实现 `isActive()`、`undo()` 或 `redo()`，使得分层调度无从委派；
- 另外，当 WASM 撤销后，需要将新状态无缝回写到隐藏 textarea（使用 `withSuppressedNativeInput` 防原生输入递归），并通知 Rust 画布重新执行 `renderActiveEditor`，这一交互闭环之前完全缺失。

---

## 三、修复方案与契约先行

1. **红灯契约先行（Red-to-Green）**：
   - 创建 `src/__tests__/editor_in_block_undo_contract.test.ts`；
   - 验证当段落处于编辑状态时（`editorHost.isActive() === true`）：
     - `api.undo()` / `api.redo()` 必须优先调用 `editorHost.undo()` / `editorHost.redo()`；
     - 严禁调用 `editorHost.commitActiveEditor()`；
     - 严禁调用文档级 `history.undo()` / `history.redo()`；
     - 当编辑态未激活时，正常降级至文档级历史回退。
   - 修复前运行该契约，严格报红（3 failed）；
2. **打通 `editorHost` 的段落内撤销与重做**：
   - 在 `src/bridge/editor/index.ts` 中，为 `editorHost` 增加 `isActive()`、`undo()` 和 `redo()` 方法；
   - 撤销/重做执行后，通过 `withSuppressedNativeInput` 同步更新 textarea 的 `value` 和光标选择区，并调用 `renderActiveEditor` 重新渲染 Rust 矢量画布；
3. **`pdf_viewer_api.ts` 的分层路由控制**：
   - 改造 `undo()` 和 `redo()`：若 `this.deps.editorHost.isActive?.()` 为真且段落内撤销/重做成功，则直接返回，保留编辑态；若段落内历史已空或未处于编辑态，再安全降级至文档级撤销；
4. **WebView2 实机 E2E 验证**：
   - 在 `tests/e2e/specs/editor_bugs.spec.ts` 中新增 Bug 3 场景，验证在 WebView2 实机下向段落插入文字后执行 `api.undo()`，段落依然保持编辑态且文字准确撤销。

---

## 四、验证命令与结果

| 门禁项 | 命令 | 结果 |
|---|---|---|
| 核心单测 | `cargo test -p pdf-viewer-core` | 289 passed |
| WASM 契约 | `npx wasm-pack test --node crates/pdf-viewer-ui` | 31 passed |
| TS 契约 | `npx vitest run src/__tests__/` | 61 文件 / 310 passed (100%) |
| Lint 检查 | `cargo clippy` (native + wasm32 双目标) | 0 warnings |
| TS 构建 | `npm run build` (`tsc && vite build`) | 0 errors |
| 实机 E2E | `npm run e2e -- --spec "tests/e2e/specs/editor_bugs.spec.ts"` | 3/3 passed |

# Bug Postmortem — 段落编辑态工具栏失焦误杀与格式化即时重绘闭环

- **日期**：2026-10-31
- **影响范围**：段落文本编辑交互、格式工具栏（`#format-toolbar`）、失焦提交链路（`src/bridge/editor/`）
- **严重级别**：P1（编辑文本过程中点击加粗、斜体或颜色等工具栏按钮导致输入框被直接早提交关闭并丢失打字焦点；格式化后底层重绘未消费）

---

## 一、现象与问题背景

在对段落文本编辑器的日常交互排查中，发现以下体验与状态同步缺陷：
1. **工具栏夺焦早提交（Toolbar Steals Focus & Forces Premature Commit）**：
   - 用户在段落编辑状态中输入草稿文字（如 `Page 1 [NEW]`）；
   - 用户想要将当前段落加粗，移动鼠标点击工具栏上的加粗按钮（`#pdf-format-bold-btn`）；
   - **实际缺陷表现**：点击瞬间，编辑器的隐藏 textarea 发生 `blur` 失焦，微任务无情地执行了 `commitEditor()`，整个编辑壳层瞬间关闭退出！用户打了一半的字被强制提交固化，无法继续输入；
2. **格式化渲染帧泄露与底层页面未同步**：
   - `applyFormatAction` 调用 WASM `applyFormat` 成功并返回 `render: true`（指示排版或底层遮罩已改变），但 TS 端从未调用 `deps.renderCurrentPage('editorVisibility')` 消费该渲染帧；且未重绑/保护 textarea 的焦点与选区，导致所见即所得失效或渲染时序紊乱。

---

## 二、深度根因分析（Root Cause Analysis）

### 根因 1：`blur` 事件未排除格式工具栏与工具按钮
- 在 `src/bridge/editor/editor_host_view.ts` 中：
  ```typescript
  textarea.addEventListener('blur', () => {
      // ...
      queueMicrotask(() => {
          if (document.activeElement === textarea) return;
          deps.onBlurCommitRequested();
      });
  });
  ```
- 虽然在全局 `pointerdown` 事件（`handleOutsidePointerDown`）中开发者已经判断了：
  ```typescript
  if (target.closest(`#${EDITOR_SHELL_ID}`) || target.closest('#format-toolbar') || target.closest('.tool-btn')) {
      return;
  }
  ```
  但在 textarea 的原生 `blur` 事件中，微任务仅检查了 `document.activeElement === textarea`。一旦用户点击了加粗按钮或颜色选择器，`activeElement` 变成了按钮或其容器，`onBlurCommitRequested` 检查到 `hasSessionChanges()` 为真，便直接强行执行了 `commitEditor()`！

### 根因 2：`applyFormatAction` 缺少即时重绘与焦点维持
- 原 `applyFormatAction` 仅简单调用了：
  ```typescript
  applyFormatAction: async (action: EditorFormatAction) => {
      api.applyFormat(action);
      syncTargets(getLastDisplayZoom());
      syncFormatButtons();
  }
  ```
  缺少调用 `renderActiveEditor(getLastDisplayZoom())` 确保当前活跃画布上的文字立即呈现新的字形与排版样式；
  且如果 `api.applyFormat` 返回 `render: true`（需要更新底层遮罩），未通过 `deps.renderCurrentPage('editorVisibility')` 刷新，并在其间通过 `suppressBlurCommitForRender` 保护 textarea 焦点与光标。

---

## 三、修复方案与契约先行

1. **红灯契约先行（Red-to-Green）**：
   - 新增 `src/__tests__/editor_format_blur_and_render_contract.test.ts`：
     - **CONTRACT 1**：当段落处于编辑状态且有变更时，用户点击/聚焦到 `#format-toolbar` 按钮触发 textarea `blur`，`commitEditor` 绝不能被调用，编辑器保持激活态（实现前红：`expected "commit" not to be called, but actually called 1 times` → 实现后全绿）；
     - **CONTRACT 2**：`applyFormatAction` 当需要底层重绘时，必须调用 `renderCurrentPage('editorVisibility')` 刷新底层页面（实现前红：`expected "spy" to be called with "editorVisibility"` → 实现后全绿）。
2. **双重防失焦保护**：
   - `src/bridge/editor/editor_host_view.ts`：在 textarea `blur` 监听的微任务中，增加对 `active.closest('#format-toolbar')`、`active.closest('.tool-btn')` 与 `active.closest('#pdf-editor-shell-vector')` 的判断，命中时直接 return；
   - `src/bridge/editor/index.ts`：在 `onBlurCommitRequested` 入口处增加同样防御，杜绝任何旁路漏判。
3. **格式化重绘与焦点安全恢复**：
   - 改造 `applyFormatAction`，显式调用 `renderActiveEditor(getLastDisplayZoom())`，并在 `result?.render` 为 true 时调用 `deps.renderCurrentPage('editorVisibility')`，在 finally 中自动恢复 textarea 的 `focus()` 和光标选区。
4. **工具栏 mousedown 阻止抢焦**：
   - 在 `src/main.ts` 中对 `#format-toolbar` 增加 `mousedown` 监听：对非 `<input>` 类型的按钮执行 `e.preventDefault()`，杜绝浏览器在鼠标按下时夺走选区与焦点。
5. **WebView2 实机 E2E 验证**：
   - 在 `tests/e2e/specs/editor_bugs.spec.ts` 新增 Bug 4 实机用例，验证打字修改后点击加粗按钮，编辑器壳层依然打开（`display !== 'none'`），且加粗按钮激活态成功翻转。

---

## 四、验证命令与结果

| 门禁项 | 命令 | 结果 |
|---|---|---|
| 核心单测 | `cargo test -p pdf-viewer-core` | 289 passed |
| WASM 契约 | `npx wasm-pack test --node crates/pdf-viewer-ui` | 31 passed |
| TS 契约 | `npx vitest run src/__tests__/` | 62 文件 / 312 passed (100%) |
| Lint 检查 | `cargo clippy` (native + wasm32 双目标) | 0 warnings |
| TS 构建 | `npm run build` (`tsc && vite build`) | 0 errors |
| 实机 E2E | `npm run e2e -- --spec "tests/e2e/specs/editor_bugs.spec.ts"` | 4/4 passed (含 Bug 4) |

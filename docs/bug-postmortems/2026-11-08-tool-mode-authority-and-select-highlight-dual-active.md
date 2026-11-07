# Bug Postmortem — 交互工具模式多写者旁路与选择/高亮双激活缺陷

- **日期**：2026-11-08
- **影响范围**：工具栏模式切换（`src/main.ts`、`src/bridge/viewer/pdf_viewer_dom.ts`、`src/bridge/viewer/pdf_viewer_api.ts`、`src/bridge/annotation/`）
- **严重级别**：P2（工具栏多个按钮同时处于 active 高亮状态、退出模式后状态悬空脱节）

---

## 一、现象与问题背景

在对桌面端次级工具栏（Sub-Toolbar）工具切换交互进行全量实机测试时，发现以下严重缺陷：
1. **选择与高亮双重激活（Dual Active Glitch）**：
   - 用户打开 PDF，默认处于选择模式（`#pdf-select-mode-btn` 处于激活状态）；
   - 用户点击高亮按钮（`#pdf-highlight-btn`）开启高亮标注，高亮按钮被点亮，但原选择按钮依然高亮；
   - 界面上**同时有两个模式按钮处于激活状态**，用户无法分辨当前到底是选择还是高亮；
2. **抓手与高亮双重激活**：
   - 当抓手工具（Hand Tool）激活时，用户直接点击高亮按钮，高亮按钮被激活，但抓手按钮的 `active` 样式未被移除，形成抓手和高亮同时激活；
3. **退出模式后状态悬空**：
   - 当用户再次点击高亮按钮关闭高亮时，系统未平滑将工具模式回退至选择工具，导致界面上没有任何工具按钮激活。

---

## 二、深度根因分析（Root Cause Analysis）

### 根因 1：缺乏统一状态权威，存在多写者旁路修改（Multi-Writer Bypass）
- 在 `src/main.ts` 中：
  ```typescript
  // Select Mode / Hand Tool / Draw
  document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
  (e.currentTarget as HTMLElement).classList.add('active');
  ```
  通过直接遍历 DOM 操作 `classList` 改变视觉状态；
- 而在 `pdf-add-text-btn` 和 `pdf-highlight-btn` 点击时，却分别交由 `editorHost` 和 `annotationController` 内部各自的 `syncTextEditButton` 和 `syncButtonState`；
- 多套写入路径互不相通，严重违反了【单写者铁律】。

### 根因 2：局部同步函数缺乏全局互斥语义
- `pdf_annotation_controller.ts` 的 `syncButtonState`：
  ```typescript
  function syncButtonState(): void {
      const nodes = getNodes();
      if (!nodes.toggle) return;
      setToolbarButtonActive(nodes.toggle, enabled);
  }
  ```
  该函数仅在自身开启时把高亮按钮设为 active，完全没有关闭 `selectBtn`、`handBtn` 或 `addTextBtn`；关闭自身时也未把默认的 `selectBtn` 恢复。

---

## 三、修复方案与契约先行

1. **红灯契约先行（Red-to-Green）**：
   - 建立 `src/__tests__/tool_mode_authority_contract.test.ts`：
     - CONTRACT 1：验证 `syncInteractionToolModeButtons` 一次性原子化同步，严格保证有且仅有 1 个工具处于激活状态，且 `#format-toolbar` 仅在 `text-edit` 下激活；
     - CONTRACT 2：验证 `api.setToolMode(...)` 正确协调跨控制器生命周期切换并维护 `api.getToolMode()`。
     - 修复前运行：2 项全部报红（`syncInteractionToolModeButtons is not a function`, `api.getToolMode is not a function`）→ 修复后 100% 绿。
2. **架构收敛（ADR-0063）**：
   - 在 `pdf_viewer_dom.ts` 中实现统一呈现写者 `syncInteractionToolModeButtons`；
   - 在 `pdf_viewer_api.ts` 中实现统一状态与动作协调器 `setToolMode` / `getToolMode`，所有模式切换与退出均通过其流转；
   - 彻底清除 `src/main.ts` 中的 DOM class 旁路修改。
3. **WebView2 实机 E2E 验证**：
   - 在 `tests/e2e/specs/editor_bugs.spec.ts` 扩展 Bug 5：全面覆盖「打开默认 Select → 点击 Highlight 单一激活 → 点击 Select 单一激活 → 点击 Hand 单一激活 → 点击 Add Text 单一激活 → 再次点击 Select 单一激活」全流程。

---

## 四、验证命令与结果

| 门禁项 | 命令 | 结果 |
|---|---|---|
| 核心单测 | `cargo test -p pdf-viewer-core` | 289 passed |
| WASM 契约 | `npx wasm-pack test --node crates/pdf-viewer-ui` | 31 passed |
| TS 契约 | `npx vitest run src/__tests__/` | 65 文件 / 322 passed (100%) |
| Lint 检查 | `cargo clippy` (native + wasm32 双目标) | 0 warnings |
| TS 构建 | `npm run build` (`tsc && vite build`) | 0 errors |
| 实机 E2E | `npm run e2e -- --spec "tests/e2e/specs/editor_bugs.spec.ts"` | 5/5 passed (全绿) |

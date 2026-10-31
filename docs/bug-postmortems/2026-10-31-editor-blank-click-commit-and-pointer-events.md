# Bug Postmortem — 编辑器空白处点击失活与丢字回归（Bug 1 & Bug 2 根治）

- **日期**：2026-10-31
- **影响范围**：文本段落编辑交互管线（`src/bridge/editor/`）
- **触发场景**：用户进入文本编辑模式，点击段落开始打字输入后，点击视口/画布空白处期望退出编辑并保留修改。
- **严重级别**：P1（阻塞交互闭环，编辑态卡死，丢弃用户已输入内容）

---

## 一、现象与报错特征

在实机 E2E 测试 `tests/e2e/specs/editor_bugs.spec.ts` 运行时，发生连续两个交互失败：
1. `editor still open after blank click — Bug 1 regressed`：在段落编辑激活后，点击页面或滚动条空白处，编辑器 shell 与隐藏 textarea 始终处于 `display: block`，未能退回到段落浏览/选择态；
2. 若修复退出逻辑后，出现 `edits not preserved across blank-click exit: textarea value="Page 1"`：用户编辑的新文字在点击空白退出后直接被抹杀丢弃；
3. `No paragraph found for Bug 2 test`：Bug 1 的失败导致页面段落交互目标层被清空，后续测试级联崩溃。

---

## 二、深度取证与根因溯源（Root Cause Analysis）

通过 CDP 逐事件排查与运行时 DOM 探针分析，锁定了以下三个相互交织的根因：

### 根因 1：DOM 事件穿透失活（Pointer Events Trapping）
- 在 `src/bridge/editor/editor_host_view.ts` 的 `hideInteractionTargets(nodes)` 中，历史代码执行了 `nodes.root.style.pointerEvents = 'none'`；
- 当段落编辑被激活（`activeTarget` 存在）时，`setupActiveEditor` 会调用 `hideInteractionTargets` 隐藏其他段落的边框高亮。由于这一行代码，整个页面的交互根容器（`#pdf-interaction-root-vector`）的 `pointer-events` 全被置为 `'none'`；
- 结果导致用户在页面空白处点击时，事件直接穿透到底层 canvas，根节点的 `onRootPointerDown` 根本收不到任何指针事件！

### 根因 2：未命中丢弃逻辑违背产品契约（Discard on Miss Anti-Pattern）
- 早期重构代码在 `src/bridge/editor/index.ts` 的 `onRootPointerDown` 中写为：
  ```typescript
  if (!hitResult?.ok || !hitResult.data?.blockId) {
      api.discard();
      hideEditorShell();
      syncTargets(getLastDisplayZoom());
      return;
  }
  ```
- 当用户在编辑态下点击空白处时，`api.hitTest` 返回 miss，该逻辑居然直接调用了 `api.discard()`！
- 这直接与 Rust 核心设计（`activation.rs`：点空白退出先 `commit_pending_edit_if_any()`）以及 Bug 1 契约（"clicking blank area exits editor and preserves edits"）背道而驰，导致用户的输入全部被丢弃。

### 根因 3：输入事件同步门禁过严与二次关闭事务冲突
- 在 `editor_host_view.ts` 的 `textarea.addEventListener('input', ...)` 中存在 `if (!composing) return;` 守卫，导致非 IME 输入（如浏览器直接赋值、Paste 粘贴或自动化脚本输入）无法触发 `api.syncInput`；
- 在 `commitEditor` 提交完成后，若再调用 `closeEditor(true)` -> `api.closeBlock()`，会导致 Rust 侧在完成 commit 事务后又执行了一次关闭事务，甚至因历史 `close_block` 内部携带的 `set_text_edit_mode(false)` 将段落选择模式直接关闭。

---

## 三、修复方案与架构保证

1. **解绑 Root Pointer Events**：
   - 彻底移除 `hideInteractionTargets` 中对 `nodes.root.style.pointerEvents` 的 `'none'` 改写。保持 interaction root 始终处于可捕获状态，仅隐藏段落 target 子元素（`targetLayer.style.display = 'none'`）；
2. **提交优先与空白守卫闭环（Commit-on-Miss）**：
   - 在 `onRootPointerDown` 中，当处于活跃编辑态且发生 hit miss 时，严格调用 `await commitEditor()` 提交保留用户修改，并刷新段落选择层；
   - 引入视口/滚动区全局外部点击监听器（Outside Pointerdown Guard），当点击发生在滚动条空白灰底或视口非编辑区时，同样安全触发 commit 并退出；
3. **全通道输入无损同步（Lossless Textarea Sync）**：
   - 改造 `editor_host_view.ts` 的 input 监听器，确保任何 native input（含粘贴/脚本输入）均能及时触发 `api.syncInput`；
   - 在 `commitEditor()` 提交入口增加双重保障：若 `nodes.textarea.value !== snapshot.draftText`，自动在 commit 前执行补同步，确保用户文字 100% 入库。

---

## 四、验证结果

- **契约测试**：`src/__tests__/editor_blank_click_commit_contract.test.ts`（3/3 绿）
- **实机 E2E**：`tests/e2e/specs/editor_bugs.spec.ts`（2/2 绿，Bug 1 与 Bug 2 实机运行用时 3.6s 全部通过）
- **全量门禁**：
  - Core 单测：289/289 passed
  - TS 契约：59 文件 / 303 例 passed
  - Clippy：0 warning
  - 全量桌面控制 E2E：11/11 passed
  - 综合缩放 E2E：5/5 passed

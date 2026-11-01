# ADR-0062: 编辑宿主编排去重 + 死探针清退（B1 第一刀）

## Status

Accepted

## Context

2026-11-01 对 `src/bridge/editor/index.ts`（ADR-0059~0061 期间 769→887 行）
再审计（`docs/architecture-review-2026-10-18.md` §2026-11-01 再审计），在审计
遗留项 B1（divergent change）的"wasm 命令转发"簇内发现三处可安全处置项：

| # | 坏味道 | 证据 |
|---|---|---|
| N1 | **Duplicated Code ×2**（Fowler） | "caret-sync → `api.applyCommand` → caret 回写 → `renderActiveEditor`" 编排在 `onNavigationRequested` 与 `onBeforeInputRequested` **逐字同段**（唯一差异 `insertedText` 实参），各 12 行 |
| N2 | **Duplicated Code ×2** | "`suppressBlurCommitForRender=true` → 存选区 → `renderCurrentPage('editorVisibility')` → finally 内 refocus+恢复选区" 编排在 `onBeforeInputRequested` 尾部与 `applyFormatAction` 各一份，各 ~20 行 |
| N3 | **死探针**（Speculative Generality） | `editor_host_view.ts` 的 `snapshotHostOverlays`（诊断快照 helper）自 2026-05-06 初始提交以来**零调用方**，`index.ts:18` 还挂着死 import |

N1 的同段重复正是 2026-05-18 光标修复（`6281199`）引入的语义——它本就该只有
一份实现；N2 的重复是 ADR-0057 给格式化动作补焦点保持时**复制粘贴**了击键路径
的既有编排（当时 ADR-0057 未抽象）。

审计 B1 的处置原则："不整体拆，只把命令转发一簇 Extract Function（闭包工厂
组合根身份保留）"。本轮即该提取的**第一刀**：两个编排 helper + 一个死探针。

## Decision

1. 新增闭包内私有 helper（组合根身份不变，仍定义在 `createEditorHost` 内）：
   - `applyCommandWithCaretSync(command, insertedText, textarea)` —— 承载 N1
     编排（sync→apply→回写→renderActiveEditor），返回 `ApplyCommandResult | undefined`。
   - `renderCurrentPagePreservingEditorFocus(textarea?)` —— 承载 N2 编排
     （抑制 blur-commit→存选区→renderCurrentPage→finally refocus+恢复选区）。
     `textarea` 可选：击键路径传回调实参（与原逐字等价），格式化路径省略时经
     `ensureNodes()?.textarea` 解析（与原逐字等价——textarea 是按 ID 解析的
     单例 DOM 元素，两条路径引用同一节点）。
2. 三个调用点改委托：`onNavigationRequested` / `onBeforeInputRequested` /
   `applyFormatAction`。
3. 清退 `snapshotHostOverlays`：删 `editor_host_view.ts` 定义 + `index.ts`
   死 import（suspend/restore 对仍保留，各有真实调用方）。
4. 补红灯契约 `src/__tests__/editor_host_choreography_dedup.test.ts`（5 例）：
   `api.applyCommand(` 在 index.ts 恰好 1 处（原 2）/ `suppressBlurCommitForRender = true`
   恰好 1 处（原 2）/ `renderCurrentPage('editorVisibility')` 恰好 1 处（原 2）/
   两 helper 存在且各有 ≥2 调用点 / **syncInput 先于 applyCommand 的顺序保留**
   （6281199 修复的实质是顺序，不是代码位置）/ `snapshotHostOverlays` 全 Editor
   桥零残留。

### 行为等价性

- 纯 Extract Function：两 helper 函数体 = 两处原段落的并集搬运；三个调用点
  的执行顺序、实参、副作用全部不变（`renderActiveEditor` 在命令应用后、
  render dance 在 `result?.changed`/`result?.render` 条件内的相对顺序保持）。
- `ensureNodes()?.textarea` 与回调 `textarea` 为**同一 DOM 单例**
  （`editor_host_view.ts` 按 `EDITOR_TEXTAREA_ID` `getElementById` 解析），
  两条路径的 refocus/选区恢复目标一致。
- 纯 TS 改动，未动 Rust/wasm，wasm 产物哈希不变。

## Consequences

### Positive

- "caret 同步命令应用"与"焦点保持重渲染"各只有一份实现；下次修 caret 或
  焦点类缺陷不会出现"改了一处漏了另一处"（ADR-0057 的复制粘贴即前车之鉴）。
- `snapshotHostOverlays` 死探针清退（5 个半月零调用）。
- index.ts 887 → 872 行，且 B1 的提取缝（命令转发簇）开始成形。

### Negative

- 无行为变化；helper 引入约 +50 行声明。

## 门禁与判读

- vitest **320**（318+5-3 收敛计数，63+ 文件；含既有
  `editor_blank_click_commit` / `editor_format_blur_and_render` /
  `editor_in_block_undo` 契约全绿——它们正是本轮提取的行为守护者）/ tsc 0 /
  TS 构建 0 / **E2E editor_bugs 5/5 + desktop_ui_controls 12/12**。
- 本循环纯 TS：无 Rust 改动，无 wasm 重建；E2E 前按 §六 `e2e:build`。

## 关联

- 立项：`docs/architecture-review-2026-10-18.md` §B1（2026-11-01 再审计）。
- 同族：ADR-0042/0044（Extract Function）、ADR-0036（参数对象）、
  ADR-0058（同文件热路径 debris 清退）。
- 行为守护：`editor_blank_click_commit_contract` / `editor_format_blur_and_render_contract` /
  `editor_in_block_undo_contract`（ADR-0061/0057 批次落地的契约）。

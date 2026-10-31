# ADR-0061: 编辑器空白处点击提交与指针事件生命周期管线

## Status

Accepted

## Context

在桌面端富文本/段落编辑交互（ADR-0050）中，用户点击空白区域退出当前编辑块并保留输入（Bug 1）是基本的人机交互契约。
然而在实机回归测试中发现：
1. `src/bridge/editor/editor_host_view.ts` 在隐藏段落层时错误将根交互容器 `nodes.root.style.pointerEvents` 设置为 `'none'`，导致编辑态激活期间页面空白处的所有指针事件直接穿透到底层 Canvas，点击空白无法被捕获；
2. `src/bridge/editor/index.ts` 中的 `onRootPointerDown` 在未命中 block 时直接调用了 `api.discard()`，违背了无损编辑与提交原则；
3. 编辑器缺少视口/滚动容器（`#pdf-scroll-container`）全局空白区域的点击提交监听器；
4. `textarea` 的原生 input 事件被 `composing` 条件严格限制，导致粘贴或直接输入可能在 commit 前脱同步。

## Decision

1. **Root Pointer-Events 永不失活（Inviolable Root Interactivity）**：
   - 确立 `pdf-interaction-root-vector` 为页面级交互权威事件捕获层，`hideInteractionTargets` 仅隐藏 `targetLayer`，严禁修改 `nodes.root.style.pointerEvents = 'none'`。
2. **Hit Miss 严格提交（Commit-on-Miss）**：
   - 重构 `onRootPointerDown`：当未命中有效 block 时，若当前存在活跃编辑态，一律先调用 `await commitEditor()` 提交保存已修改的文字，再退出当前编辑块；严禁在此场景调用 `api.discard()`。
3. **全局视口空白守卫（Outside Pointerdown Guard）**：
   - 在 `createEditorSession` 中注册全局捕获阶段指针监听器 `handleOutsidePointerDown`，精准过滤当前编辑 shell、格式工具栏及工具切换按钮，对视口/滚动区空白点击实现统一退出与提交。
4. **无损文本同步保护网（Double-Safety Text Sync）**：
   - 移除 `editor_host_view.ts` 对 `input` 事件的 `composing` 限制，使所有输入通道均能触发 `api.syncInput`；
   - 在 `commitEditor()` 执行 `api.commit` 之前，比对 `nodes.textarea.value` 与 Rust 侧 `snapshot.draftText`，存在差异时先执行补偿同步，确保可见即所得、输入即保存。
5. **保持编辑模式高亮可用（Continuous Editing Capability）**：
   - 在 `commitEditor()` 提交后显式调用 `api.setEditMode(true)`，保证段落选择框维持就绪状态，支持用户直接连续点击下一段落。

## Consequences

### Positive
- Bug 1（点击空白退出并保留修改）与 Bug 2（首击光标定位）在桌面实机环境全量变绿（3.6s 快速通过）；
- 避免了用户因误点空白导致打字内容丢失的严重体验隐患；
- 统一了单页交互层内部与视口外部的空白点击生命周期。

### Negative
- 全局增加了捕获阶段 pointerdown 监听器，需在 `clear()` 生命周期中严格注销，已通过 `removeEventListener` 防漏治理。

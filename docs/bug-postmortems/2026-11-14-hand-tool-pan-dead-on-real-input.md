# Postmortem: 抓手工具拖拽平移在真实输入下完全失效（B1）

- **日期**: 2026-11-14
- **严重度**: 高（核心阅读交互失效，且 E2E 全绿掩盖）
- **状态**: 本循环修复（pointer 事件驱动）
- **关联**: 2026-11-08 `escape-reset-hand-shield-and-comment-exclusion`（回归来源）、ADR-0063（工具模式单写者）、ADR-0065（编辑宿主组合根不拆）

## 现象

Hand 模式下按住鼠标拖拽页面，视图零位移。滚轮滚动正常（排除滚动体系故障）。
`#pdf-scroll-container` 的 `scrollLeft/scrollTop` 在任何拖拽方式下（页面上、页面外空白、
快速/慢速多步）均不变。

## 帧级取证（CDP 真实输入，WebView2 remote debugging）

1. 滚轮基线：普通 wheel 后 `scrollTop` 67 → 367 ✓（滚动体系正常）。
2. Hand 激活态确认：`pdf-hand-mode-btn` active、`scroller.style.cursor === 'grab'`、
   text-layer `pointer-events: none`（2026-11-08 修复本身生效）✓。
3. **决定性判据**：按住鼠标不放时 cursor 保持 `grab`、未变 `grabbing`。
   `pdf_hand_tool.ts` 的 `onMouseDown` 会立即置 `cursor = 'grabbing'`——cursor 未变
   ⇒ **mousedown 从未到达 scroller 监听**。
4. 命中探测：`document.elementFromPoint(页面区域)` 返回 `#pdf-interaction-root-vector`
   （`pointer-events:auto; z-index:12000` 全页覆盖层）。

## 根因链

1. 编辑宿主交互根 `#pdf-interaction-root-vector` 覆盖整个页面区域，`onRootPointerDown`
   **无条件** `event.preventDefault() + event.stopPropagation()`（无论编辑会话是否激活）。
2. 按 UI Events / Pointer Events 规范，**取消 pointerdown 的默认动作会抑制后续兼容性
   mouse 事件（mousedown/mouseup/click）的派发**（Chromium/WebView2 遵循）。
3. `pdf_hand_tool.ts` 仅监听 `scroller.addEventListener('mousedown', ...)`；而
   interaction-root 是 scroller 的**后代**（root → layer → page-container →
   content-wrapper → scroll-container），root 上的 `stopPropagation` 同时阻断了
   bubble 到 scroller 的路径。
4. ⇒ Hand 模式下（text-layer `pointer-events:none`，事件落到 interaction-root）
   `onMouseDown` 永不执行，`isDragging` 恒 false，拖拽平移死亡。

### 回归来源

2026-11-08 的 text-layer 屏蔽修复（`syncTextLayerHandShield`）之前，Hand 模式下
mousedown 的 target 是 text-layer 元素（pe:auto），事件沿 text-layer → scroller 冒泡
（text-layer 不在 interaction-root 子树内，root 的 swallow 不影响该路径）→ 拖拽可用。
屏蔽修复后事件落点移到 interaction-root，触发本缺陷。**修复引入回归**。

### 为什么 E2E 全绿（合成事件盲区）

`editor_bugs.spec.ts` 等套件用 `dispatchEvent` **手动成对派发** PointerEvent 与
MouseEvent。手动派发绕过浏览器的 pointer→mouse 兼容事件管线（自派发的 mousedown
不经过"pointerdown preventDefault ⇒ 抑制 mousedown"语义），因此 scroller 收得到
合成 mousedown，E2E 无法暴露真实输入路径的断链。**真实输入 = CDP Input 域注入
（isTrusted）与物理键盘鼠标等价；本项目 E2E 此前无任何真实输入覆盖。**

## 修复

`pdf_hand_tool.ts` 改为 **pointer 事件驱动**（Pointer Events 是真实输入的一级事件，
不经兼容事件管线，无法被 pointerdown 的 preventDefault 抑制）：

- 激活时在 `window` 注册 **capture 阶段** `pointerdown` 监听（capture 先于
  interaction-root 的 target 阶段 handler，`stopPropagation` 不影响 capture 路径）。
- target 限定 `closest('#pdf-scroll-container')` 内（页面区域），`button === 0`。
- `pointermove` / `pointerup` 驱动平移与结束；移除 scroller mousedown 旧路径。
- 保留 2026-11-08 的 `detachWindowDragListeners` 中途失活清理语义。

红灯契约：`src/__tests__/hand_tool_pointer_pan_contract.test.ts`（实现前 4/4 红，
实现后 4/4 绿）；`escape_hand_comment_mode_contract.test.ts` CONTRACT 1 的拖拽
触发方式同步订正为 window pointerdown。

## 同会话其他发现（未在本循环修复）

- **B3（高）文本编辑提交后文档视图永不更新**：编辑内容滞留会话草稿（重进可见），
  任何重绘路径（commit 后 / 翻页往返）均绘旧文本。取证指向 `commitResult.data.changed`
  为假 → `renderCurrentPage('default')`。Rust 侧头号嫌疑：
  `editor_controller.rs::patch_is_noop` 的 `new_text == original_text` 误判
  （`sync_editor_input` 先行同步可能污染 `original_text` 取值源）。运行日志无
  chain-trace 输出，实锤需复跑加探针。**下一循环修复。**
- **B2（中）** 重复 `openPdfFile`（打开第二个文件）触发
  `WASM not initialized yet` console error + 未捕获 Promise 异常
  （`isTextEditEnabled → syncTextEditButton`）。文档最终渲染正常，属初始化时序脆弱。
- **B4（低）** 编辑器 textarea 内 Ctrl+A 全选不生效（CDP 键事件 isTrusted，与物理键盘
  等价；同法在页码输入框正常）。疑与编辑器 keydown 处理/`suppressNativeInput` 相关。
- **B5（低）** Highlight 模式状态栏显示 "Drawing tool coming soon."（文案错位）。
- **T8** 批注（comment）模式无 GUI 入口（按钮/右键均无），无法黑盒测试。

## 经验

1. **pointerdown 上无条件 preventDefault 是一把双刃剑**：它抑制原生选择的同时，
   也抑制了全页面的兼容 mousedown——任何仍依赖 mousedown 的功能都会静默死亡。
2. **合成事件 E2E 对"事件管线"类缺陷系统性失明**：需要一条真实输入（CDP Input 域）
   冒烟通道覆盖核心交互（拖拽/点击提交流）。

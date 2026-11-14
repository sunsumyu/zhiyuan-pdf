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

- **B2（中）** 重复 `openPdfFile`（打开第二个文件）触发
  `WASM not initialized yet` console error + 未捕获 Promise 异常
  （`isTextEditEnabled → syncTextEditButton`）。文档最终渲染正常，属初始化时序脆弱。
- **B4（低）** 编辑器 textarea 内 Ctrl+A 全选不生效（CDP 键事件 isTrusted，与物理键盘
  等价；同法在页码输入框正常）。疑与编辑器 keydown 处理/`suppressNativeInput` 相关。
- **B5（低）** Highlight 模式状态栏显示 "Drawing tool coming soon."（文案错位）。
- **T8** 批注（comment）模式无 GUI 入口（按钮/右键均无），无法黑盒测试。
- **运维**：CDP `Page.bringToFront` 触发 tao 0.35.0 event loop panic
  （`cannot move state from Destroyed`）致应用崩溃——取证工具链副作用，勿对
  Tauri 窗口使用；置前改用 Win32 `SetForegroundWindow`。

## B3（高）文本编辑提交后文档视图永不更新 — 2026-11-14（续）第一层修复，第二层待办

### 取证链（[CHAIN] + 逐 canvas 像素 + tile 层铁证）

1. **commit 全部成功**：`[CHAIN] commit.noop-check noop=false textUnchanged=false →
   commit.build ok=true origLen=6 newLen=14 → patch.apply → commit.persist
   totalPatches=1`——早期"patch_is_noop 误判"嫌疑**排除**。
2. **documentMutation 刷新执行**：`[EDIT] refresh.begin → refresh.frame revision=1 →
   refresh.done`，main canvas 重绘出含新文本的帧（逐 canvas 导出实证）。
3. **tile 层（pdf-tile-layer）零动作**：DOM 序在 main canvas 之上的旧瓦片
   （内容=完整旧字，逐 canvas 导出实证）持续遮蔽一切重绘。tile 的 revision 失效
   检查运行在被动的 `tick()` 里，只有滚动/resize/zoom 手势会唤醒——
   **documentMutation 路径没有任何 tile 唤醒点**。
4. **第一层修复（本循环，已验证）**：`refreshDocument` 完成后唤醒 tile 层
   （`notifyTilesAfterMutation` dep → `tileLayer.notifyViewportChanged`）。
   红灯契约 `document_mutation_tile_wake_contract.test.ts`（前红 2 → 后绿 2/2）。
5. **第二层根因（实机复验仍旧字后定位）**：唤醒后 tick 清瓦片并重排，
   但 tile 位图由 **worker 内独立 wasm 实例**渲染（`vector_worker.ts` →
   `wasm.renderPageOffscreen`，`createRenderWasmApi` 新实例）——编辑 patch 存储
   在主线程 wasm 的 thread_local，**worker 实例没有 patch 状态**；RENDER_PAGE
   消息只传 `modelJson/paintPlanJson`（原始文档），而 patch 的 suppress+overlay
   机制（`collect_paragraph_render_overlays`）只存在于主线程 progressive 渲染链
   （`progressive_workflow.rs`）。→ 瓦片重绘出的位图仍是旧字，同 key 同位置
   样式不变，视觉永不更新。

### 剩余修复方向（下一循环，需架构决策）

- 方案 A：RENDER_PAGE 消息携带主线程收集的 overlays（`collect_paragraph_render_overlays`
  结果序列化），worker 渲染时应用 suppress+overlay——worker 协议扩展 + `render_page`
  支持外部注入 overlays。
- 方案 B：patch 应用下沉到 paint plan 构建层（bundle 重建时产出含 patch 的 plan），
  主/worker 渲染自然一致——改动面更大但消除双路径分歧。
- 判据：真实输入下编辑提交 → 截图新字上屏；瓦片 canvas 内容含新文本。

### 经验（B3 补充）

- **同一视觉表面存在两条渲染路径（主线程帧 / worker 瓦片）时，patch 类
  "会话外状态"必须显式跨实例传递**——thread_local 单例在多 wasm 实例下是陷阱。
- `invalidateVectorRenderCache` 失效了 main canvas 体系全部缓存却漏了 tile 层——
  "缓存失效清单"应与渲染路径清单对账。

## 经验

1. **pointerdown 上无条件 preventDefault 是一把双刃剑**：它抑制原生选择的同时，
   也抑制了全页面的兼容 mousedown——任何仍依赖 mousedown 的功能都会静默死亡。
2. **合成事件 E2E 对"事件管线"类缺陷系统性失明**：需要一条真实输入（CDP Input 域）
   冒烟通道覆盖核心交互（拖拽/点击提交流）。

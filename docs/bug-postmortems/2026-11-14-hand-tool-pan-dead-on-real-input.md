# Postmortem: 抓手工具拖拽平移在真实输入下完全失效（B1）

- **日期**: 2026-11-14
- **严重度**: 高（核心阅读交互失效，且 E2E 全绿掩盖）
- **状态**: 本循环修复（pointer 事件驱动）；同文 §B3 同日完成两层修复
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

- **B2（中）— 同日修复**：~~"重复 openPdfFile 触发"~~ 取证重新定性：readError 是
  **启动期 wasm init 窗口**的历史日志（高负载下 init 变慢时 UI 同步链抢先读取），
  与"第二次装载"无关（复跑两次装载零错误）。真身 = `main.ts` 有意后台并行 init，
  但 `renderCurrentPage → syncTextEditButton → isTextEditEnabled →
  readLegacySnapshot → getSession → getWasmApi` 链无容错 → Uncaught (in promise)；
  `viewer_session.read` 同窗口竞争但有 catch（readError 日志）。**修复**：
  `editor/api.ts::readLegacySnapshot` 在 init 窗口返回 null（"编辑未启用"语义，
  全部调用方已防御 null；对齐 viewer_session.read fallback 先例）。契约
  `editor_snapshot_init_window_contract`（前红 1/2 → 后绿 2/2）。
- **B4（低）— 11-15 精确实验最终定性：非用户可达缺陷，结案不修**。
  逐步排除：①焦点（30×10ms 轮询全程 textarea）✗；②打开初始化窗口（150ms+ 任意
  时点单发 5/5、真 0 延时单发 3/3 全生效）✗；③按键节奏（30ms 间隔模拟 OS key
  repeat 5/5）✗。**唯一复现形态 = CDP 连续 dispatch 的 <10ms 间隔 keydown**
  （10 连发删 4）——OS 物理键盘 repeat ~25-30ms/次 远慢于该阈值，**用户输入形态
  不可达**。Ctrl+A 失效同属该形态（合成连发节奏）。结论：测试工具输入边缘情况，
  产品无需修复；后续 CDP 冒烟若需连续删除，键间加 ≥30ms 间隔即可规避。
- **B5（低）— 同日证伪结案**：单独进入 Highlight 模式（不碰 Draw）3 秒后状态栏
  显示正常文件路径。"Drawing tool coming soon." 是 Draw 占位按钮点击后的 2.5s
  临时文案（`main.ts`），此前截图恰落在 T5 轮转（Draw→Highlight）的残留窗口内
  ——测试时序误读，非缺陷。
- **T8** 批注（comment）模式无 GUI 入口（按钮/右键均无），无法黑盒测试。
- **运维**：CDP `Page.bringToFront` 触发 tao 0.35.0 event loop panic
  （`cannot move state from Destroyed`）致应用崩溃——取证工具链副作用，勿对
  Tauri 窗口使用；置前改用 Win32 `SetForegroundWindow`。

## B3（高）文本编辑提交后文档视图永不更新 — 2026-11-14（续）两层全部修复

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

### 第二层修复（同日完成，方案 A 变体：传递 patch 源而非派生 overlays）

- **Rust**：`ui_state_store.rs::import_persistable_patches`（全量快照替换：clear +
  `apply_patch_maps` 复用，含 snapshot→replacementTarget；不触碰 undo/redo、不 bump
  revision——worker 侧无这些消费者）+ `render/free_api.rs` 两个 wasm 导出
  `exportPersistablePatchesJson` / `importPersistablePatchesJson`。
- **TS**：`renderTileRegion` 的 RENDER_PAGE 消息随帧携带
  `patchesJson`（主线程 wasm 实时导出）；worker 于 `createRenderWasmApi` 后
  幂等导入——worker 走同一 progressive 链（`startProgressiveRender` 内
  `collect_paragraph_render_overlays` 读 patch 存储），suppress+overlay 全链自动复用。
- **契约**：`paragraph_overlay.rs::imported_patches_drive_overlay_collection` /
  `import_replaces_previous_state`（wasm-pack，前红＝编译失败，后绿 33/33）。
- **实机判据达成**（CDP 真实输入，窗口 Win32 置前）：编辑提交后瓦片重绘出
  patch 后文本、旧字零残留；可见文本与 textarea 值逐字符一致
  （`b3layer2_clean_commit.png`）。门禁：wasm-pack 33 / vitest 339 / wasm32 clippy
  0 warning / E2E editor_bugs 7/7。

### 长文本溢出 — 11-22 已修复（垂直扩展语义，用户明示推荐后"继续"推进）

- **根因终版（Live trace 实锤，修正 11-15 的"布局引擎级"粗定性）**：折行机制
  一直存在（`layout_paragraph` + wrap_width = max(src, shell)），但
  `geometry/layout_engine.rs` 注释自认"简单换行判定 (暂不处理单词拆分)"——
  **只在 run 边界断行、run 内部永不折**。编辑 draft 是单个超宽 run（1044px）
  且处于行首（旧行首 run 永不下移）→ 整行溢出裁剪。此前"白遮罩失配/残留"
  均为该单行溢出的次级表象。
- **修复**：`layout_paragraph` 实现 run 内贪心词折行——fit 的 run 走原快路径
  （零回归）；超宽 run 切词元（拉丁词 + 尾随空格 / CJK 逐字），贪心装行，
  行尾修剪悬空空格，单词元超行宽逐字硬断；跨 run 避头尾"拉字入行"语义保留；
  每行段重建 char_origins/char_widths（逐字度量，相对 origin_x 同源约定）。
  draft/persisted/worker 三条绘制链共用 layout_paragraph，折行自动一致；
  caret 计划从 layout 派生，跨折行行光标自动跟随。
- **契约**：5 例（词边界折行 / 硬断不丢字符 / 纵向 baseline 堆叠 / fit 快路径
  回归 / CJK 逐字）——前红 4（回归守卫先绿）→ 后绿 7/7。
- **实机判据达成**（CDP 真实输入）：97 字符 draft 以 9 行窄行纵向扩展绘制，
  词边界整齐、零字符丢失、尾行正确拼接源后缀；与下方页面对象重叠 =
  已拍板的垂直扩展语义（PDF 绝对定位，不重排）。
- **门禁**：core **294**（289+5）/ clippy 双目标 0w / wasm-pack 33 / vitest 341 /
  E2E editor_bugs 7/7 / e2e:real 全绿。
- **已知余项**（后续按需）：draft 行高与源行高一致但遮罩区仍按源行数计算
  （折行行落在源区域下方的页面对象上属语义内重叠，无需扩遮罩）；justify
  对齐对折行段的间距分配未专门调优。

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

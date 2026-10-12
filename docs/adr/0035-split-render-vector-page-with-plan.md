# ADR-0035: 拆 renderVectorPageWithPlan——层渲染管线 Extract Function

## Status

Accepted

## Context

复核（`docs/refactoring-review-2026-10-06.md` §二 过长函数/过大模块、§六
第二批）点名：

> TS：renderVectorPageWithPlan 508 行（vector_host.ts:338-845，**含 233 行
> 内嵌闭包**）……**处置：第二批 Extract Function + Introduce Parameter
> Object。**

`renderVectorPageWithPlan` 是**最高风险区**（AGENTS.md：缩放渲染管线）的单
入口：core 解析 → pdf-viewer-ui paint plan → Rust canvas 绘制 → DOM canvas
的 TS 编排端。取证（2026-10-12）确认其实际为 `vector_host.ts:351-850`，结构
四段：

| 段 | 行 | 职责 |
|---|---|---|
| 前置 | 351-457 | wasm 初始化、bundle 解析（abort→`{aborted:true}`）、stale 预中止、viewport 盒参数 |
| 盒呈现 | 459-505 | `resolveCanvasCssBox` + `applyViewportCanvasFrame`（主 canvas 盒归 presenter，ADR-0010） |
| **层渲染管线** | **507-739** | **`const renderLayer = async (…) => {…}` 内嵌闭包，233 行** |
| 尾派发 | 741-849 | `resolveRenderExecutionPlan` → skip / base / detail 分支 + 终局返回 |

### 内嵌闭包的捕获面

`renderLayer` 捕获外层 ~15 个绑定：`refs, imageCacheMap, plan, model,
paintPlan, dpr, bundleChanged, pageIndex, frameToken, deferVisiblePresent,
pendingPresents, isPipelineStale, displayWidth/Height, viewportLeft/Top/Width/
Height`。逐一核对写入方向：闭包**只写 `pendingPresents`（数组 push，无重绑
定）**，其余全为读——故可安全提取为模块级函数 + 显式参数对象（Introduce
Parameter Object），`pendingPresents` 以引用传入共享。

### 风险面

- **abort 契约**：`{aborted:true}` 的每条返回路径（stale 预中止、cache
  before-present、progressive、before-layer-present）必须逐条保留。
- **帧缓存**：`readViewportFrameCache` / `touchFrameCacheEntry` /
  `storeFrameCacheEntry` / `writeViewportFrameCache` 语义不变。
- **progressive 委派**：`renderViewportProgressiveIfNeeded` 的 18 参调用不变。
- **deferred present 队列**：`deferVisiblePresent`（硬编码 `true`）下
  `pendingPresents.push` 的条目形状不变。
- **几何所有权**：本函数**不写任何像素/几何盒**（盒归 presenter /
  CanvasTransformOwner / DetailOverlayOwner，ADR-0010/0024/0034）——纯
  dispatch/abort 编排，提取不动几何。

## Decision

1. **Extract Function**：把 233 行 `renderLayer` 闭包提取为模块级
   `async function renderVectorLayer(ctx, layerPlan, layerViewportLeft,
   layerViewportTop, layerViewportWidth, layerViewportHeight)`。
2. **Introduce Parameter Object**：新增 `type VectorLayerRenderContext`，
   承载原闭包捕获的只读绑定 + `pendingPresents`（引用共享）+
   `isPipelineStale`（回调）。`bundle.documentRevision` 在调用侧求值为
   `documentRevision` 传入。
3. 调用点改为 `await renderVectorLayer(layerCtx, baseLayerPlan!, 0, 0,
   displayWidth, displayHeight)` / `await renderVectorLayer(layerCtx,
   detailLayerPlan!, viewportLeft, viewportTop, viewportWidth,
   viewportHeight)`——base/detail 两次调用共享同一 `layerCtx`。
4. 补源码哨兵 `src/__tests__/vector_host_layer_extraction.test.ts`（5 例）：
   主函数不再含 `const renderLayer = async` 闭包 / 模块级
   `renderVectorLayer` 存在 / 主函数两次调用它 / 主函数 ≤340 行 / 提取函数
   保留 abort+cache+progressive+present 契约。

### 行为等价性

- 提取是**纯移动**：闭包体逐字节搬入新函数，唯一文本改写是
  `bundle.documentRevision` → 解构的 `documentRevision`（同一值）。TS 编译
  通过（`tsc` 0 error）。
- 全量 E2E **19/19** 通过，含 `zoom_gesture_frame_contract`（每帧网格对齐
  连续）、`zoom_detail_overlay_geometry`（detail 补丁不越界）、
  `zoom_tile_band_uniformity`（tile 收敛）、`zoom_reknock_cadence`（渲染完成
  流经手势与尾段）——最高风险区帧级契约全绿佐证时序未变。

## Consequences

### Positive

- 主函数从 ~500 行降至 **283 行**（`vector_host.ts:351-633`），内嵌 233 行
  闭包消除；层渲染管线成为独立、可单测的模块级函数。
- 捕获面显式化（`VectorLayerRenderContext`）——读者一眼看清管线依赖哪些
  状态，替代隐式闭包捕获。
- 复核 §二 该条 + §六 第二批「拆 renderVectorPageWithPlan」兑现。

### Negative

- 无行为变化；净增约 59 行（参数对象类型 + 调用侧 ctx 构造 + 文档注释）。

## 门禁与判读

- core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest **216**
  （211+5 哨兵）/ tsc 0 / TS 构建 0 / **全量 E2E 19/19**。
- 本循环仅改 TS → wasm 产物哈希不变；TS bundle 哈希变化为预期。
- 无 Rust 变更 → E2E 前无需 `wasm:pdf-viewer-ui` 重建，仅 `e2e:build`
  （改 TS 后仍须重建前端产物）。

## 关联

- 复核条目：`docs/refactoring-review-2026-10-06.md` §二 过长函数/过大模块、
  §六 第二批。
- 前序：ADR-0009/0010（呈现公式 / CanvasTransformOwner）、ADR-0024
  （DetailOverlayOwner）、ADR-0034（backCanvas 单写者）——本 ADR 不动几何，
  上述所有权边界原样保留。
- AGENTS.md 最高风险区（缩放渲染管线）、死门禁 2（单写者铁律，本函数不写
  几何）。

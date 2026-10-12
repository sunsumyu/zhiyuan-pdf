# ADR-0036: renderViewportProgressiveIfNeeded 位置参收敛为参数对象

## Status

Accepted

## Context

复核（`docs/refactoring-review-2026-10-06.md` §二 过长函数/过大模块）点名：

> TS：……renderViewportProgressiveIfNeeded **18 参（15 个可选位置参数）**。
> ……**处置：第二批 Extract Function + Introduce Parameter Object。**

`renderViewportProgressiveIfNeeded`（`vector_host.ts`）是渐进 / 手势直绘
viewport 渲染的入口。取证（2026-10-12）确认签名为 **17 个位置参数、14 个
可选**：

```
refs, imageCacheMap, useViewportTile, frameToken?, preferProgressiveLayer?,
path?, pageIndex?, model?, paintPlan?, zoom?, viewportLeft?, viewportTop?,
viewportWidth?, viewportHeight?, revision?, isOverlayRender?,
isGestureDirectRender?
```

唯一调用点（`renderVectorLayer` 内）按位传 17 个裸实参。过长可选位置参数列表
的问题：新增/删除一个参数会**静默错位**其后每一个实参；调用点一长串
`…, layerViewportLeft, layerViewportTop, layerViewportWidth, viewportHeight,
documentRevision, isOverlayRender, isGestureDirectRender` 可读性差（哪个是哪个）。

本文件已有 `TileRegionRenderParams` 对象参数惯例（`renderTileRegion`），本 ADR
把渐进渲染入口对齐该惯例。

### 风险与边界

- 纯形状改动：参数对象承载**同一组值**，函数体不变（顶部按同名解构为局部
  变量），abort 契约 / worker postMessage / progressive 策略 / blit 全不动。
- 仅一个调用点，无外部消费者；`ViewportProgressiveRenderParams` 导出便于
  未来测试/复用。

## Decision

1. 新增 `export type ViewportProgressiveRenderParams`，逐字段承载原位置参数
   （同类型、同可选性）。
2. 签名收敛为 `async function renderViewportProgressiveIfNeeded(params:
   ViewportProgressiveRenderParams)`；函数体顶部按同名解构——**其余代码逐字节
   不动**。
3. 调用点改为传对象字面量，字段名显式（`zoom: layerPlan.renderZoom`、
   `revision: documentRevision` 等）。
4. 补源码哨兵 `src/__tests__/viewport_progressive_params_object.test.ts`（4 例）：
   参数列表仅 1 项且为 `params:` / `ViewportProgressiveRenderParams` 类型存在 /
   调用点传对象字面量且无旧位置形式 / abort+worker+policy+blit 契约保留。

### 行为等价性

- 纯形状改动：`git diff` 显示函数体零改动，仅签名与调用点改写（`tsc` 0
  error）。
- 全量 E2E **19/19** 通过，含 `zoom_gesture_frame_contract`、
  `zoom_reknock_cadence`（手势直绘 / 渐进渲染的帧级契约）、
  `zoom_tile_band_uniformity`——证明渐进/直绘路径行为未变。

## Consequences

### Positive

- 消除 17 位置参数（14 可选）的错位脆弱性与可读性问题；调用点字段名自解释。
- 与 `TileRegionRenderParams` 惯例一致。

### Negative

- 无行为变化；净增约 25 行（类型声明 + 解构 + 文档注释）。

## 门禁与判读

- core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest **220**
  （216+4 哨兵）/ tsc 0 / TS 构建 0 / **全量 E2E 19/19**。
- 本循环仅改 TS → wasm 产物哈希不变；TS bundle 哈希变化为预期。改 TS →
  先 `e2e:build`。

## 关联

- 复核条目：`docs/refactoring-review-2026-10-06.md` §二 过长函数/过大模块、
  §六 第二批。
- 前序：ADR-0035（拆 renderVectorPageWithPlan——本函数的调用方）。
- AGENTS.md 最高风险区（缩放渲染管线）。

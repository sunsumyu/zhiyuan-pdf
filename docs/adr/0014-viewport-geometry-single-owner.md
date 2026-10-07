# ADR-0014: 视口几何的单一所有者（帧内合并同步读取）

## Status

Accepted

## Context

### CPU profile（CDP，2026-10-01，ADR-0013 之后）

`getBoundingClientRect` 自耗时 **~100ms/手势**，是渲染（`drawImage` 13ms）的
近 8 倍，也是剩余阻塞的第二大项。按调用栈归因：

| inclusive | 调用栈 |
|---|---|
| **47.9ms** | `getBoundingClientRect` ← `buildRequest` ← `peek`/`schedule`/`followUp`（**每次渲染 ~6 次**） |
| 27.6ms | ← `E`（viewport 相关读） |
| 14.6ms | ← `resolveHostScrollRefresh` ← scroll 监听 |

### 结构性根因（铁律 §2）

视口几何（scroll container 的宽高/dpr）没有 owner：`frame_plan.ts` 的
`buildRequest`、`pdf_layout_sync.ts` 的 `syncLayoutBox`、`tile_layer` 的
两处、`zoom_controller` 各自 `getBoundingClientRect()`。同一帧内这些读会重复
发生（一次渲染 6 次），而**每次同步几何读都会在样式脏时强制 reflow**。

关键在于：这些读取**几乎总是同一个值**——scroll container 的尺寸只在
窗口 resize（或侧栏切换）时变化，缩放本身不改它。读的是"当前布局结果"，
却每次重新触发布局计算。

这与 ADR-0010（transform 三写者）、ADR-0011（可见性六写者）同类：
**多个读者无缓存、无 owner，重复付出同步布局成本**。

## Decision

### 1. `ViewportGeometry` 单一所有者（`src/bridge/viewer/viewport_geometry.ts`）

```ts
export type ViewportGeometry = { width: number; height: number; dpr: number };

createViewportGeometry({ getScrollContainer }): {
    read(): ViewportGeometry;   // 缓存命中则零布局读
    invalidate(): void;         // 标脏，下次 read 重新测量
}
```

- `read()` 首次测量后缓存；`clientWidth/clientHeight` 为主，`rect` 仅作 0 兜底。
- `invalidate()` 由**帧边界**驱动：窗口 `resize` 监听 + tile 层 rAF tick 首行。
  一帧内 N 次读 → **1 次测量**。

### 2. 所有调用点收敛

- `frame_plan.ts::buildRequest` → `getViewportGeometry().read()`
- `pdf_layout_sync.ts::syncLayoutBox` → 同上
- 其余 `getBoundingClientRect` 保持（不在热路径的：editor、probe 等）

### 3. 正确性

- resize 监听保证窗口变化后必重新测量；
- tile 层每帧 `invalidate()` 保证侧栏切换等同帧内的布局变化被吸收；
- 测量值在一帧内恒定，与"渲染读同一帧几何"的语义一致。

## Consequences

### 验证（修复后，2026-10-01，CDP 同手势三轮对比）

| 自耗时（含） | ADR-0013 后 | + 视口所有者 | + PROF 免 IPC |
|---|---|---|---|
| `getBoundingClientRect` | 100.4ms | 21.4ms | **19.4ms** |
| `fetch`（诊断 IPC） | 69.8ms | 76.4ms | **78.9ms**¹ |
| `buildRequest`（`r`） | — | 76.4ms | **62.3ms** |
| busy 总量（非 idle） | 575ms | 581ms | **491ms** |

¹ `fetch` 余量来自 `present`/LAYOUT 通道的 INFO 级事件，仍走终端 sink；
`r` 余量来自 `scrollLeft/scrollTop` 读取（脏布局时的固有 reflow）。

- rAF 帧间隙 **>40ms 的帧从 25 个降到 1 个**（190ms，为最高 zoom 的最终
  settle 全页渲染，一次性），**p50 = 20ms**。
- 回归：wasm-pack **15/15**、vitest **126/126**、zoom E2E **8/8**
  （帧契约漂移 max 0.00%、表面契约 0 空白 0 闪烁）、clippy 0 warnings。
- 配套：`ViewerSession::read` 的 `readSnap` 诊断原为 `verboseOnly` 但
  `JSON.stringify` 被急切求值（最热读路径上的纯浪费），已改为仅在 verbose
  开启时序列化。

### Positive

1. 每次渲染的几何读从 ~6 次降到 ≤1 次/帧，`getBoundingClientRect`
   100→19ms；`readSnap` 急切 stringify 移除。
2. PROF 探针不再逐条 IPC（设计意图本就是"in-page history 为权威探针源"）。
3. 与 ADR-0010/0011 同一范式（单所有者 + 缓存 + 显式失效），铁律 §2 收敛。
4. 契约测试锁定"帧内单次测量"与"热路径经 owner 读取"，防回归。

### Negative / 技术债

1. 失效是**显式**的：新增会改变 scroll container 尺寸的 UI（如新侧栏）必须
   调用 `invalidateViewportGeometry()`（侧栏切换已接线；resize 已监听）。
2. `present`/LAYOUT 通道的 INFO 事件仍逐条 IPC（~79ms/手势），可批量化。
3. `buildRequest` 的 `scrollLeft/scrollTop` 读取（~62ms/手势）是脏布局下的
   固有 reflow，根治需"读写分批"（reads-before-writes）重构，另立 ADR。

## 修订注记（2026-10-07）— 补 offset 读口，消 4 处热路径旁路

### 缘起

重构审查报告 §一.5（2026-10-06）指出：本 ADR 只把 scroll container 的
**尺寸**（`clientWidth/Height` + dpr）收进了 owner，**偏移**读却仍散落热路径
——`tile_layer.ts:302/708`（可见窗口调度 + moved 检测）与
`zoom_controller.ts:110`（wheel 事件锚点）各持一份原始
`getBoundingClientRect()`。违反铁律 §2「每项几何能力只有一个 writer/reader」：
同一个"容器相对可见窗口"被三处独立重算。

### 决定：owner 扩两个**新鲜**读口

```ts
readViewportRect(): { left, top, width, height }                 // scroll container 客户矩形
readPageViewportOffset(): { x, y, w, h, pageWidth, pageHeight }  // 页面容器相对可见窗口
```

- `readViewportRect()` 取代 `zoom_controller` 的 `scrollContainer.getBoundingClientRect()`；
  其尺寸部分改走既有缓存 `read()`（尺寸缓存语义不变）。
- `readPageViewportOffset()` 取代 tile_layer 两处 `sRect.left − cRect.left` 组合，
  并顺带返回 `pageWidth/pageHeight`（原 `cRect.width/height`，调用方以它判空返回）。

### 为什么这两个读口**不缓存**（与 `read()` 的关键区别）

尺寸只在 resize/侧栏切换时变（帧边界可失效）；**偏移依赖 scroll 位置**——
页面容器在固定 scroll container 内随滚动滑动，其客户矩形**逐帧移动**。而
scroll 由 Rust 跨语言直接写（`raf_loop` 锚点滚动、`raf_committed` 提交帧；
见 ADR-0020「为什么不引入 scroll 缓存 owner」），TS 侧**没有**失效信号。若把
offset 也帧缓存，tile_layer 的 moved 检测会冻结、漏判本帧发生的滚动——
正是 ADR-0020 拒绝 scroll 缓存 owner 的同一理由。故 offset 读口每次**新鲜**
测量（两读/调用，与旧内联代码等量，零新增 reflow）。

### 正确性论证（等价替换）

- `scheduleViewportTiles`：旧 `cRect.width<=0` 早退 → 新 `off.pageWidth<=0`；
  `vx=sRect.left−cRect.left` → `off.x`；`vw=Math.max(1,sRect.width)` → `off.w`
  （`off.w` 已在 owner 内 `max(1,·)`）。逐值等价。
- `tick` moved 检测：旧 else 分支读同两 rect 组合，新读同一 owner 方法——
  两个消费者现**共用同一读数**，不可能再对"可见窗口"产生分歧。
- `zoom_controller`：`viewportX=clientX−rect.left` 用 `readViewportRect().left`；
  `viewportWidth=clientWidth||rect.width` 用 `read().width||rect.width`。等价。

### 验证

- 契约 `src/__tests__/viewport_geometry.test.ts`：新增 4 例（`readViewportRect`
  取值、`readPageViewportOffset` 组合、**新鲜性**——改容器 left 无需
  `invalidate()` 即反映、无容器降级 page 0）+ 1 例源扫描（tile_layer /
  zoom_controller 均无 `getBoundingClientRect(`，且各调对应新方法）。
- 门禁见 HANDOFF 同批记录（vitest/tsc + zoom E2E 全套件）。

### 附带更正

本 ADR 上文「`invalidate()` 由帧边界驱动：窗口 `resize` 监听 + tile 层 rAF
tick 首行」的**后半句与现状不符**：grep 全仓 `invalidateViewportGeometry` /
`.invalidate()`，viewer-geometry 的失效点只有 `main.ts`（侧栏切换）与
tile_layer 的 `resize` 监听，**无 per-frame invalidate**。尺寸缓存的实际
失效边界 = resize / 侧栏切换（二者皆非热路径），这也正是尺寸可缓存、
offset 不可缓存的分界。源码头注释已同步更正。

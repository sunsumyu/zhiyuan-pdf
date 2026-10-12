# ADR-0034: backCanvas 盒子单写者——presenter 让位 DetailOverlayOwner

## Status

Accepted

## Context

复核（`docs/refactoring-review-2026-10-06.md` §一 死门禁违例 #6）点名：

> `vector_canvas_host.ts:118-119` | backCanvas left/top 与 DetailOverlayOwner
> 双写者（ADR-0024 批准的时序契约）| ⏳ 呈现公式收拢时合一（第二批）

这是**最后一条未处置的死门禁 #2（单写者铁律）违例**。AGENTS.md 规定：
backCanvas（视口补丁）left/top/transform 视觉映射 → `DetailOverlayOwner`
（ADR-0024）。

### 取证（2026-10-12）

backCanvas 盒子的全部写者：

| 写者 | 位置 | 写什么 | 何时 |
|---|---|---|---|
| presenter `presentViewportCanvasFromSource` | `applyCanvasCssBox(presentCanvas,…)`（`presentCanvas = useViewportTile ? backCanvas : mainCanvas`） | raw base 空间 left/top/width/height | 每次 detail present |
| presenter `applyViewportCanvasFrame` | `applyCanvasCssBox(refs.backCanvas,…)` | raw base 空间 left/top | `!deferVisibleFrame` 分支 |
| **DetailOverlayOwner**（ADR-0024 唯一写者） | `detail_overlay_owner.ts` | 视觉空间 left/top/transform + base width/height | present / 每 tick sync |

ADR-0024 §2 当时把职责切成「raw box → presenter，视觉映射 → owner」——**两者都
写 left/top**，这正是单写者铁律要禁的双写。ADR-0024 §4 自陈：
「backCanvas 的 left/top 现在有两个相邻写点（presenter raw box → owner 视觉
映射覆盖）……若未来有人在 present 之后又写 raw box，会复现冻结」。

关键事实：`DetailOverlayOwner.present(rect, zoom, visual)` **在同一 JS turn
内写完整盒子**——base 空间 `width/height`（`writeBaseBox`）+ 视觉空间
`left/top/transform`（`writeMapping`）。即 presenter 的 detail 盒子写在 owner
被调用时**必然被完全覆盖**，是冗余的第二写者。

`deferVisiblePresent` 是 `vector_host.ts:408` 的硬编码 `const = true`，
故 `applyViewportCanvasFrame` 内的 `!deferVisibleFrame` 分支（含 backCanvas
raw 写）**是死代码**——ADR-0024 §4 已确认，但保留未删。

### 风险与边界

- 改动只碰 TS 呈现层，**零 Rust 变更**（wasm 产物哈希不变）。
- 主 canvas 的 raw box 写**必须保留**——`CanvasTransformOwner` 只写
  transform，box 由 presenter 装（ADR-0010 契约）。只有 detail 表面的 box
  归属 owner。
- 契约已有 `detail_overlay_owner.test.ts`（7 例，含混乱时序不变量）+
  `zoom_detail_overlay_geometry.spec.ts`（E2E 帧级，含变异校验）护住几何。

## Decision

1. **`presentViewportCanvasFromSource`**：盒子写 gated 于 `!useViewportTile`
   ——只有主 canvas 分支写 raw box；detail（backCanvas）分支不再写，交给
   `DetailOverlayOwner`。
2. **`applyViewportCanvasFrame`**：删掉 `!deferVisibleFrame` 分支里的
   `applyCanvasCssBox(refs.backCanvas, …)`（死代码 + 潜在双写者），并加注释
   防止该常量被翻转时双写者复活。
3. 补源码哨兵 `src/__tests__/detail_overlay_single_writer.test.ts`（4 例）：
   presenter 不写 backCanvas 盒 / `presentViewportCanvasFromSource` 只对主
   canvas 写盒（恰好一处，且 gated）/ `applyViewportCanvasFrame` 不写
   backCanvas 盒 / `DetailOverlayOwner` 仍是 left/top/transform 的写者。
4. 同步修订 `zoom_anti_flash.test.ts` 里钉住旧双写结构的断言。

### 行为等价性

owner 在同 turn 写完整盒子，故 presenter 的 detail 盒写被删**不改变任何可见
像素**——同一 turn 内 owner 的 `present` 立即覆盖。E2E 帧级契约
（`zoom_detail_overlay_geometry` 等）与 `detail_overlay_owner.test.ts` 全绿
佐证。

## Consequences

### Positive

- **死门禁 #2 违例清零**：backCanvas left/top 回归单写者（DetailOverlayOwner）。
- 消除 ADR-0024 §4 自陈的「冻结复现」隐患：presenter 不再有 raw box 写点，
  即使将来有人翻转 `deferVisiblePresent` 也不会复活双写。
- 写者表与 AGENTS.md 死门禁 2 的表述一致（不再有「批准的例外」）。

### Negative

- 无。改动是删除冗余写 + gated 一处写，语义等价。

## 门禁与判读

- core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest 211（207+4 哨兵）/
  tsc 0 / TS 构建 0 / **全量 E2E 19/19**。
- 本循环仅改 TS → wasm 产物哈希不变；TS bundle 哈希变化（
  `index-DvAlMJnR.js`）为预期。
- `zoom_wasm_binary.test.ts` 的 mtime 哨兵在改动后可能因 wasm「变旧」报红——
  本循环无 Rust 变更，属墙钟假阳性，重建即消。

## 关联

- 复核条目：`docs/refactoring-review-2026-10-06.md` §一 死门禁违例 #6、
  §六 第二批。
- 前序：ADR-0024（DetailOverlayOwner，本 ADR 兑现其单写者承诺）、ADR-0010
  （CanvasTransformOwner，主 canvas box 仍归 presenter）、ADR-0011
  （PresentationSurfaceOwner，可见性）。
- AGENTS.md 死门禁 2（单写者铁律）。

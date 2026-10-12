# ADR-0037: 清退 stageViewportCanvasFromSource 纯转发别名

## Status

Accepted

## Context

复核（`docs/refactoring-review-2026-10-06.md` §五 审查误报更正 #2）记录：

> **stageViewportCanvasFromSource 不是死代码**：vector_host.ts:634/719 在用；
> 它是与 presentViewportCanvasFromSource 同签名的纯转发别名，属**改名合并
> 候选**（第二批）。

取证（2026-10-12）：`vector_canvas_host.ts` 内两个函数签名逐字相同（`refs,
sourceCanvas, viewportWidth, viewportHeight, useViewportTile, viewportLeft=0,
viewportTop=0`），`stageViewportCanvasFromSource` 的函数体是**裸转发**：

```ts
export function stageViewportCanvasFromSource(refs, sourceCanvas, …): void {
    presentViewportCanvasFromSource(refs, sourceCanvas, …);
}
```

调用点仅 2 处（均在 `vector_host.ts`，现位于 ADR-0035 提取后的
`renderVectorLayer` 内）。`presentViewportCanvasFromSource` 是 canonical 名
——ADR-0034 单写者哨兵（`detail_overlay_single_writer.test.ts`）钉的即是它。
别名制造「一个函数两个名字 + 一次跳转」，无任何行为差异。

## Decision

1. 删除 `stageViewportCanvasFromSource` 声明（`vector_canvas_host.ts`）。
2. `vector_host.ts` 的 2 处调用点改调 `presentViewportCanvasFromSource`，并从
   import 列表移除已删别名。
3. 补源码哨兵 `src/__tests__/stage_alias_retirement.test.ts`（3 例）：别名声明
   不存在 / 全 `src/`（除 `__tests__`）无任何引用 / canonical presenter 在原
   调用点被调用。

### 行为等价性

- 纯改名合并：`git diff` 仅显示别名声明与 import 行删除 + 2 处调用改名，无
  其他改动（`tsc` 0 error）。
- 全量 E2E **19/19** 通过（含 `zoom_gesture_frame_contract`、
  `zoom_detail_overlay_geometry` 等 present 路径帧级契约）。

## Consequences

### Positive

- 消除「一函数两名 + 一次跳转」；present 路径只有一个名字，读者不再追问两者
  差异。
- 复核 §五 #2 的「改名合并候选」兑现。

### Negative

- 无。纯别名删除。

## 门禁与判读

- core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest **223**
  （220+3 哨兵）/ tsc 0 / TS 构建 0 / **全量 E2E 19/19**。
- 本循环仅改 TS → wasm 产物哈希不变；TS bundle 哈希变化为预期。改 TS →
  先 `e2e:build`。

## 关联

- 复核条目：`docs/refactoring-review-2026-10-06.md` §五 审查误报更正 #2。
- 前序：ADR-0034（单写者哨兵钉 canonical 名）、ADR-0035（本别名的调用点被
  提取进 `renderVectorLayer`）。
- AGENTS.md 最高风险区（缩放渲染管线）。

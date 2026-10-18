# ADR-0046: 删除 frame_plan `buildRenderRequest` 逐字重复别名包装

## Status

Accepted

## Context

架构体检（`docs/architecture-review-2026-10-18.md` §A4）记录：

> `frame_plan.ts:210` `buildRenderRequest` — 逐字重复别名
> `function buildRenderRequest(displayZoom, renderReason='default'){
>   return buildRequest(displayZoom, renderReason); }` 与 `buildRequest` 逐字同体，
> 唯一区别是 `buildRequest` 的 `renderReason` 有默认值。

取证（2026-10-18）：

- `buildRequest`（`frame_plan.ts:160`）是**唯一真实实现**（读 viewport geometry
  单 owner、单次 scroll 读取、组装 request），`renderReason` 有默认值 `'default'`。
- `buildRenderRequest`（`:210`）函数体只有一行 `return buildRequest(...)`，签名
  与 `buildRequest` **完全一致**（含同样的默认值）。**接口 = 实现，depth = 0**。
- 它是 `FramePlanAdapter` 的公开成员（类型定义 `:116`），被四个外部消费者调用：
  `render_flow.ts:657`、`pdf_runtime.ts:164/234`、`document_edit_api.ts:81/191`
  （经 deps 注入），并在 `editor/index.ts:39` 的 deps 类型中声明。

删除测试：删掉别名 → 调用方仍取到**同一个函数对象**，复杂度不重现。

## Decision

1. 删除 `function buildRenderRequest(...) { return buildRequest(...); }`。
2. 在返回对象里把公开键**别名**到真实实现：
   `buildRenderRequest: buildRequest,`。
3. 订正两个以 `function buildRenderRequest` 作为**切片结束锚点**的旧哨兵：
   - `src/__tests__/build_request_scroll_reads.test.ts`（ADR-0020）
   - `src/__tests__/viewport_geometry.test.ts`（ADR-0014）
   两处 `indexOf('function buildRenderRequest')` 改为 `indexOf('function peek')`
   （别名删除后紧跟 `buildRequest` 的函数即 `peek`）。
4. 新增红灯契约 `src/__tests__/frame_plan_build_request_alias.test.ts`（4 例）：
   真实 builder 只定义一次 / 无 `function buildRenderRequest` 包装 / 公开键仍
   `buildRenderRequest: buildRequest` / 无 `return buildRequest(displayZoom, renderReason)`
   转发体。

### 行为等价性

- **同一函数对象**：`buildRenderRequest` 原体是 `return buildRequest(a,b)`，
  返回的就是 `buildRequest(a,b)` 的返回值；别名后调用 `adapter.buildRenderRequest(a,b)`
  直接执行 `buildRequest(a,b)`。**入参默认值、返回值、DOM 读取次数、副作用全部一致**。
- 旧哨兵的两条断言（ADR-0020 单次 scroll 读取 / ADR-0014 走 geometry owner）
  仍对**同一段 `buildRequest` 源码**断言，语义不变，仅切片结束锚点从已删函数
  改到 `peek`。
- 纯 TS 改动，**未动 Rust / wasm**；wasm 产物哈希不变。

### E2E 波动判读（AGENTS.md §六）

- 首轮 zoom glob：11 passed / 1 failed（`zoom_reknock_cadence.spec.ts`）。
- 按 §六 单跑该 spec：run1 `tailEaseMedianRate=9.70/s`、run2 `14.24/s`、
  run3 **通过**（限值 ≥16/s）。该 spec 自述「at ~17fps the tail ran at 13-16/s
  measured」——是**墙钟节奏采样**，并发 4 worker 下对负载敏感。
- 复跑 zoom glob：**12/12 全绿**。
- 判定：假失败（与 ADR-0040/0044 记录的同一 spec 同一断言抖动一致），非本次
  改动引入。

## Consequences

### Positive

- 消除一个接口=实现的别名包装（审计 §A4 兑现）；`buildRequest` 只有一处实现，
  ADR-0014/0020 的性能约束（单次 scroll 读、geometry owner）只有一个落点，不会再
  出现"改了一份漏了另一份"的漂移风险。
- 公开接口 `FramePlanAdapter.buildRenderRequest` 保持不变，四个消费者零改动。

### Negative

- 无。纯别名，无行为变化。

## 门禁与判读

- vitest **245**（241+4 新哨兵）/ tsc 0 / TS 构建 0 / **E2E zoom glob 12/12**
  （首轮 1 例 reknock 假失败，单跑 2/3 通过、复跑全绿）。
- 本循环未改 Rust：wasm 产物不变（§一 mtime 哨兵仅因重建刷新，哈希一致）。

## 关联

- 立项：`docs/architecture-review-2026-10-18.md` §A4。
- 同族：ADR-0040（frame_plan Rust 包装体去重）、ADR-0020（buildRequest 单次
  scroll 读）、ADR-0014（viewport geometry 单 owner）。

# ADR-0040: 收敛 resolveFramePlan / takeFramePlan 逐字相同的包装体

## Status

Accepted

## Context

复核（`docs/refactoring-review-2026-10-06.md` §二 重复代码「其他」）记录：

> Rust resolveFramePlan/takeFramePlan 函数体逐字相同。

取证（2026-10-13）：`crates/pdf-viewer-ui/src/render/free_api.rs` 的两个 wasm
导出体逐字节相同：

```rust
#[wasm_bindgen(js_name = "resolveFramePlan")]
pub fn resolve_frame_plan(request_js: JsValue) -> JsValue {
    let request: FramePlanRequest = from_value(request_js).unwrap_or_default();
    to_value(&build_frame_plan_result(&request)).unwrap_or(JsValue::NULL)
}

#[wasm_bindgen(js_name = "takeFramePlan")]
pub fn take_frame_plan(request_js: JsValue) -> JsValue {
    let request: FramePlanRequest = from_value(request_js).unwrap_or_default();
    to_value(&build_frame_plan_result(&request)).unwrap_or(JsValue::NULL)
}
```

两者都是 `build_frame_plan_result` 的纯包装（无状态、无副作用、无「take」语义差异
——名字里的 resolve/take 不反映实现差异）。**两个导出都必须保留**：TS 适配器
`src/bridge/render/frame_plan.ts` 分别调用 `renderApi.resolveFramePlan`（:217）与
`renderApi.takeFramePlan`（:227），且 `pkg/pdf_viewer_ui.d.ts` 已冻结这两个
js_name。

## Decision

1. 新增私有 helper `fn frame_plan_response(request_js: JsValue) -> JsValue`，承载
   唯一的包装体。
2. `resolve_frame_plan` / `take_frame_plan` 各自 `frame_plan_response(request_js)`
   委托；两个 wasm 导出与 js_name 不变。
3. 补源码哨兵 `src/__tests__/frame_plan_wrapper_dedup.test.ts`（4 例）：共享 helper
   存在 / 两个导出存活 / 重复体只出现一次 / 两个导出都委托 helper。

### 行为等价性

- 纯 Extract Function：两个导出返回的字节与原先完全一致（同一 helper、同一入参
  转发）。js_name 未变，TS 侧零改动。
- 全量 E2E **19/19** 通过。
- 改 Rust → 按 AGENTS.md §6 先 `npm run wasm:pdf-viewer-ui && npm run e2e:build`
  再跑 E2E。wasm 产物哈希变化为预期（本轮是真实代码变更，非纯再导出）。

### E2E 波动判读（AGENTS.md §6）

首轮全量 E2E 有 1 例失败：`zoom_reknock_cadence.spec.ts`（负载敏感的墙钟断言
`settleLatency` ≤650ms / `tailEaseMedianRate` ≥16/s）。按 §6 单独重跑该 spec：

- 单跑 1：`tailEaseMedianRate` 断言失败（`toBeGreaterThanOrEqual`）。
- 单跑 2/3：**均通过**（20.0/s、19.2/s；settle 439.5ms、587.6ms）。
- 两轮失败的断言**不是同一条**（批量轮 `settleLatency` vs 单跑轮
  `tailEaseMedianRate`）——典型负载抖动，非确定性回归。
- 复跑全量 E2E **19/19** 通过。

判定：假失败（并发 4 worker 下墙钟指标偶发），非本次改动引入。

## Consequences

### Positive

- 复核 §二 重复代码「其他」条目兑现：`build_frame_plan_result` 包装体从 2 份降到
  1 份。
- 两个导出语义本就相同，「一份实现 + 两个命名导出」比「两份逐字拷贝」更难漂移。

### Negative

- 无。纯 Extract Function。

## 门禁与判读

- core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest **235**
  （231+4 哨兵）/ tsc 0 / TS 构建 0 / **全量 E2E 19/19**。
- 本循环改 Rust → wasm 产物重建，哈希变化为预期。

## 关联

- 复核条目：`docs/refactoring-review-2026-10-06.md` §二 重复代码「其他」。
- AGENTS.md §6（E2E 前置与失败定性）、最高风险区（缩放渲染管线）。

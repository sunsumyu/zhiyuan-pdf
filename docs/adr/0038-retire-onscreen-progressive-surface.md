# ADR-0038: 清退 onscreen 渐进渲染面（Rust wasm 侧）

## Status

Accepted

## Context

复核（`docs/refactoring-review-2026-10-06.md` §二 死代码）把
`renderApi.renderPage` / `renderApi.stepProgressiveRender`（onscreen）列为死
代码；第一批（commit fc03940）删掉了 TS 适配器两方法，但**只删了一半**——它们
包裹的 Rust wasm 导出原封不动地留在边缘：

- `render::free_api` 的 `#[wasm_bindgen(js_name = "renderPage")] pub fn
  render_page` 与 `#[wasm_bindgen(js_name = "stepProgressiveRender")] pub fn
  step_progressive_render`；
- `render::wasm_facade` 的 `renderFacadeRenderPage` / `renderFacadeStepProgressive`
  两个包装；
- `render::progressive_workflow` 里被上述导出调用的 onscreen 实现
  `render_page` / `step_progressive_render`（后者内部用
  `CanvasRenderer::new_hijacked(&canvas_id)` 按 DOM id 劫持页面 canvas 直绘）；
- `render::canvas::surface` 的 `CanvasRenderer::new_hijacked`——onscreen 直绘
  的构造器，删掉上面的实现后即成孤儿。

复核 §五 审查误报更正 #3 已把边界钉死：

> **stepProgressiveRenderOffscreen 在 vector_worker.ts:111 在用**：只能删
> onscreen 版。

取证（2026-10-12）：全仓库（`src/` + `tests/` + `src-tauri/` + `index.html`）
grep `renderPage` / `stepProgressiveRender` / `new_hijacked`，除 TS 适配器已删、
只剩新哨兵自身的模式串外**零调用方**。onscreen 路径（直绘页面 canvas）已被
worker 走的 offscreen 路径完全取代：`renderPageOffscreen` /
`stepProgressiveRenderOffscreen`（`vector_worker.ts:111`）/ `startProgressiveRender`
/ `cancelProgressiveRender` 全部存活。

## Decision

1. 删 `render::free_api` 的 `renderPage` / `stepProgressiveRender` wasm 导出，
   及其 use 块里两个随之无用的 `inner_*` 导入。
2. 删 `render::wasm_facade` 的 `renderFacadeRenderPage` /
   `renderFacadeStepProgressive` 包装，并把 use 列表收敛为
   `{cancel_progressive_render, start_progressive_render}`。
3. 删 `render::progressive_workflow` 的 onscreen `render_page` /
   `step_progressive_render` 实现（`render_page_offscreen` /
   `step_progressive_render_offscreen` / `start_progressive_render` /
   `cancel_progressive_render` 保留）。
4. 删 `render::canvas::surface` 的 `CanvasRenderer::new_hijacked`（孤儿构造器）。
5. 补源码哨兵 `src/__tests__/onscreen_progressive_retirement.test.ts`（4 例）：
   onscreen 导出不存在 / onscreen facade 包装不存在 / `new_hijacked` 不存在 /
   LIVE offscreen + lifecycle 面存活。

### 行为等价性

- 被删的全是「无调用方」的导出与实现：TS 侧调用点已在 fc03940 删除，Rust 侧
  导出经 `wasm_bindgen` 生成的 JS 绑定名（`renderPage` / `stepProgressiveRender`
  / `renderFacade*`）在生成产物中一并消失——`crates/pdf-viewer-ui/pkg/pdf_viewer_ui.d.ts`
  已无这三个名字，而 `renderPageOffscreen` / `stepProgressiveRenderOffscreen` /
  `startProgressiveRender` / `cancelProgressiveRender` / `renderFacadeUpdateViewport`
  仍在。
- 全量 E2E **19/19** 通过（含 `zoom_gesture_frame_contract`、
  `zoom_tile_layer_gesture` 等走 worker offscreen 路径的帧级契约）。
- 本循环改 Rust → 按 AGENTS.md §6 先 `npm run wasm:pdf-viewer-ui && npm run
  e2e:build` 再跑 E2E。

## Consequences

### Positive

- onscreen 渐进渲染面（JS 绑定 + facade + 实现 + 劫持构造器）整条链清退，不再是
  「TS 已删、Rust 裸奔」的半拉子状态。
- 单一渲染链（AGENTS.md 死门禁 1）的边界更清晰：页面像素只经 offscreen 渲染，
  不再有「按 DOM id 劫持页面 canvas 直绘」这条与 worker 并行的旁路残骸。
- 复核 §二 与 §五 #3 双双兑现。

### Negative

- 无。纯死代码删除。

## 门禁与判读

- core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest **227**
  （223+4 哨兵）/ tsc 0 / TS 构建 0 / **全量 E2E 19/19**。
- 本循环改 Rust → wasm 产物重建，哈希变化为预期。

## 关联

- 复核条目：`docs/refactoring-review-2026-10-06.md` §二 死代码、§五 #3。
- 前序：commit fc03940（第一批删 TS 适配器半边）。
- AGENTS.md 最高风险区（缩放渲染管线）、死门禁 1（单一渲染链）。

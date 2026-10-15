# ADR-0044: 拆 `build_frame_plan_result`——头/尾 Extract Function + 参数对象

## Status

Accepted

## Context

复核（`docs/refactoring-review-2026-10-06.md` §二 过长函数）记录：

> Rust 仅 3 个超 300 行：parse_content_stream 603、
> build_vector_page_model_from_display_list 379、build_frame_plan_result 312
> （混 render_reason/gesture/DPR 预算/缓存键四职责）。**处置：第二批 Extract
> Function + Introduce Parameter Object。**

前两轮：`build_vector_page_model_from_display_list` 已拆毕（ADR-0042）；
`parse_content_stream`（递归 `match op_str` 状态机，穿 7 个可变参数）取证判定
不做。本轮对象 = **`build_frame_plan_result`**（`crates/pdf-viewer-ui/src/
present/plan_builder.rs`），缩放渲染热路径上最后一个点名函数。

### 取证（2026-10-15）

- **纯规划器**：`grep 'zoom_state\.\w* ='` 空——只读 `zoom_state`，从不回写
  `target_zoom`（ADR-0019 缩放权威单入口）。跨 `ZOOM_STATE`/`present_state`/
  `frame_cache` 三方**读**，无写。
- **安全网**：`plan_tests.rs` 已有 5 例 wasm-bindgen 行为契约（gesture_refresh /
  low_zoom / settle 预算内 / settle 超预算 / phantom 缓存 + 合法复用），逐字
  钉住规划输出，是提取的回归基线。
- **四职责聚集**：复核点名的 render_reason / gesture / DPR 预算 / 缓存键集中在
  **头**（原 22–69 行）与**尾**（原 249–299 行）两簇；中段（几何、缓存复用判定、
  tile 计算、present policy，原 71–247 行）**不属**点名职责，保持内联。
- **热路径洁净**（ADR-0013/0022）：提取不新增任何日志/`JSON.stringify`；头尾两
  段本就无 I/O。

## Decision

按头/尾两簇 Extract Function，中段不动：

| 提取函数 | 职责 | 签名 |
|---|---|---|
| `resolve_render_inputs` | 头：render_reason 归一化（空 → `"default"`）、stable_document_frame 判定、DPR 感知像素预算、解析渲染缩放（`RenderZoomResult`） | `(&FramePlanRequest, &HostZoomState) -> RenderInputs` |
| `resolve_cache_keys` | 尾：解析 base/detail 两个帧缓存键——可复用图层/瓦片保留其原键，否则按 session+scene+有效缓存缩放重建 | `(CacheKeyInputs<'_>) -> (String, String)` |

**Introduce Parameter Object**（复核所提，本轮适用）：

- `RenderInputs { render_reason: String, stable_document_frame: bool, render: RenderZoomResult }`
  ——头段三个产物一次返回，避免多返回值或穿参。
- `CacheKeyInputs<'a> { session_path, session_page, render_scene_key,
  device_pixel_ratio, requires_preview_base_refresh, effective_base_cache_zoom,
  effective_detail_cache_zoom, reusable_base_layer, reusable_detail_tile, tile }`
  ——尾段 10 项输入收敛为单参数对象（含借用），与 ADR-0036 的
  `ViewportProgressiveRenderParams` 同型。

主函数 `build_frame_plan_result` 从 **322 → 263 行**（含签名；中段几何/present
编排保留，故降幅小于 ADR-0042 的纯函数）。两 helper 均 `pub(crate)`（wasm
契约测试需跨模块引用）。

### 逐字节保留行为

- `resolve_render_inputs` 的头段逻辑（含 ADR-0012 `gesture_refresh`、
  ADR-0016 DPR 预算、`resolve_render_zoom_result` 调用）**原样搬移**，仅把
  中间量 `max_render_pixels` 作为局部变量消费（不对外暴露——它不是编排层产物，
  仅喂给 `RenderZoomRequest`）。
- `resolve_cache_keys` 的尾段逻辑原样搬移：`requires_preview_base_refresh`
  为真 → 重建 base 键（ADR-0023：可复用键已陈旧）；否则优先可复用图层键。
  detail 键同理优先可复用瓦片键。
- 中段（几何、`find_reusable_*`、`resolve_present_policy`、stable 帧各 flag
  门控）逐字未动。

## Consequences

### Positive

- 复核 §二「Rust 超长函数」三去其二（前两轮 ADR-0042 + 本轮）；仅余
  `parse_content_stream`（已取证判定不做）。
- 头/尾两簇各自命名、可单独测试：新增 4 例 wasm-bindgen 行为契约钉住
  reason 归一化 / 预算派生 / 缓存键选择语义。
- 未触碰缩放权威（ADR-0019）与单写者铁律（ADR-0010/0011/0024）——纯只读提取。

### Negative

- 无。纯 Extract Function + Parameter Object，行为逐字节保留。

## 门禁与判读

- core 284 / wasm 契约 **29**（25 基线 + 4 契约）/ vitest **236** /
  tsc 0 / TS 构建 0 / **E2E zoom glob 12/12**。
- clippy：`pdf-viewer-core` native + wasm32、`pdf-viewer-ui` **wasm32**、
  `pdf-viewer-standalone` native 均 0 warning（`pdf-viewer-ui` 为 wasm-only
  crate，native 目标结构上不适用，故取其 wasm32 目标）。
- 中间迭代：首版 `RenderInputs` 暴露 `max_render_pixels` 字段触发
  `-D dead-code`（编排层不消费）——移除该字段，契约改断其**可观测效果**
  （viewport-tile 翻转），符合「只暴露编排层真正消费的产物」。
- 本循环改的是 `crates/pdf-viewer-ui` 运行时代码 → 按 §一/§六 已
  `npm run wasm:pdf-viewer-ui && npm run e2e:build` 后再跑 E2E。

## 关联

- 复核条目：`docs/refactoring-review-2026-10-06.md` §二 过长函数。
- 相关 ADR：ADR-0042（前轮 Extract Function）、ADR-0035/0036（Extract Function
  + Parameter Object 范式）、ADR-0012/0016（头段所载手势/预算逻辑）、
  ADR-0019/0023（缩放权威与缓存条目↔位图约束，本 ADR 明确遵守）。
- 宪法 AGENTS.md §三（改缩放渲染管线前必读 0010/0011/0014/0019/0023/0026）。

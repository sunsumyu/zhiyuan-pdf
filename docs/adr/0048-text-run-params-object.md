# ADR-0048: 文本绘制接口收缩为参数对象（draw_text_run 12 参 Data Clumps）

## Status

Accepted

## Context

架构体检（`docs/architecture-review-2026-10-18.md` §C1）记录（Fowler:
**Data Clumps** + 接口过宽）：

> `canvas/renderer.rs:9` `draw_text_run` 12 个位置参 + `draw.rs:21/61` 各带
> `#[allow(clippy::too_many_arguments)]`。`font_name/font_weight/font_style`
> 恒同行（一个 `FontSpec` 类型呼之欲出）；`x/baseline_y/font_size/scale_x` 是
> `TextRunPlacement`。三处 `too_many_arguments` 是接口宽度自白。

取证（2026-10-18，实际行号已随前序循环漂移）：

| 函数 | 原签名 | 调用点 |
|---|---|---|
| `draw_text_run_core`（`canvas/draw.rs:62`） | **15 参**（含 `coordinate_mode`） | 6 处 |
| `CanvasRenderer::draw_text_run`（`canvas/renderer.rs:9`） | **13 参**（含 `&self`） | 1 处 |
| `render_run_standalone`（`canvas/draw.rs:23`） | 14 参 | **`#[wasm_bindgen]` 导出，TS 边界** |

参数天然成四簇：content(`text`) / placement(`x, baseline_y, font_size,
scale_x`) / style(`color, font_name, font_weight, font_style, is_underline`) /
paint(`render_mode, char_origins`)。6 个调用点都按位堆裸实参，新增一个参数会
静默错位其后全部实参。

### 边界约束（关键）

`render_run_standalone` 是 **`#[wasm_bindgen]` 导出**——wasm-bindgen 不支持
结构体参数，其扁平参数列表是**冻结的公开 ABI**（`pkg/pdf_viewer_ui.d.ts` 已
生成 14 参签名）。因此本 ADR **不动 wasm 导出签名**，只让它内部组装 spec。

## Decision

1. 新增 `pub(crate) struct TextRunDrawSpec<'a>`（`canvas/draw.rs`），12 字段：
   `text, x, baseline_y, font_size, scale_x, color, font_name, font_weight,
   font_style, is_underline, render_mode, char_origins`。借用字段保持原零拷贝
   调用点。
2. `draw_text_run_core(ctx, dpr, spec, coordinate_mode)` —— **15 → 4 参**，删
   `#[allow(clippy::too_many_arguments)]`；函数体顶部按字段解构，其余代码
   逐字节不动。
3. `CanvasRenderer::draw_text_run(&self, spec)` —— **13 → 2 参**，删 allow。
4. 6 个调用点改为传 `TextRunDrawSpec { … }` 结构体字面量。
5. `render_run_standalone` **签名不变**（保留 allow + 14 扁平参），函数体改为
   内部构造 `TextRunDrawSpec` 再委托。
6. 补红灯契约 `src/__tests__/text_run_params_object.test.ts`（5 例）：
   `draw_text_run_core` ≤4 参 / `draw_text_run` ≤2 参 / 两处均无
   `too_many_arguments` / `TextRunDrawSpec` 存在且含 12 字段 / wasm 导出仍 14
   扁平参且保留 allow。

### 行为等价性

- 纯形状改动：所有字段值逐一同源搬运（`text`/`color`/`font_name` 等借用
  引用不变），函数体除顶部解构外**零改动**。
- **wasm ABI 逐字不变**：`pkg/pdf_viewer_ui.d.ts` 的
  `render_run_standalone(ctx, dpr, text, x, baseline_y, font_size, color,
  font_name, font_weight, font_style, is_underline, scale_x, render_mode,
  char_origins?)` 未变（构建后核对）。
- 覆盖文本绘制的两条路径：编辑 overlay（`canvas_overlay` + `CanvasRenderer`）
  与页面/vector 绘制（`page.rs` / `vector.rs`）——E2E `editor_bugs`（编辑输入
  保真）+ zoom 全量跑通。

## Consequences

### Positive

- 消除 15 参 / 13 参两个宽接口与两处 `too_many_arguments` 自白；调用点字段名
  自解释，新增字段不再有静默错位风险。
- 四簇语义显式化（content/placement/style/paint），为将来进一步拆
  `FontSpec`/`TextRunPlacement` 留出缝。
- wasm 边界零影响。

### Negative

- 无行为变化；每个调用点从"一长串裸实参"变为"带字段名的结构体字面量"，
  行数略增（可读性换行数）。

## 门禁与判读

- core **284** / clippy 双目标（core native+wasm32、ui wasm32、standalone
  native）**0 warning** / wasm 契约 **29** / vitest **254**（249+5 哨兵）/
  tsc 0 / TS 构建 0 / **E2E editor_bugs 1/1 + zoom glob 12/12**。
- 改 Rust → 先 `wasm:pdf-viewer-ui && e2e:build`（§六）；wasm 产物哈希变化为
  预期（真实代码变更）。

### E2E 波动判读（AGENTS.md §六 / §四）

- 首轮 zoom glob 11/12（`zoom_reknock_cadence` 失败，`tailEaseMedianRate`
  14.9/s < 16）。单跑 2 次：14.9/s 失败、通过——同一墙钟节奏断言抖动。
- 再次 glob 仍 11/12（同 spec）；检查 `$TEMP` 又累积 27 个 `scoped_dir*`、
  8.0G，清理后复跑 **12/12 全绿**。
- 判定：环境性假失败（临时盘 + 4 worker 并发），非本次改动引入。

## 关联

- 立项：`docs/architecture-review-2026-10-18.md` §C1。
- 惯例：ADR-0036（TS 参数对象）、ADR-0035（Introduce Parameter Object）。
- AGENTS.md 单一渲染链：本改动只重排绘制入口的参数形状，**未新增任何绘制
  路径、未引入 TS 补绘**。

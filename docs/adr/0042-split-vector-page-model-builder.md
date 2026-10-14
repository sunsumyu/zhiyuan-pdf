# ADR-0042: 拆 `build_vector_page_model_from_display_list`——按 Phase 缝 Extract Function

## Status

Accepted

## Context

复核（`docs/refactoring-review-2026-10-06.md` §二 过长函数）记录：

> Rust 仅 3 个超 300 行：parse_content_stream 603、
> build_vector_page_model_from_display_list 379、build_frame_plan_result 312
> （混 render_reason/gesture/DPR 预算/缓存键四职责）。**处置：第二批 Extract
> Function + Introduce Parameter Object。**

三个点名函数取证（2026-10-14）：

| 函数 | 位置 | 性质 | 判定 |
|---|---|---|---|
| `parse_content_stream` | `src-tauri/.../pdf_read/content_parser.rs` | 巨型 `match op_str` 状态机，唯一大块是 `Do` arm（含 XObject/图像/Form **递归**），需穿 7 个可变参数（doc/flat_resources/res_cache/state/objects/text_runs/obj_counter） | 最高风险（递归解析热路径），本轮不做 |
| `build_frame_plan_result` | `crates/pdf-viewer-ui/src/present/plan_builder.rs` | 缩放渲染热路径（ADR-0013 逐帧多次调用），跨 `ZOOM_STATE`/`present_state`/`frame_cache` 三方共享态 | 最高风险区（缩放管线），本轮不做 |
| **`build_vector_page_model_from_display_list`** | `src-tauri/src/infrastructure/pdf/vector_engine.rs` | **纯函数**：入参仅 `&PageDisplayList`，无 `doc`、无全局态、无 I/O；内部是 8 个显式编号 Phase 的线性管线 | **本轮对象** |

选后者：纯函数、Phase 边界清晰、已有 `#[cfg(test)]` 运行载体
（`page_intermediate_service.rs::tests` 锁定 `"Total:42"` 聚合行为），是三者中
唯一「提取缝干净且可写行为型契约」的。

## Decision

按既有 Phase 注释把三个代码块 Extract Function 为模块级私有 helper，主函数从
**433 → 55 行**（原复核计 379 行，因含行间注释与 `Do` 内联块计法不同；以本仓
实际为准）：

| 提取函数 | 行数 | 职责 | 签名 |
|---|---|---|---|
| `aggregate_text_runs` | ~134 | Phase 1：同线同风格 `StyledRun` 聚合为一个文本对象 | `(runs: &[StyledRun], page_index: u16, render_objects: &mut Vec<RenderObject>)` |
| `infer_layout_blocks` | ~116 | Phase 5：竖向聚类成段落块 + 推断 alignment/role/indent | `(render_objects: &mut [RenderObject], page_index: u16)` |
| `compress_palette` | ~95 | Phase 6/7：大页调色板压缩（索引化重复色/字体）+ 严格 z 序重排 | `(render_objects: &mut Vec<RenderObject>) -> VectorPalette` |

**逐字节保留行为**（纯 Extract Function，无参数对象——三块各自闭合，无需引入
参数对象；复核所提「Introduce Parameter Object」不适用，强行引入属过度设计）：

- `aggregate_text_runs` 改收 `&[StyledRun]` 而非消费 `text_runs`（内部
  `to_vec()` 复制），并把原 `if !text_runs.is_empty()` 守卫改为函数首行 early
  return——对外可见行为不变。
- `infer_layout_blocks` 由原 `{ … }` 块提升为函数，`if !text_objs.is_empty()`
  改为 early return。
- `compress_palette` 把原 `palette_colors`/`palette_fonts` 两个局部变量与结尾的
  `VectorPalette { … }` 构造收敛为返回值。
- 主函数删除冗余的 `let text_runs = display_list.text_runs.clone();`（唯一消费者
  `aggregate_text_runs` 现自行复制；`text_runs` 名与参数 `runs` 不再需要）。

### 行为等价性

- 纯函数、零 I/O、零全局态——提取不改变任何输入/输出。
- 新增 4 例 `#[cfg(test)]` 行为契约（`vector_engine::tests`）钉住聚合/分块/调色板
  语义；既有 `page_intermediate_service` 集成测试（`"Total:42"`）继续通过。
- 全量 `cargo test -p pdf-viewer-standalone --lib` **146 通过**。
- 本循环未触碰 `crates/pdf-viewer-ui` / `pdf-viewer-core` 运行时代码（仅 `src-tauri`
  原生侧）→ 与既有基线（ADR-0041）一致的 wasm 行为；pkg 重建仅因 §一 mtime
  哨兵需要。

## Consequences

### Positive

- `build_vector_page_model_from_display_list` 从 433 行降到 55 行，回归为可读的
  Phase 编排；三段逻辑各自命名、可单独测试。
- 复核 §二「Rust 超长函数」三去其一（最安全的一个）。
- 新增 4 例行为契约，为后续若处理另两个函数提供回归基线。

### Negative

- 无。纯 Extract Function，行为逐字节保留。

## 门禁与判读

- core 284（含并发方 `rag` 模块新增）/ **`cargo test -p pdf-viewer-standalone
  --lib` 146**（142 基线 + 4 契约）/ clippy（`-p pdf-viewer-standalone`
  native）0 warning / wasm 契约 25 / vitest **236** / tsc 0 / TS 构建 0 /
  **E2E zoom glob 12/12**。
- E2E 波动判读（§6）：首轮批量 1 例假失败，捕获复跑 **12/12** 全绿——4-worker
  并发负载抖动。
- §一 mtime 哨兵（`zoom_wasm_binary.test.ts`）曾红：pkg 早于并发方对
  `pdf-viewer-core` 的改动；`npm run wasm:pdf-viewer-ui` 重建后绿。

## 关联

- 复核条目：`docs/refactoring-review-2026-10-06.md` §二 过长函数。
- 相关 ADR：ADR-0035/0036（前批 Extract Function + Parameter Object）。
- 宪法 AGENTS.md §三（改缩放渲染管线前必读）；本 ADR 明确**未**触碰缩放管线。

# Postmortem: PDF 矢量显示准确性缺陷（丢曲线 `c`/`v`/`y`、多子路径粘连、丢线帽线接与 `even-odd` 填充规则）

- **日期**: 2026-12-13
- **严重度**: 高（圆角矩形、图标、徽标、签名曲线消失；复合镂空图形被粘连填实；`1 w` 等整数线宽被忽略；`lineCap`/`lineJoin`/`miterLimit`/`s`/`b`/`b*` 语义丢失）
- **状态**: 本循环修复（Phase 1：打通 `content_parser.rs` → `NativePathModel` / `VectorPathObject` → `canvas/vector.rs` 的完整矢量渲染链路）

## 现象与根因

1. **缺失全部三次 Bézier 曲线操作符（`c`, `v`, `y`）**：
   - `src-tauri/src/infrastructure/pdf/pdf_read/content_parser.rs` 仅解析 `m`/`l`/`h`/`re`，完全未处理 ISO 32000-1 §8.5.2 的 `c`（`x1 y1 x2 y2 x3 y3`）、`v`（`x2 y2 x3 y3`，第一控制点为当前点）、`y`（`x1 y1 x3 y3`，第二控制点为终点）。
   - `crates/pdf-viewer-ui/src/render/canvas/vector.rs:86-100` 的 `draw_path_object` 仅认 `"move"` / `"line"` / `"close"`，忽略 `"bezier"`，即使 `src-tauri/src/infrastructure/pdf/models.rs:103` 的注释已预留 `"bezier"`。
2. **`simplify_path_segments` 把多子路径 `move` 合并成 `line`**：
   - `src-tauri/src/infrastructure/pdf/font/path.rs:34-39` 判断 `if seg.command == "move" || seg.command == "line"` 时直接把所有后续 `"move"` 压入同一个 `current_poly`，`flush_poly` 输出时只有第 0 个点是 `"move"`，其余子路径的起点被强行改写成 `"line"`，导致复合图标/环形洞之间产生伪连线。
3. **丢弃 `s`/`b`/`b*` 闭合、`w`/`M` 整数操作数、线帽/线接/斜接与 `even-odd` 填充规则**：
   - `content_parser.rs:43, 58` 对 `w`（`line_width`）与 `M`（`miter_limit`）仅调用 `as_float()`，遇到整数（如 `1 w`）静默丢失。
   - `content_parser.rs:380-419` 未把 `state.line_cap` / `state.line_join` / `state.miter_limit` 写入 `NativePathModel`，未对 `s`/`b`/`b*` 补 `close`，未记录 `even_odd`（`f*`/`B*`/`b*`）。
   - `crates/pdf-viewer-core/src/models/vector.rs:15-33` 的 `VectorPathObject` 缺少 `line_cap`/`line_join`/`miter_limit`/`even_odd`，`canvas/vector.rs:83-114` 也未调用 `set_line_cap` / `set_line_join` / `set_miter_limit` / `fill_with_canvas_winding_rule`。

## 修复方案

1. `src-tauri/src/infrastructure/pdf/font/path.rs`：遇到新的 `"move"` 时先 `flush_poly(&mut current_poly, &mut result)` 再开启新子路径。
2. `src-tauri/src/infrastructure/pdf/models.rs` 与 `crates/pdf-viewer-core/src/models/vector.rs`：`NativePathModel` 新增 `even_odd: bool`（`#[serde(default)]`）；`VectorPathObject` 补齐 `line_cap`、`line_join`、`miter_limit`、`even_odd`（均为 `#[serde(default)]` 保证向后兼容）。
3. `src-tauri/src/infrastructure/pdf/pdf_read/content_parser.rs`：
   - 为 `w` / `M` 兼容整数操作数；
   - 实现 `c` / `v` / `y` 三次 Bézier 曲线（跟踪 `current_point` 经 CTM 变换后写入 `"bezier"` 段，含 3 个控制/终点 `[c1, c2, end]`）；
   - 在绘制操作符中：对 `s`/`b`/`b*` 补 `"close"`，写入 `line_cap`、`line_join`、`miter_limit`、`even_odd`（`op_str.ends_with('*')`）。
4. `crates/pdf-viewer-ui/src/render/canvas/vector.rs`：
   - `draw_path_object` 补齐 `"bezier"` → `bezier_curve_to`、`set_line_cap`、`set_line_join`、`set_miter_limit`，并根据 `path.even_odd` 选择 `CanvasWindingRule::Evenodd` / `Nonzero`。

## 红灯契约（修复前全红 → 修复后全绿）

1. `src-tauri/tests/integration_tests.rs`：`content_parser_preserves_bezier_curves_subpaths_line_styles_and_evenodd`
2. `src-tauri/src/infrastructure/pdf/font/path.rs`：`simplify_path_segments_preserves_multiple_subpaths_and_bezier`

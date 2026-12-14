# Postmortem: PDF 裁剪路径操作符 `W` / `W*` 未接入 `q`/`Q` 裁剪栈

- **日期**: 2026-12-14
- **范围**: `src-tauri/src/infrastructure/pdf/pdf_read/graphics_state.rs`、`content_parser.rs`、`models.rs`、`crates/pdf-viewer-core/src/models/vector.rs`、`crates/pdf-viewer-ui/src/render/canvas/vector.rs`
- **关联阶段**: 渲染准确性 Phase 4（继 Bézier/线样式/`even-odd` `300dd34` 与虚线/图片矩阵/下划线 `689beca` 之后）

## 现象与根因

- `content_parser.rs:209` 仅注释标记 `"W" | "W*" => { /* clipping intent only */ }`，在 `n` 或绘制操作符执行时直接丢弃裁剪路径。
- `GraphicsState` 无 `clip_paths` 栈，无法随 `q`/`Q` 保存与恢复裁剪区域。
- `NativePathModel`/`NativeImageModel` 与 `VectorPathObject`/`VectorImageObject` 未携带裁剪路径，`draw_path_object` 与 `draw_image_object` 均未调用 Canvas `clip()` / `clip_with_canvas_winding_rule(Evenodd)`，导致圆角头像遮罩、图表绘图区裁剪、装饰背景截断等内容溢出边界。

## 修复设计（遵循 PDF 1.7 §8.5.4）

1. 使用 `pending_clip: Option<bool>` 暂存 `W`（`Some(false)`）或 `W*`（`Some(true)`）。
2. 在紧随其后的路径结束/绘制操作符（`n`、`S`、`s`、`f`、`F`、`f*`、`B`、`b`、`B*`、`b*`）中，若 `pending_clip` 非空且 `current_segments` 非空，将简化后的路径段与 `even_odd` 标志压入 `state.clip_paths`。
3. `state.clip_paths` 位于 `GraphicsState` 内，`q`/`Q` 自动保存与恢复裁剪栈。
4. 在 `NativePathModel` / `NativeImageModel` 与 `VectorPathObject` / `VectorImageObject` 上透传 `clip_paths`（`skip_serializing_if = "Vec::is_empty"` 与 `serde(default)`，无裁剪时零 JSON 开销）。
5. 抽取 `trace_path_segments` 复用于路径绘制与 `apply_clip_paths`，在 `save()`/`restore()` 内按顺序应用所有裁剪路径。

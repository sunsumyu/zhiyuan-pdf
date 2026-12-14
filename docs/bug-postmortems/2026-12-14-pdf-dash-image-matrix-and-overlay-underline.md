# Postmortem: PDF 虚线操作符、图片仿射矩阵与编辑 Overlay 下划线丢失

- **日期**: 2026-12-14
- **范围**: `src-tauri/src/infrastructure/pdf/pdf_read/graphics_state.rs`、`content_parser.rs`、`models.rs`、`crates/pdf-viewer-core/src/models/vector.rs`、`crates/pdf-viewer-ui/src/render/canvas/vector.rs`、`canvas_overlay.rs`
- **关联阶段**: 渲染准确性 Phase 2（继 Phase 1 Bézier/线帽/线连接/even-odd `300dd34` 之后）

## 现象与根因

1. **虚线路径变成实线**：
   - `GraphicsState` 未记录 PDF 图形状态操作符 `d`（`[d1 d2 ...] phase d`）。
   - `content_parser.rs` 忽略 `"d"`，且 `NativePathModel` / `VectorPathObject` 无 `dash_array` / `dash_phase` 字段。
   - `draw_path_object` 未调用 `set_line_dash` / `set_line_dash_offset`，所有虚线边框、分割线、图表辅助线均被绘制为实线。
2. **旋转/翻转图片渲染为轴对齐正放矩形**：
   - `content_parser.rs` 已在 `NativeImageModel` 上记录 CTM 的 `a, b, c, d, e, f`，并在 `NativeVectorPageModel::flip_y` 中执行了 `img.f = h - img.f`。
   - 但 `VectorImageObject` 丢失了 `a, b, c, d, e, f` 字段；`draw_image_object` 只调用轴对齐的 `draw_image_with_*_and_dw_and_dh(img, x, y, width, height)`，导致旋转/镜像/斜切图片方向错误。
   - 坐标变换推导（PDF `[0,1]×[0,1]` 左下角原点 → HTML Canvas `[0,1]×[0,1]` 左上角原点，且 `img.f` 已翻转）：
     - `ctx.transform(a, -b, -c, d, e + c, f - d)`
     - 再执行 `draw_image(..., 0.0, 0.0, 1.0, 1.0)`。
3. **编辑态 Overlay 下划线丢失**：
   - `crates/pdf-viewer-ui/src/render/canvas_overlay.rs:396` 在 `draw_text_run` 调用处硬编码了 `is_underline: false`，而非读取 `run.style.is_underline`，导致带下划线的文本在实时编辑预览中丢失下划线。

## 修复原则

- **契约先行**：先写 `integration_tests.rs` 虚线解析红灯测试与 `src/__tests__/pdf_phase2_rendering_contracts.test.ts` 源码契约并确认红灯，再做最小实现。
- **零双倍翻转**：`NativeVectorPageModel::flip_y` 已翻转 `img.f`，`VectorPageModel::flip_y` 仅在接收未翻转模型时执行，必须与 `img.y` 语义一致，不引入二次翻转。
- **快速路径保留**：轴对齐且无翻转图片（`|b| <= 1e-4 && |c| <= 1e-4 && a >= 0 && d >= 0` 或未提供矩阵 `a == 0 && b == 0 && c == 0 && d == 0`）仍走原有 `draw_image(..., x, y, width, height)` 快速路径，保持历史行为完全兼容。

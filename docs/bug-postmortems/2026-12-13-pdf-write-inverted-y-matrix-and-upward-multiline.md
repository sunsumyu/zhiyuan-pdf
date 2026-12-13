# Postmortem: PDF 写回使用 Y 轴翻转矩阵导致外部阅读器倒字及多行向上堆叠

- **日期**: 2026-12-13
- **严重度**: 高（写回后的 PDF 在符合 ISO 32000-1 的外部阅读器中文字上下倒置，且多行段落与下划线坐标方向同时反转）
- **状态**: 本循环修复（移除延迟文本块的 Y 轴翻转 `cm`，统一在 PDF 原生 Y-Up 用户空间输出文本矩阵、多行基线与下划线）

## 现象

1. **外部阅读器倒字**：`emit_deferred_text_block`（`src-tauri/src/infrastructure/pdf/pdf_write/emitters.rs:140-150`）在延迟文本块开头压入 Y 轴翻转矩阵 `1 0 0 -1 0 page_height cm`，而 `emit_text_line_ops`（`emitters.rs:58-68`）继续输出 `d = +1.0` 的 `Tm` `[h_scale, 0, 0, 1.0, adj_tx, adj_ty]`。
   - 合成文本渲染矩阵 `Trm = CTM × Tm` 的垂直分量为 **`trm[3] = -1.0 < 0`**（违反 ISO 32000-1 §9.4.4 文本正立约定）。
   - 标准 PDF 阅读器（Chrome / Edge / Acrobat / PDFium / MuPDF）会将写回字形沿基线上下镜像颠倒；纸鸢自身读路径因 `content_parser.rs:359` 对 `(font_size * trm[3]).abs()` 取了绝对值且前端用 Canvas2D 绘制而掩盖了该缺陷。
2. **多行与位移方向反转**：`reflow.rs:500, 508-509` 先用 `ay = page_height - trm[5]` 转成 Y-Down，再减去 `(line.baseline_y - first_base) * psy`（`> 0`）：
   - 对 612×792 页面上基线在 `trm[5] = 700` 的 24pt 文本（行高 `1.2` → 行距 `28.8pt`），第 0 行在 Y-Down `92`（即 PDF Y-Up `700`），第 1 行算得 `ly = 92 - 28.8 = 63.2`，经 `cm` 翻转后落回 PDF Y-Up `792 - 63.2 = 728.8`——**第 2 行反而跑到了第 1 行上方**（向上堆叠而非向下换行）。
3. **下划线位置语义耦合翻转空间**：`emitters.rs:93` 使用 `adj_ty + adj_font_size * 0.12`，仅在 `cm` 翻转下才位于基线下方；切换为 PDF 原生 Y-Up 后必须改为 `adj_ty - adj_font_size * 0.12`。

## 修复方案

彻底移除延迟文本块的 Y-Down `cm` 翻转，全链路在 **PDF 原生 Y-Up 用户空间**发射：

1. `src-tauri/src/infrastructure/pdf/pdf_write/emitters.rs`：
   - `emit_deferred_text_block` 不再压入 `cm [1, 0, 0, -1, 0, page_height]`，并移除无用的 `page_height` 形参；
   - `emit_text_line_ops` 保持正立 `Tm [h_scale, 0, 0, 1.0, adj_tx, adj_ty]`，将下划线纵坐标改为 `adj_ty - (adj_font_size * 0.12)`。
2. `src-tauri/src/infrastructure/pdf/pdf_write/reflow.rs`：
   - `patch_atomic_reflow_recursive` 直接取 `ay_pdf = trm[5]`（原生 PDF Y-Up 基线，自动兼容源内容流是否含翻转 `cm`），向下换行与 `displacement_y` 均在 Y-Up 空间做减法：
     `ly = ay_pdf - patch.displacement_y.unwrap_or(0.0) - ((line.baseline_y - first_base) * psy)`。
   - 清理未使用的 `page_height` 形参与 `PdfCoordinateSpace` 导入。
3. `src-tauri/src/infrastructure/pdf/pdf_write/mod.rs`：
   - 同步移除 `apply_batch_reflow_to_doc` 中已无调用方的 `page_size` / `page_height` 读取与传递。

## 红灯契约（`src-tauri/tests/integration_tests.rs`，修复前全红 → 修复后全绿）

1. `reflow_emits_upright_text_matrix_and_downward_multiline_baselines`：验证写回后 `run.d > 0.0`、首行 `ty ≈ 700.0`、次行 `second.ty < first.ty` 且行距 `≈ 28.8`。
2. `reflow_emits_underline_below_baseline_in_pdf_y_up`：验证下划线路径 Y 严格小于文本基线 `ty`（`run.ty - path_y ≈ 24.0 * 0.12`）。
3. `reflow_emits_upright_text_when_source_stream_uses_y_flip_cm`：验证当源流自身使用 `1 0 0 -1 0 792 cm` 翻转坐标系时，写回延迟块仍以正立 `run.d > 0.0` 落在正确 Y-Up 基线 `700.0` 并向下换行。

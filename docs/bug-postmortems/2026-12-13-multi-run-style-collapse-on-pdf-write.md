# Postmortem: PDF 写回将同行多样式 `new_runs` 折叠为单一样式

- **日期**: 2026-12-13
- **严重度**: 中高（P1；同一行内存在不同颜色、字号或局部下划线的 `LayoutRun` 时，Canvas 预览层按 run 渲染正常，但保存写回 PDF 时整行被折叠为首个 run 的颜色、字号与整行下划线）
- **状态**: 本循环修复（将 `patch_atomic_reflow_recursive` 从按行单次发射改为按 `line.runs` 逐 run 发射，并让 `break_text_into_lines` 按各 run 的 `font_size` 测量宽度）

## 现象与根因

1. `src-tauri/src/infrastructure/pdf/pdf_write/reflow.rs:535-556` 对 `layout.lines` 每行只构造一个 `PersistedTextLinePlan`：
   - 文本取 `line.text`（拼接整行）；
   - 颜色取 `resolve_line_color(line)`（仅首个非空 run 的颜色）；
   - 下划线取 `resolve_line_underline(line)`（`any(is_underline)`，局部加下划线会扩散到整行）；
   - 字号统一使用 `state.text.font_size * psy`，忽略 `run.style.font_size`。
2. `src-tauri/src/infrastructure/pdf/font/layout.rs:46-48` 调用 `layout_paragraph` 时，测宽闭包忽略了 `style.font_size`，始终按外层行字号测宽。

## 修复方案

1. `src-tauri/src/infrastructure/pdf/font/layout.rs`：在 `layout_paragraph` 测宽闭包中优先使用 `style.font_size`（`> 0.0` 时）。
2. `src-tauri/src/infrastructure/pdf/pdf_write/reflow.rs`：
   - 遍历 `line.runs` 为每个非空 run 独立生成 `PersistedTextLinePlan`，水平起点 `tx = lx + run.origin_x * psx`，宽度 `width = run.width * psx`，字号取 `run.style.font_size`（回退 `state.text.font_size`），颜色取 `run.style.color`（回退 `#000000`），下划线取 `run.style.is_underline`；
   - 使用单调递增的 `run_seq` 作为 `line_seq`，确保 `emit_deferred_text_block` 的 `(patch_idx, line_seq)` 去重集合不会误丢同行后续 run。

## 红灯契约（`src-tauri/tests/integration_tests.rs`，修复前红 → 修复后绿）

- `reflow_preserves_per_run_color_font_size_and_underline_on_same_line`

# Postmortem: `canvas_overlay.rs` 残留白底遮罩 `fill_rect("#ffffff")` 违反单一渲染链铁律

- **日期**: 2026-12-13
- **严重度**: 高（违反 `AGENTS.md` §〇.1 与 `docs/architecture-principles.md` §1「严禁白底遮罩“修复”未抑制对象」；在彩色底纹、表格填充、深色页眉等 PDF 上编辑段落时会直接挖出一块白色矩形破洞）
- **状态**: 本循环修复（移除 `draw_persisted_paragraph_overlay_page` 的 `#ffffff` `fill_rect` 白底遮罩，完全交由 `effective_page_plan` 的文本与行装饰抑制链路负责）

## 现象与根因

1. `crates/pdf-viewer-ui/src/render/canvas_overlay.rs:316-324` 在 `draw_persisted_paragraph_overlay_page` 中硬编码绘制白色矩形遮罩：
   ```rust
   renderer.ctx.set_fill_style_str("#ffffff");
   renderer.ctx.fill_rect(
       source_replacement_bbox.left as f64,
       source_replacement_bbox.top as f64,
       replacement_width as f64,
       replacement_height as f64,
   );
   ```
2. 注释声称用于隐藏文字下方的背景路径对象，但实际上：
   - 源文本与行内装饰性路径（下划线/删除线等）已由 `crates/pdf-viewer-core/src/render/effective_page_plan/`（`vector_plan.rs`、`source_suppression.rs`、`path_suppression.rs`）在渲染前完成精准抑制，并将 `ParagraphOverlay` 插入原文本所在 z-order；
   - 同文件 `draw_active_editor_shell_overlay_page`（`L276`）已实现无白底遮罩（`fillsPageCanvas = false`）；
   - 保留 `fill_rect("#ffffff")` 不仅属于被禁止的视觉补丁链，还会破坏页面原有的非装饰性彩色背景块与底纹。

## 修复方案

1. **移除白底遮罩**：删除 `canvas_overlay.rs:316-324` 的 `set_fill_style_str("#ffffff")` 与 `fill_rect(...)`，并将调试事件从 `shell-occlusion` 更新为无遮罩语义（`fillsPageCanvas = false`）。
2. **补充架构契约守卫**：新增 `src/__tests__/canvas_overlay_no_white_occlusion.test.ts`，在 Vitest 契约层锁定 `canvas_overlay.rs` 不再出现 `#ffffff` 或 `fill_rect` 白底遮罩，防止回流。

## 红灯契约（修复前红 → 修复后绿）

- `src/__tests__/canvas_overlay_no_white_occlusion.test.ts`

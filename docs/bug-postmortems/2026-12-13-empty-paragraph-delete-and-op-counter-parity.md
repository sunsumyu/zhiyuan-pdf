# Postmortem: 空段落删除保存静默丢失与读写路径 `obj_counter`/文本状态漂移

- **日期**: 2026-12-13
- **严重度**: 高（清空整段或列表项文字后保存失效，原文字完整残留；含 `'`/`"` 或非 Image/Form `Do` 操作符的 PDF 在写回时命中错误对象或 Y 基线错位）
- **状态**: 本循环修复（补全 `region_materializer` 空删除放行、`reflow` 空文本快速静音跳过，以及读写双侧 `'`/`"` 与非 Form `Do` 的计数/文本状态对齐）

## 现象与根因

1. **空段落/列表项删除在物化阶段被静默跳过**
   - `src-tauri/src/infrastructure/pdf/region_materializer.rs:216-221` 中 `is_valid_paragraph_patch` 判定条件为：
     `is_valid_patch_target(patch) && (has_structured_paragraph_snapshot(patch) || has_non_empty_snapshot_text(patch) || !patch.new_text.trim().is_empty())`。
   - 当用户将段落或列表项全部删空（`new_text == ""`）且 `snapshot` 缺失或内部 `text` 为空、`lines` 为空时，尽管 `target_indices` 与 `original_text` 有效，仍被归类为 `invalid-structure` 并跳过物化，保存后原文本未静音，删除完全丢失。
   - 同时 `src-tauri/src/infrastructure/pdf/pdf_write/reflow.rs:450-528` 在 `patch.new_text.is_empty()` 时仍执行 `resolve_text_write_font` 与 `break_text_into_lines`，可能触发不必要的系统字体查重/嵌入检查。

2. **读写路径 `obj_counter` 与 `'`/`"` 文本状态不一致**
   - **读路径漏掉 `'` 与 `"`**：`src-tauri/src/infrastructure/pdf/pdf_read/content_parser.rs:316` 只匹配 `"Tj" | "TJ"`，忽略了 PDF 1.7 §9.4.3 定义的移动并显示操作符 `'`（等价 `T*` + `Tj`）与 `"`（等价 `a_w Tw` + `a_c Tc` + `T*` + `Tj`）。包含 `'`/`"` 的页面不仅会漏掉这些文本段，还导致读侧 `*obj_counter` 少计，后续对象的 `z_index` 与写侧 `target_idx` 错位。
   - **读路径漏计非 Image/非 Form 的 `Do` XObject**：`content_parser.rs:480` 只在 `subtype == Some(b"Image")` 时递增 `*obj_counter`，而写路径 `reflow.rs:612-614` 对所有非 `Form` 的 `Do` 流对象均递增 `*obj_counter`，两者存在计数分歧。
   - **写路径 `'`/`"` 未推进文本状态**：`reflow.rs:447-536` 虽然把 `'`/`"` 纳入 `is_show`，但在处理当前操作符之前未对 `state.text` 执行 `T*`（以及 `"` 的 `Tw`/`Tc`），导致写回改写 `'`/`"` 或其后的文本时锚点 Y 坐标与 `word_spacing`/`char_spacing` 失准。

## 修复方案

1. `src-tauri/src/infrastructure/pdf/region_materializer.rs`：
   - `is_valid_paragraph_patch` 增加 `|| !patch.original_text.trim().is_empty()`，放行整段/列表项清空删除。
   - `materialize_paragraph_patch_to_text_reflow` 与 `materialize_list_item_patch_to_text_reflow` 跳过原因补充 `origText`，当 `new_text.trim().is_empty()` 时标注原因 `empty-deletion`。
2. `src-tauri/src/infrastructure/pdf/pdf_write/reflow.rs`：
   - `mute_show_op` 增加操作数长度保护，避免空 operands 下标越界。
   - `patch_atomic_reflow_recursive` 在进入 `is_show` 处理前先按 PDF 规范更新 `'`（`T*`）与 `"`（`Tw`/`Tc`/`T*`）状态；当 `patch.new_text.is_empty()` 时置 `modified = true` 并跳过字体解析与行排放，仅由后续静音逻辑清空原操作符。
3. `src-tauri/src/infrastructure/pdf/pdf_read/content_parser.rs`：
   - 文本显示分支扩展为 `"Tj" | "TJ" | "'" | "\""`，先更新 `'`/`"` 的 `TL`/`Tw`/`Tc`/`T*`，递增 `*obj_counter`，再安全读取对应文本操作数（`"Tj" | "'"` 取第 0 个， `"\""` 取第 2 个，`"TJ"` 取第 0 个数组）。
   - `"Do"` 分支补齐 `else { *obj_counter += 1; }`，与写路径严格一致。

## 红灯契约（`src-tauri/tests/integration_tests.rs`，修复前全红 → 修复后全绿）

1. `empty_paragraph_deletion_materializes_and_mutes_original_text`
2. `quote_and_double_quote_show_ops_keep_read_write_obj_counter_and_baseline_parity`
3. `non_image_non_form_xobject_do_keeps_read_write_obj_counter_parity`

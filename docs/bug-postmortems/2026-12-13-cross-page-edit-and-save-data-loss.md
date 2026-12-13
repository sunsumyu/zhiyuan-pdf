# Postmortem: 跨页文本编辑与保存发生同序号段落覆盖及非当前页修改丢失

- **日期**: 2026-12-13
- **严重度**: 高（多页编辑在内存态即相互覆盖，且保存时强行改写页码并单页落盘后清空全局补丁，造成用户已提交修改静默丢失与当前页误改）
- **状态**: 本循环修复（三层同步收口：`GlobalPatchState` 页级作用域键 + `save_persistable_patches` 保留原页码与当前页重编号隔离 + `BatchTextReflowCommand` 按页分组写回）

## 现象

在多页 PDF 中先后编辑不同页面的文本段落并点击保存：

1. **保存前（内存态串页与覆盖）**：在第 1 页编辑首个段落（如 `v4-p-v4-node-0`）后翻到第 2 页编辑首个段落（同样为 `v4-p-v4-node-0`），打开编辑框时回显出第 1 页的草稿内容；提交后第 1 页的内存补丁被直接覆盖丢失。
2. **保存时（跨页丢数据与算子误伤）**：即便两页编辑的是不同序号段落（如第 1 页 `v4-p-v4-node-0`、第 2 页 `v4-p-v4-node-1`），在第 2 页点击保存后：
   - 第 1 页内容未被写入磁盘，且因全局内存补丁在保存返回后被清空，翻回第 1 页即恢复为未编辑原文；
   - 第 1 页补丁携带的 `target_indices` 被强行投递到第 2 页内容流上执行静音/重排，可能误伤第 2 页同序号算子。

## 源码级取证（三层叠加根因链）

### 第一层：`GlobalPatchState` 以无页码的裸 `region_id` 为键，且 `patch_key` 未编码页码

1. 页面布局推断 `LayoutGraphAnalyzer::resolve_regions`（`src-tauri/src/infrastructure/pdf/layout_engine.rs:88-90, 174`）在每页独立从 `0` 编号连通分量，每页都生成相同的段落 ID（`"v4-p-v4-node-0"`、`"v4-p-v4-node-1"`……）。
2. `build_paragraph_patch_with_runs`（`crates/pdf-viewer-core/src/edit/bridge.rs:122-130`）构造 `patch_key` 为 `format!("{}:{}", kind, scene.target_id)`，未包含 `plan.page_index`。
3. `GlobalPatchState`（`crates/pdf-viewer-core/src/persistence/patch_store.rs:10-16, 70-143`）的 `paragraph_texts`、`paragraph_snapshots`、`paragraph_patches`、`paragraph_replacement_targets` 及 `field_group_*` 全部仅以裸 `patch.region_id` 为 `HashMap` 键。
4. `open_paragraph_editor`（`crates/pdf-viewer-ui/src/editor/session/session.rs:140-141`）与列表编号推断 `resolve_patch_for_base_paragraph`（`crates/pdf-viewer-ui/src/editor/format/list_format.rs:270-280`）查询补丁时同样未限定 `page_index`，导致跨页同序号段落直接碰撞。

### 第二层：`save_persistable_patches` 强行把全局补丁覆写为当前页码，并跨页混跑列表重编号

`crates/pdf-viewer-ui/src/document/patch_persistence.rs:60-93`：

1. `collect_persistable_patches()` 取出全局所有页面的待存补丁后，`L64-67` 执行 `.map(|mut patch| { patch.page_index = page_index; patch })`，把非当前页补丁的 `page_index` 全部篡改为当前查看页 `page_index`。
2. `L71` 调用 `reconcile_numbering_patches(plan, state.vector_model.as_ref(), base_patches)` 时，`state.paint_plan` 仅对应当前页，却将外页补丁一并放入按裸 `base_paragraph_id` 索引的映射表中参与当前页列表重编号。
3. IPC 返回后 `L92` 立即调用 `clear_persistable_patches(true)` 清空全局补丁与第 2 层 Undo/Redo 历史。

### 第三层：`execute_region_patches` / `BatchTextReflowCommand` 忽略补丁自身 `page_index`，仅写回单页

1. `execute_region_patches`（`src-tauri/src/application/pdf/edit_commands.rs:41-52`）经 `build_region_materialization_plan` 产出携带各自 `page_index` 的 `Vec<TextReflowPatch>` 后，将其装入单个 `BatchTextReflowCommand` 并交给 `execute_commands(..., page_index, commands)` → `save_engine::apply_pdf_commands(doc, page_index, commands)`。
2. `BatchTextReflowCommand::execute(&self, doc, page_num)`（`src-tauri/src/infrastructure/pdf/commands.rs:100-108`）忽略 `self.patches` 内每条 `TextReflowPatch.page_index`，把全部补丁统一打在入参单一 `page_num = (page_index + 1)` 页上（对照 `document_service.rs:269-287` 的 `save_pdf` 已按 `reflow.page_index as u32 + 1` 分页执行）。

## 修复方案

1. **核心存储页级作用域化（`pdf-viewer-core`）**：
   - 在 `patch_store.rs` 引入统一复合键函数 `scoped_region_key(page_index, region_id)`（格式 `"{page_index}::{region_id}"`），`GlobalPatchState` 全部区域映射表（`paragraph_*` / `field_group_*`）统一按 `(page_index, region_id)` 存取与删除。
   - `bridge::build_paragraph_patch_with_runs` 生成带页码的 `patch_key`：`"{kind}:{page_index}:{target_id}"`。
2. **UI 会话、列表重编号与保存投递隔离（`pdf-viewer-ui`）**：
   - `current_paragraph_patch_text` / `current_paragraph_patch` 增加 `page_index` 参数，`open_paragraph_editor` 按 `target.page_index` 读取当前页补丁；`remember_paragraph_replacement_target` 按 `target.page_index` 存储，覆盖层收集器按复合键读取并用 `&patch.region_id` 回退构建渲染目标。
   - `list_format.rs` 仅匹配 `patch.page_index == plan.page_index` 的当前页补丁；`reconcile_numbering_patches` 原样透传非 `plan.page_index` 的外页补丁，仅对当前页补丁重算列表编号。
   - `save_persistable_patches` 删除覆写 `patch.page_index = page_index` 的错误映射，保留每条补丁真实 `page_index`（稳定排序后发送）。
3. **后端命令按页分组写回（`src-tauri`）**：
   - `BatchTextReflowCommand::execute` 按 `(patch.page_index as u32) + 1`（`BTreeMap` 保序）分组调用 `doc.apply_batch_reflow_to_doc(target_page_num, &page_patches)`，保证一次事务快照（第 3 层 `pdf_transactions` 单次入栈）内原子写回所有涉及页面。

## 红灯契约（修复前全红 → 修复后全绿）

1. `crates/pdf-viewer-core/src/persistence/patch_store.rs`：`cross_page_same_region_id_patches_coexist_and_capture_independently`
2. `crates/pdf-viewer-core/src/edit/bridge.rs`：`patch_key_includes_page_index_to_avoid_cross_page_collision`
3. `crates/pdf-viewer-ui/src/document/patch_persistence.rs`：`save_persistable_patches_preserves_cross_page_indices_and_same_region_ids` & `open_paragraph_editor_does_not_bleed_draft_across_pages`
4. `src-tauri/tests/integration_tests.rs`：`cross_page_batch_text_reflow_writes_each_patch_to_its_own_page`

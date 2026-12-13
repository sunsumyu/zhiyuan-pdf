# Postmortem: `EditorSession::importPatch` 缺乏 `originalText` 与目标区域存在性校验

- **日期**: 2026-12-13
- **严重度**: 中（P2；外部或 AI 传入的 `PersistableRegionPatch` 若 `originalText` 与当前页面实际段落文本不一致、或 `regionId` 在当前页不存在，`importPatch` 仍无条件写入 `ui_state_store` 并污染撤销栈）
- **状态**: 本循环修复（在应用补丁前对同页已加载 `paint_plan` 执行原子预检，校验目标段落存在性与归一化 `original_text` 一致性）

## 现象与根因

`crates/pdf-viewer-ui/src/editor/editor_api/session.rs:1014-1048` 的 `import_patch` 直接把反序列化后的单个或批量 `PersistableRegionPatch` 写入 `apply_patch_with_history(patch)`，未对照当前页 `paint_plan` 检查：
1. `patch.region_id` 在当前页 `paint_plan` 中是否存在；
2. 非空的 `patch.original_text` 是否与目标段落当前原始文本一致。

## 修复方案

1. `crates/pdf-viewer-core/src/edit/bridge.rs`：新增纯校验函数 `validate_import_patches_against_plan(patches, current_page_index, plan)`：
   - 仅当 `plan` 为 `Some` 且 `patch.page_index == current_page_index` 时执行校验（不阻断跨页补丁或无 `paint_plan` 的单元测试）；
   - 按 `edit_target_base_paragraph_id(&patch.region_id)` 查找段落：找不到返回 `EditorError::NotFound`；
   - 若 `patch.original_text` 非空，将其与段落当前文本按连续空白归一化比对，不一致则返回 `EditorError::InvalidState`。
2. `crates/pdf-viewer-ui/src/editor/editor_api/session.rs`：`import_patch` 在写入任何补丁前先调用 `validate_import_patches_against_plan` 做全批量原子校验，校验失败则直接返回 `err_response(...)`，不修改 `ui_state_store`。

## 红灯契约（修复前红 → 修复后绿）

- `crates/pdf-viewer-ui/src/editor/editor_api/session.rs`：`import_patch_rejects_mismatched_original_text_atomically`
- `crates/pdf-viewer-core/src/edit/bridge.rs`：`validate_import_patches_rejects_missing_region_and_text_mismatch`

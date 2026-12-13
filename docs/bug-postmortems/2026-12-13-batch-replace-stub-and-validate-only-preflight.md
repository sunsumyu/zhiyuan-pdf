# Postmortem: `searchFacadeBatchReplace` 为空桩且批量/补丁缺少 `validateOnly` 预检语义

- **日期**: 2026-12-13
- **严重度**: 中（P2；`searchFacadeBatchReplace` 直接返回 0 命中空结果，未接入 `apply_region_text_replacements_tx`；同时补丁导入与批量替换缺少无副作用的 `validateOnly` 预检入口）
- **状态**: 本循环修复（打通 `searchFacadeBatchReplace` 对当前页 `paint_plan` 的批量替换与 `validateOnly` 预检，并补充 `EditorSession::validatePatch`）

## 现象与根因

1. `crates/pdf-viewer-ui/src/editor/search_facade.rs:68-83` 中 `facade_batch_replace` 仅反序列化 `_request` 后直接返回空 `BatchReplaceResult { applied_count: 0, skipped_count: 0, touched_pages: vec![] }`。
2. 外部或 AI 驱动的修改流程在真正写入 `ui_state_store` 前缺少 `validateOnly` 无副作用预检能力。

## 修复方案

1. `crates/pdf-viewer-ui/src/editor/search_facade.rs`：
   - `BatchReplaceRequest` 新增 `#[serde(default)] pub validate_only: bool`；
   - 实现 `execute_batch_replace`，扫描当前页 `paint_plan` 中匹配 `query`（遵循 `case_sensitive`）的段落并构建 `Vec<RegionTextReplaceRequest>`：当 `validate_only == true` 时仅统计并返回命中数与 `touched_pages` 而不写 `ui_state_store`；否则调用 `apply_region_text_replacements_tx` 提交。
2. `src/bridge/find/find_facade.ts`：`BatchReplaceRequest` TS 类型同步补充 `validateOnly?: boolean`。
3. `crates/pdf-viewer-ui/src/editor/editor_api/session.rs`：提取 `parse_import_patches` 并新增 `#[wasm_bindgen(js_name = "validatePatch")]`，复用 `validate_import_patches_against_plan` 执行零副作用预检。

## 红灯契约（修复前红 → 修复后绿）

- `crates/pdf-viewer-ui/src/editor/search_facade.rs`：`batch_replace_applies_and_supports_validate_only_preflight`
- `crates/pdf-viewer-ui/src/editor/editor_api/session.rs`：`validate_patch_preflights_without_mutating_state`

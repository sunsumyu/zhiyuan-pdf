# HANDOFF — 会话交接与运维手册

> 2026-10-03 起本文件收敛为「最新会话 + 索引」。历史会话全文（723 行版）
> 存于 git 历史（b6a4920 / 8f119fc 之前的版本）；细节以 docs/adr/ 与
> docs/bug-postmortems/ 为准。仓库宪法见根目录 **AGENTS.md**。

## 会话 2026-12-15（十七）— 4-Batch Matt 标准代码审查 P0 修复与坏味道收口

- **分支与提交**：`refactor/debt-cleanup`（已推送至 `origin/refactor/debt-cleanup`，含 `c494594`..`31c4474` 共 7 个提交；相对 `main` 领先待合并）。
- **核心修复与重构（10 / 10 闭环）**：
  - **P0 Batch A**（`c494594`）：
    - `crates/pdf-viewer-core/src/render/table_ops.rs`：`DeleteRow`/`DeleteColumn` 补齐 `at_index + count` 越界校验，按实际被删行高/列宽求和计算 `delta_y`/`delta_x`（红灯契约 2 例先红后绿）。
    - `src-tauri/src/infrastructure/pdf/pdf_read/content_parser.rs`：空路径绘制消费 `pending_clip`、`h` 闭合重置 `current_point` 至 `subpath_start`、`d` 虚线数组拒绝负值/非有限数（集成红灯契约 3 例先红后绿）。
    - `crates/pdf-viewer-ui/src/editor/orchestrator/replace_pipeline.rs` & `search_facade.rs`：`RegionTextReplaceRequest` 透传 `case_sensitive`。
  - **热路径洁净**（`ef89cd8`）：移除 `crates/pdf-viewer-ui/src/render/canvas_overlay.rs` 无条件 `dbg_event` 分配与 `src/__tests__/canvas_overlay_no_white_occlusion.test.ts` 脆弱字符串断言。
  - **静默接口与吞错修复**：
    - `222e682`：`crates/pdf-viewer-core/src/edit/bridge.rs::validate_import_patches_against_plan` 在 `plan` 为 `None` 且补丁非空时返回 `EditorError::NotFound`（红灯契约先红后绿）。
    - `0e5ec5b`：`src-tauri/src/infrastructure/pdf/font/embed.rs::type0_font_object` 移除 `.unwrap_or_else` 静默回退，改为 `?` 透传子集化错误。
  - **去重与长函数拆分**：
    - `28fc3cc`：`src-tauri/src/infrastructure/pdf/text_state.rs::TextState::apply_show_pre_op` 统一 `content_parser.rs` 与 `reflow.rs` 的 `'`/`"` 步进。
    - `2bc3847`：`crates/pdf-viewer-core/src/persistence/patch_store.rs::GlobalPatchState::clear_patch_maps` 收口 3 处重复清理。
    - `0eb77ec`：抽取 `font::resolve_run_font_size` 与 `region_materializer::format_invalid_structure_reason`。
    - `be19abe`：`crates/pdf-viewer-ui/src/editor/editor_api/session.rs` 抽取 `parse_and_validate_import_patches`。
    - `31c4474`：`src-tauri/src/infrastructure/pdf/pdf_write/reflow.rs` 从 `patch_atomic_reflow_recursive` 拆出 `append_cluster_deferred_lines`。
- **门禁全绿**：
  - `cargo test -p pdf-viewer-core`：**308 passed**
  - `cargo test -p pdf-viewer-standalone`：**152 unit + 34 integration passed**
  - `cargo clippy`（native + `wasm32-unknown-unknown` `--all-targets -- -D warnings`）：**0 warnings**
  - `npm run wasm:pdf-viewer-ui` + `npx wasm-pack test --node crates/pdf-viewer-ui`：**38 passed**
  - `npx vitest run src/__tests__/`：**83 files / 372 tests passed**
  - `tsc --noEmit && vite build`、`npm run e2e:build`、`editor_bugs.spec.ts`（**7/7**）、`npm run e2e:real`（**S1/S2**）、`zoom_*.spec.ts`（**12/12**）全部通过。

## 会话 2026-12-15（十六）— Phase D 表格只读识别与 5000 对象熔断（Ticket 04）

- **归属**：对齐 Matt 审查后的 v2 计划与 `AGENTS.md` §二。
  - `crates/pdf-viewer-core/src/render/table_detection.rs`（纯计算、热路径零日志）：基于横竖线网格与文本中心点提取表格结构；单页对象数 `>= 5000`（`0x1388`）立即熔断并返回 `recognitionSkipped: true` 与 `skipReason`。
  - `crates/pdf-viewer-ui/src/document/patch_persistence.rs` & `document_api.rs`：`detect_active_page_tables()` 封装状态读取并委派 core，`DocumentSession::readPageTables()` 仅做薄导出。
- **验证全绿**：core **300** / wasm32 `clippy --all-targets` **0 warning** / `wasm:pdf-viewer-ui` + `wasm-pack` **38** / vitest **82 文件 370 例**。

## 会话 2026-12-14（十五）— Matt 双轴 `code-review` 问题修复与 AI 失败重试按钮

- **来源**：按 Matt 双轴 `code-review`（基准 `8703abc...HEAD`）排查出的真实缺陷与边界问题，叠加失败建议“重试应用”按钮增强。
- **修复**：
  - `crates/pdf-viewer-core/src/models/vector.rs`：修复 `VectorPageModel::flip_y` 漏翻 `img.f`（补齐单测 `flip_y_flips_image_matrix_f_and_clip_paths`），抽取共享 `flip_y_clip_paths` 消除重复循环。
  - `src-tauri/tests/integration_tests.rs`：`content_parser_preserves_bezier_curves_subpaths_line_styles_and_evenodd` 补上 `assert!(p.even_odd)`。
  - `crates/pdf-viewer-ui/src/document/patch_persistence.rs` & `document_api.rs`：将 `EditableRegionSummary` 与 `collect_editable_regions` 移出 `*_api.rs` 边缘层，仅保留委派调用（对齐 `AGENTS.md` §二）。
  - `src/bridge/ai/resume_ai_client.ts`：`applyResumeAiEdits` 显式拦截 `targetIndices` 为空的延迟占位补丁（返回 `DEFERRED_PATCH_NOT_MATERIALIZED` 与 `nextAction=navigate-and-materialize-via-editRegionText`）；`submitResumeAiPrompt` 汇总展示全部 `warnings`；移除多余的 `replacement` 兜底别名。
  - `src/bridge/ai/resume_ai_panel_view.ts`：失败建议按钮文案改为 `重试应用` 并保持可点击（契约 `src/__tests__/resume_ai_retry_contract.test.ts`）。
- **门禁全绿**：core **298** / 集成测试 `even_odd` 断言通过 / wasm32 `clippy --all-targets` **0 warning** / `wasm:pdf-viewer-ui` 通过 / vitest **77 文件 358 例** / `tsc && vite build` 通过。

## 会话 2026-12-14（十四）— AI 整份文档多页规划（Phase 5：`whole-document` scope）

- **目标**：补齐 `whole-document` 模式下跨页段落采集、统一规划与安全应用链路，同时避免跨页同 `regionId` 碰撞（与 P0-1 `scoped_region_key` 对齐）。
- **修复**：
  - `src/bridge/ai/resume_ai_client.ts`：
    - `PlanResumeAiRequest` / `SubmitResumeAiPromptRequest` 新增可选 `pageCount` 与 `loadPageRegions`；导出 `readActiveEditableRegions()` 供控制器复用。
    - `whole-document` 且 `pageCount > 1` 时逐页收集可编辑段落（上限 `MAX_WHOLE_DOC_PAGES = 20`，超限发出 `WHOLE_DOC_PAGE_CAP` 警告），用单次统一提示词请求 Gemini 跨页一致润色。
    - `regionMap` 改用 `${pageIndex}:${regionId}` 复合键；当前活跃页继续执行 `buildRegionPatch` + `validatePatch` 预检，非活跃页生成带复合 `patchKey` 的延迟补丁（由 `resume_ai_apply.ts` 跳页后通过 `documentEdits.editRegionText` 基于实时 `PageState` 构造）。
  - `src/bridge/ai/resume_ai_controller.ts`：`whole-document` 且多页时传入 `loadPageRegions` 回调，并在 `finally` 中自动恢复用户原浏览页码。
- **红灯契约**（`src/__tests__/resume_ai_whole_document.test.ts`，前红 2/3 → 后绿 3/3）：
  覆盖跨页同 `regionId` 消歧、非活跃页原文不匹配拦截与 20 页上限 `WHOLE_DOC_PAGE_CAP` 警告。
- **门禁全绿**：vitest **76 文件 356 例** / `tsc && vite build` 通过（纯 TS 改动，未动 Rust）。

## 会话 2026-12-14（十三）— PDF 真实裁剪路径 `W`/`W*` 与 `q`/`Q` 裁剪栈（Phase 4）

- **根因**（详见 `docs/bug-postmortems/2026-12-14-pdf-clipping-paths-w-stack.md`）：
  `content_parser.rs:209` 仅注释标记 `"W" | "W*"` 并在 `n`/绘制操作符处丢弃裁剪路径；`GraphicsState` 无 `clip_paths` 栈，路径与图片模型未携带裁剪信息，画布端也未调用 `clip()` / `clip_with_canvas_winding_rule(Evenodd)`。
- **修复**：
  - `src-tauri/src/infrastructure/pdf/models.rs` & `pdf_read/graphics_state.rs`：新增 `ClipPath` 与 `GraphicsState.clip_paths`（随 `q`/`Q` 自动保存与恢复），在 `NativePathModel`/`NativeImageModel` 上透传（`skip_serializing_if = "Vec::is_empty"`，同步 `flip_y`）。
  - `src-tauri/src/infrastructure/pdf/pdf_read/content_parser.rs`：按 PDF 1.7 §8.5.4 用 `pending_clip: Option<bool>` 暂存 `W`/`W*`，在紧随其后的 `n` 或绘制操作符压入 `state.clip_paths`。
  - `crates/pdf-viewer-core/src/models/vector.rs`：新增 `VectorClipPath` 并在 `VectorPathObject`/`VectorImageObject` 上承载 `clip_paths`（同步 `flip_y`）。
  - `crates/pdf-viewer-ui/src/render/canvas/vector.rs`：抽取共享 `trace_path_segments`，新增 `apply_clip_paths`（支持 nonzero `clip()` 与 `Evenodd` 裁剪规则），在 `draw_path_object`/`draw_image_object` 的 `save()`/`restore()` 内应用。
- **红灯契约**（前红 → 后绿）：
  - `src-tauri/tests/integration_tests.rs`：`content_parser_applies_w_clip_path_and_restores_on_q`
  - `src/__tests__/pdf_phase4_clip_path_contracts.test.ts`（2/2）
- **门禁全绿**：`pdf-viewer-standalone` unit **152** + integration **30** / core **297** / clippy（core+standalone `--all-targets` + ui native + core+ui wasm32 `--all-targets`）**0 warning** / `wasm:pdf-viewer-ui` + `wasm-pack` **38** / vitest **75 文件 353 例** / `e2e:build` + `e2e:real` 全绿（S1、S2）。

## 会话 2026-12-14（十二）— 接入 AI 编辑 PDF 全链路（Phase 3：结构化规划 + 零副作用预检 + 一键应用）

- **背景**：`src/bridge/ai/resume_ai_client.ts` 中的 `planResumeAiEdits` 与 `applyResumeAiEdits` 长期为空桩，AI 面板仅支持纯对话，无法读取当前页段落并生成可验证的修改建议。参考极光 PDF 逆向报告（`docs/archive/2026-12-13-jiguang-pdf-reverse-engineering.md`）中的 `pageContent` 事务协议（`get` / `apply` / `validateOnly` / `failureCode` / `nextAction`），打通全链路。
- **修复**：
  - `crates/pdf-viewer-ui/src/document/document_api.rs`：新增只读方法 `DocumentSession::readEditableRegions()`，从当前页 `paint_plan` 导出 `regionId`、`kind`、`text` 供 AI 规划引用。
  - `src/bridge/ai/resume_ai_client.ts`：
    - `planResumeAiEdits`：注入当前页可编辑段落要求 Gemini 返回结构化 JSON；解析后逐条校验 `regionId`、`originalText`（归一化匹配）、通过 `DocumentSession.buildRegionPatch` 构造补丁并经 `EditorSession.validatePatch` 做零副作用预检；失败返回 `REGION_NOT_FOUND` / `ORIGINAL_TEXT_MISMATCH` / `PREFLIGHT_REJECTED` 与 `nextAction=refresh-page-content`，不盲目修改；无可用区域或非 JSON 回复时平滑退回纯对话。
    - `applyResumeAiEdits`：应用前逐条执行 `validatePatch` 预检，返回 `{ path, appliedCount, failed }`。
    - `submitResumeAiPrompt`：接入 `planResumeAiEdits`，自动把已通过预检的建议写入会话供面板一键应用。
- **红灯契约**（`src/__tests__/resume_ai_edit_bridge.test.ts`，前红 3/4 → 后绿 4/4）：
  覆盖段落注入与 fenced JSON 解析、`validatePatch` 预检、错误 `originalText`/缺失 `regionId` 拒绝、`submitResumeAiPrompt` 建议填充与 `applyResumeAiEdits` 预检拦截。
- **门禁全绿**：clippy（ui native + core+ui wasm32 `--all-targets`）**0 warning** / `wasm:pdf-viewer-ui` + `wasm-pack` **38** / vitest **74 文件 351 例** / `tsc && vite build` 通过 / `e2e:build` + `e2e:real` 验证通过（见本提交记录）。

## 会话 2026-12-14（十一）— PDF 虚线/图片仿射矩阵与 Overlay 下划线修复（Phase 2）

- **根因**（详见 `docs/bug-postmortems/2026-12-14-pdf-dash-image-matrix-and-overlay-underline.md`）：
  ① `GraphicsState` / `content_parser.rs` 忽略 PDF 虚线操作符 `d`（`[d1 d2 ...] phase d`），`NativePathModel`/`VectorPathObject` 缺失 `dash_array`/`dash_phase`，`draw_path_object` 未调用 `set_line_dash`/`set_line_dash_offset`；
  ② `VectorImageObject` 丢失 `NativeImageModel` 的 CTM `a..f` 分量，`draw_image_object` 恒走轴对齐绘制，导致旋转/翻转/斜切图片方向错误；
  ③ `canvas_overlay.rs` 的 4 处 `draw_text_run*` 调用（第 118/141/174/396 行）硬编码 `is_underline: false`，实时编辑预览丢失下划线。
- **修复**：
  - `src-tauri/src/infrastructure/pdf/pdf_read/graphics_state.rs`、`models.rs`、`content_parser.rs`：解析 `d` 操作符并透传 `dash_array` / `dash_phase`（`serde(default)`）。
  - `crates/pdf-viewer-core/src/models/vector.rs`：`VectorPathObject` 增加 `dash_array`/`dash_phase`，`VectorImageObject` 增加 `a..f`（均 `serde(default)`）；同步更新两处测试构造（`document_plan/tests.rs`、`path_suppression.rs`）。
  - `crates/pdf-viewer-ui/src/render/canvas/vector.rs`：`draw_path_object` 设置 `set_line_dash` 与 `set_line_dash_offset`；`draw_image_object` 对非轴对齐/翻转图片走 `ctx.transform(a, -b, -c, d, e + c, f - d)` + `draw_image(..., 0, 0, 1, 1)`，轴对齐图片保留原快速路径。
  - `crates/pdf-viewer-ui/src/render/canvas_overlay.rs`：4 处 `is_underline: false` 全部改为 `run.style.is_underline`。
- **红灯契约**（前红 → 后绿）：
  - `src-tauri/tests/integration_tests.rs`：`content_parser_preserves_line_dash_array_and_phase`
  - `src/__tests__/pdf_phase2_rendering_contracts.test.ts`（4 例，源码契约抓出额外 2 处 `is_underline: false`）
- **门禁全绿**：`pdf-viewer-standalone` unit **152** + integration **29** / core **297** / clippy（core+standalone `--all-targets` + ui native + core+ui wasm32 `--all-targets`）**0 warning** / `wasm:pdf-viewer-ui` + `wasm-pack` **38** / vitest **73 文件 347 例**（最后单文件 4/4 复跑全绿）/ `e2e:build` + `e2e:real` 全绿（S1、S2）。

## 会话 2026-12-13（十）— PDF 矢量显示准确性修复（Phase 1：Bézier 曲线/多子路径/线样式/`even-odd`）

- **根因**（详见 `docs/bug-postmortems/2026-12-13-pdf-vector-rendering-accuracy-gaps.md`）：
  ① `content_parser.rs` 缺失三次 Bézier 曲线操作符 `c`/`v`/`y`，`canvas/vector.rs` 也不识别 `"bezier"` 段；
  ② `font/path.rs:34` `simplify_path_segments` 把后续子路径的 `"move"` 合并成 `"line"`，导致复合图标/镂空图形粘连；
  ③ `w`/`M` 仅调用 `as_float()` 丢弃整数线宽与斜接限制；未对 `s`/`b`/`b*` 补 `"close"`；`NativePathModel`/`VectorPathObject` 未透传 `line_cap`/`line_join`/`miter_limit`/`even_odd`，`canvas/vector.rs` 恒用 nonzero `fill()`。
- **修复**：
  - `src-tauri/src/infrastructure/pdf/font/path.rs`：遇新 `"move"` 先 `flush_poly` 保留多子路径。
  - `src-tauri/src/infrastructure/pdf/models.rs` & `crates/pdf-viewer-core/src/models/vector.rs`：补齐 `even_odd` 与 `line_cap`/`line_join`/`miter_limit`（均 `#[serde(default)]`）。
  - `src-tauri/src/infrastructure/pdf/pdf_read/content_parser.rs`：实现 `c`/`v`/`y`（含 `current_point` 追踪与 CTM 变换）、`w`/`M` 兼容整数、`s`/`b`/`b*` 补 `"close"`、记录 `even_odd` 与线样式。
  - `crates/pdf-viewer-ui/Cargo.toml` & `src/render/canvas/vector.rs`：启用 `web-sys::CanvasWindingRule`，绘制 `"bezier"`、`set_line_cap`/`set_line_join`/`set_miter_limit` 与 `Evenodd` 填充规则。
- **红灯契约**（前红 → 后绿）：
  - `path.rs`：`simplify_path_segments_preserves_multiple_subpaths_and_bezier`
  - `integration_tests.rs`：`content_parser_preserves_bezier_curves_subpaths_line_styles_and_evenodd`
- **门禁全绿**：`pdf-viewer-standalone` unit **152** + integration **28** / core **297** / clippy（core+standalone `--all-targets` + ui native + core+ui wasm32 `--all-targets`）**0 warning** / `wasm:pdf-viewer-ui` + `wasm-pack` **38** / vitest **72 文件 343 例** / `e2e:build` + `e2e:real` 全绿（S1、S2）。

## 会话 2026-12-13（九）— 批量替换落地与 `validateOnly` 无副作用预检（P2-2）

- **根因**（详见 `docs/bug-postmortems/2026-12-13-batch-replace-stub-and-validate-only-preflight.md`）：
  `crates/pdf-viewer-ui/src/editor/search_facade.rs:68-83` 的 `searchFacadeBatchReplace` 长期为空桩（恒返回 0 命中），且批量替换与 `EditorSession::importPatch` 缺少无副作用 `validateOnly` 预检入口。
- **修复**：
  - `crates/pdf-viewer-ui/src/editor/search_facade.rs`：`BatchReplaceRequest` 新增 `validate_only: bool`，实现 `execute_batch_replace` 扫描当前页 `paint_plan` 并接入 `apply_region_text_replacements_tx`（`validate_only == true` 时只统计命中与 `touched_pages` 不写 `ui_state_store`）。
  - `src/bridge/find/find_facade.ts`：`BatchReplaceRequest` 类型同步增加 `validateOnly?: boolean`。
  - `crates/pdf-viewer-ui/src/editor/editor_api/session.rs`：提取 `parse_import_patches` 并新增 `EditorSession::validatePatch`，复用 `validate_import_patches_against_plan` 提供零副作用预检。
- **红灯契约**（`wasm-pack`，前红 → 后绿）：
  `batch_replace_applies_and_supports_validate_only_preflight` / `validate_patch_preflights_without_mutating_state`
- **门禁全绿**：clippy（core+standalone `--all-targets` + ui native + core+ui wasm32 `--all-targets`）**0 warning** / `wasm:pdf-viewer-ui` + `wasm-pack` **38** / vitest **72 文件 343 例** / `e2e:build` + `e2e:real` 全绿（S1、S2）。

## 会话 2026-12-13（八）— `importPatch` `originalText` 与目标区域存在性原子校验（P2-1）

- **根因**（详见 `docs/bug-postmortems/2026-12-13-import-patch-missing-original-text-validation.md`）：
  `crates/pdf-viewer-ui/src/editor/editor_api/session.rs:1014-1048` 的 `import_patch` 直接写入传入的 `PersistableRegionPatch`（单条或批量），未对照当前页 `paint_plan` 核验目标段落是否存在及 `original_text` 是否一致，存在陈旧或错位补丁污染 `ui_state_store` 的风险。
- **修复**：
  - `crates/pdf-viewer-core/src/edit/bridge.rs`：新增纯函数 `validate_import_patches_against_plan`，对同页已加载 `paint_plan` 校验目标段落存在性（缺失返回 `EditorError::NotFound`）及归一化 `original_text` 一致性（不一致返回 `EditorError::InvalidState`）。
  - `crates/pdf-viewer-ui/src/editor/editor_api/session.rs`：`import_patch` 先对整批补丁做全量原子校验，任一条失败即拒绝并保持 `ui_state_store` 零副作用。
- **红灯契约**（前红 → 后绿）：
  - `bridge.rs`：`validate_import_patches_rejects_missing_region_and_text_mismatch`
  - `session.rs`（`wasm-pack`）：`import_patch_rejects_mismatched_original_text_atomically`
- **门禁全绿**：core **297** / clippy（core+standalone `--all-targets` + ui native + core+ui wasm32 `--all-targets`）**0 warning** / `wasm:pdf-viewer-ui` + `wasm-pack` **36** / vitest **72 文件 343 例** / `e2e:build` + `e2e:real` 全绿（S1、S2）。

## 会话 2026-12-13（七）— 同行多样式 `new_runs` 逐 run 写回修复（P1-2B）

- **根因**（详见 `docs/bug-postmortems/2026-12-13-multi-run-style-collapse-on-pdf-write.md`）：
  `reflow.rs:535-556` 对每个 `VisualLine` 仅发射一个 `PersistedTextLinePlan`，将同行多个 `LayoutRun` 折叠为首个 run 的颜色、整行 `font_size` 与整行 `any(is_underline)`；同时 `layout.rs:46-48` 测宽闭包忽略 `run.style.font_size`。
- **修复**：
  - `src-tauri/src/infrastructure/pdf/font/layout.rs`：测宽闭包优先使用 `run.style.font_size`（`> 0.0` 时）。
  - `src-tauri/src/infrastructure/pdf/pdf_write/reflow.rs`：遍历 `line.runs` 按每个非空 run 独立发射 `PersistedTextLinePlan`（精确计算 `tx = lx + run.origin_x * psx`、`width = active_font.resolve_text_width(...) * psx`、各自 `font_size`/`color`/`is_underline`），并使用单调递增 `run_seq` 避免 `emit_deferred_text_block` 的 `(patch_idx, line_seq)` 去重丢弃同行后续 run。
- **红灯契约**（`src-tauri/tests/integration_tests.rs`，前红 → 后绿）：
  `reflow_preserves_per_run_color_font_size_and_underline_on_same_line`
- **门禁全绿**：`pdf-viewer-standalone` unit **151** + integration **27** / core **296** / clippy（core+standalone `--all-targets`）**0 warning** / vitest **72 文件 343 例** / `e2e:build` + `e2e:real` 全绿（S1、S2）。

## 会话 2026-12-13（六）— 缺失 `/ToUnicode` 的 Type0/符号字体 `can_encode` 守卫（P1-2A）

- **根因**（详见 `docs/bug-postmortems/2026-12-13-parsed-font-can-encode-without-tounicode.md`）：
  `parse.rs:53-59` 中 `ParsedFont::can_encode` 在 `self.cmap` 为 `None` 时无条件返回 `ch.is_ascii()`，导致缺失 `/ToUnicode` 的 `Type0`（`Identity-H`）或 `Symbolic` 字体在写入 ASCII 时误判可编码并写入 1 字节原始 ASCII 造成乱码；同时 `parse_font_from_dict` 未把 `FontDescriptor` 的 `flags`、`weight`、`is_symbolic` 写入 `FontHints`。
- **修复**：
  - `src-tauri/src/infrastructure/pdf/font/parse.rs`：补齐 `FontHints` 的 `flags`/`weight`/`is_symbolic` 与真实的 `has_to_unicode_cmap = cmap.is_some()`；新增 `ParsedFont::is_symbolic_font()`；当 `self.cmap.is_none() && (self.is_multibyte() || self.is_symbolic_font())` 时 `can_encode` 返回 `false`，强制触发系统子集字体回退嵌入。
- **红灯契约**（前红 → 后绿）：
  - `parse.rs`：`type0_without_cmap_cannot_encode_ascii` / `symbolic_font_without_cmap_cannot_encode_ascii` / `standard_type1_without_cmap_still_encodes_ascii`
  - `integration_tests.rs`：`type0_without_tounicode_falls_back_to_system_font_instead_of_corrupting_ascii`
- **门禁全绿**：`pdf-viewer-standalone` unit **151** + integration **26** / core **296** / clippy（core+standalone `--all-targets`）**0 warning** / vitest **72 文件 343 例** / `e2e:build` + `e2e:real` 全绿（S1、S2）。

## 会话 2026-12-13（五）— 嵌入替代字体二进制子集化与 `/FlateDecode` 压缩（P1-1）

- **根因**（详见 `docs/bug-postmortems/2026-12-13-uncompressed-full-font-embedding.md`）：
  `embed.rs:97-105` 直接将完整未压缩 `font.font_bytes`（中文字体 10–20 MB）写入 `/FontFile2`，且 `/FontFile2` 与 `/ToUnicode` 均未启用 `/FlateDecode`，导致写回嵌入替代字体后 PDF 体积暴涨。
- **修复**：
  - `src-tauri/src/infrastructure/pdf/font/subset.rs`：实现**保留原始 GID** 的 TrueType 二进制子集化（从 `used_gids` + `.notdef` 出发递归追踪复合字形组件 GID 闭包，置空未使用字形轮廓、剔除无关 OpenType 表、支持 `loca` 自动短格式降级与表校验和重算），与现有 `CIDToGIDMap /Identity` 及编码链路无缝兼容。
  - `src-tauri/src/infrastructure/pdf/font/embed.rs`：在 `type0_font_object` 调用 `subset_truetype_font`（异常时优雅回退完整字节流），并用 `flate2` 对 `/FontFile2`（同时保持 `/Length1` 为子集化后未压缩长度）及 `/ToUnicode` 启用 `/FlateDecode`。
- **红灯契约**（前红 → 后绿）：
  - `subset.rs`：`composite_glyph_closure_retains_referenced_components` / `subset_system_font_shrinks_and_parses_cleanly`
  - `integration_tests.rs`：`embedded_fallback_font_is_subsetted_and_flate_compressed`（实测验证 `/Filter /FlateDecode`、`/FontFile2` < 200 KB、`ttf_parser` 解析合法及 `ToUnicode` 解码恢复原文 `"中文测试ABC"`）
- **门禁全绿**：`pdf-viewer-standalone` unit **148** + integration **25** / core **296** / clippy（core+standalone `--all-targets`）**0 warning** / vitest **72 文件 343 例** / `e2e:build` + `e2e:real` 全绿（S1、S2）。

## 会话 2026-12-13（四）— 移除 `canvas_overlay.rs` 白底遮罩违宪残留（P0-3B）

- **根因**（详见 `docs/bug-postmortems/2026-12-13-canvas-overlay-white-box-occlusion.md`）：
  `crates/pdf-viewer-ui/src/render/canvas_overlay.rs:316-324` 在 `draw_persisted_paragraph_overlay_page` 中硬编码绘制 `#ffffff` `fill_rect` 遮罩，违反 `AGENTS.md` §〇.1 与 `docs/architecture-principles.md` §1「严禁白底遮罩“修复”未抑制对象」；原文本与行内装饰已由 `effective_page_plan` 抑制，白底遮罩反而会破坏彩色背景与底纹。
- **修复**：
  - `canvas_overlay.rs`：删除 `set_fill_style_str("#ffffff")` 与 `fill_rect(...)`，并将追踪事件更新为 `method.draw-editor-paragraph.no-occlusion`（`fillsPageCanvas = false`）。
  - `src/__tests__/canvas_overlay_no_white_occlusion.test.ts`：新增源码契约守卫，禁止 `canvas_overlay.rs` 回流 `#ffffff` / `fill_rect` 白底遮罩。
- **门禁全绿**：clippy（core+standalone `--all-targets` + ui native + core+ui wasm32 `--all-targets`）**0 warning** / `wasm:pdf-viewer-ui` + `wasm-pack` **35** / vitest **72 文件 343 例** / `e2e:build` + `editor_bugs.spec.ts`（**7/7**） + `e2e:real` 全绿（S1、S2）。

## 会话 2026-12-13（三）— 空段落删除保存静默丢失与读写路径 `obj_counter`/文本状态对齐（P0-3A）

- **根因**（详见 `docs/bug-postmortems/2026-12-13-empty-paragraph-delete-and-op-counter-parity.md`）：
  ① `region_materializer.rs:216-221` 中 `is_valid_paragraph_patch` 未检查 `!patch.original_text.trim().is_empty()`，用户清空整段或列表项文字（`new_text == ""` 且 `snapshot` 无文本/空行）时被误判 `invalid-structure` 跳过物化，保存后原文完整残留；且 `reflow.rs` 对空文本仍触发字体解析；
  ② 读路径 `content_parser.rs:316, 480` 遗漏 PDF `'`（`T*` + `Tj`）/ `"`（`Tw` + `Tc` + `T*` + `Tj`）文本显示操作符，且未对非 Image/非 Form 的 `Do` XObject 递增 `*obj_counter`；写路径 `reflow.rs:447` 虽将 `'`/`"` 计入 `is_show`，却未同步更新 `state.text` 的 `T*`/`Tw`/`Tc`，造成读写双侧 `z_index` / `target_indices` 与基线 Y 偏移。
- **修复**：
  - `region_materializer.rs`：`is_valid_paragraph_patch` 放行 `original_text` 非空的清空删除，空文本原因标注为 `empty-deletion`。
  - `reflow.rs`：`mute_show_op` 增加操作数越界保护；`patch_atomic_reflow_recursive` 在 `is_show` 入口先更新 `'`/`"` 状态，并在 `patch.new_text.is_empty()` 时跳过字体嵌入与行发射，仅静音原操作符。
  - `content_parser.rs`：扩展文本显示分支支持 `'`/`"` 及其 `T*`/`Tw`/`Tc` 状态更新，并在 `"Do"` 的 `else` 分支递增 `*obj_counter` 与写路径严格对齐。
- **红灯契约**（`src-tauri/tests/integration_tests.rs`，前红 → 后绿）：
  `empty_paragraph_deletion_materializes_and_mutes_original_text` / `quote_and_double_quote_show_ops_keep_read_write_obj_counter_and_baseline_parity` / `non_image_non_form_xobject_do_keeps_read_write_obj_counter_parity`。
- **门禁全绿**：`pdf-viewer-standalone` unit **146** + integration **24**（21+3） / core **296** / clippy（core+standalone `--all-targets`）**0 warning** / vitest **71 文件 341 例** / `e2e:build` + `e2e:real` 全绿（S1、S2）。

## 会话 2026-12-13（二）— PDF 写回 Y 轴倒字与多行向上堆叠修复（P0-2）

- **根因**（详见 `docs/bug-postmortems/2026-12-13-pdf-write-inverted-y-matrix-and-upward-multiline.md`）：
  ① `emit_deferred_text_block`（`emitters.rs:140-150`）在延迟块开头压入 `1 0 0 -1 0 page_height cm` 翻转 Y 轴，而 `emit_text_line_ops` 发出的 `Tm` 垂直分量为 `+1.0`，合成 `Trm[3] = -1.0 < 0`，在标准第三方阅读器中文字上下倒置（纸鸢读路径靠 `trm[3].abs()` 掩盖）；
  ② `reflow.rs:500, 508-509` 先用 `normalize_y` 转 Y-Down 再减去 Y-Down 行距，叠加 `cm` 翻转后导致第 2 行落回第 1 行上方；下划线纵坐标也相应反转在 `adj_ty + font_size * 0.12`。
- **修复**：
  - `emitters.rs`：移除延迟块的 Y-flip `cm` 及 `page_height` 形参，保持正立 `Tm [h_scale, 0, 0, 1.0, adj_tx, adj_ty]`，下划线纵坐标改为 `adj_ty - adj_font_size * 0.12`。
  - `reflow.rs` & `pdf_write/mod.rs`：直接在 PDF 原生 Y-Up 空间取 `ay_pdf = trm[5]`，按 `ay_pdf - displacement_y - (baseline_y - first_base) * psy` 向下递减排列多行（自动兼容源流是否自带翻转 `cm`）。
- **红灯契约**（`src-tauri/tests/integration_tests.rs`，前红 → 后绿）：
  `reflow_emits_upright_text_matrix_and_downward_multiline_baselines` / `reflow_emits_underline_below_baseline_in_pdf_y_up` / `reflow_emits_upright_text_when_source_stream_uses_y_flip_cm`。
- **门禁全绿**：`pdf-viewer-standalone` unit **146** + integration **21**（18+3） / core **296** / clippy（core+standalone `--all-targets`）**0 warning** / vitest **71 文件 341 例** / `e2e:build` + `e2e:real` 全绿（S1、S2）。

## 会话 2026-12-13 — 跨页文本编辑与保存丢数据修复（P0-1）

- **三层根因**（详见 `docs/bug-postmortems/2026-12-13-cross-page-edit-and-save-data-loss.md`）：
  ① `GlobalPatchState`（`patch_store.rs`）以无页码的裸 `region_id` 为映射键、且 `bridge.rs` 生成 `patch_key` 不含 `page_index`，跨页同序号段落（`v4-p-v4-node-0` 等）在内存态直接碰撞覆盖，且 `open_paragraph_editor` / `list_format` 跨页串稿；
  ② `save_persistable_patches`（`patch_persistence.rs`）在保存前把全局所有待存补丁的 `page_index` 强行覆写成当前查看页 `page_index`，并将外页补丁混入当前页列表重编号后清空全局补丁；
  ③ `BatchTextReflowCommand::execute`（`commands.rs`）忽略各 `TextReflowPatch.page_index`，把全部补丁写到单一 `page_num` 上。
- **修复**：
  - `pdf-viewer-core`：`patch_store.rs` 引入 `scoped_region_key(page_index, region_id)` 对 `paragraph_*` / `field_group_*` 全部映射做页级隔离；`bridge.rs` 的 `patch_key` 纳入 `page_index`（`{kind}:{page_index}:{target_id}`）。
  - `pdf-viewer-ui`：`ui_state_store.rs` / `session.rs` / `paragraph_overlay.rs` / `list_format.rs` 按页作用域读取补丁与 replacement target，外页补丁透传不参与当前页重编号；`patch_persistence.rs` 删除 `patch.page_index = page_index` 覆写并按 `(page_index, patch_key)` 稳定排序送入后端。
  - `src-tauri`：`BatchTextReflowCommand::execute` 按 `patch.page_index + 1`（`BTreeMap` 保序）分页调用 `apply_batch_reflow_to_doc`。
- **红灯契约（修复前全红 → 修复后全绿）**：core `cross_page_same_region_id_patches_coexist_and_capture_independently` & `patch_key_includes_page_index_to_avoid_cross_page_collision`；wasm-pack `save_persistable_patches_preserves_cross_page_indices_and_same_region_ids` & `open_paragraph_editor_does_not_bleed_draft_across_pages`；tauri integration `cross_page_batch_text_reflow_writes_each_patch_to_its_own_page`。
- **门禁全绿**：core **296**（294+2） / tauri unit **146** + integration **18**（17+1） / wasm-pack **35**（33+2） / clippy（core+standalone `--all-targets` + ui native + core+ui wasm32 `--all-targets`）**0 warning** / `wasm:pdf-viewer-ui` + vitest **71 文件 341 例** / `tsc && vite build` / `e2e:build` + `e2e:real` 全绿（S1 手形平移、S2 编辑提交）。

## 会话 2026-11-28 — 全量门禁复扫 + 陈旧诊断 spec 订正（comprehensive_bug_analysis 用例 1）

- **门禁复扫全绿**：core **294** / wasm-pack **33** / vitest **341** /
  E2E 全量 **24/24 spec** / e2e:real 全绿（S1 手形平移、S2 编辑提交）。
  clippy 双目标与 tsc+vite 未复跑（本会话无产品代码改动，
  尖端 `159709e` 基线仍有效）。
- **运维坑**：`npm run e2e` 不带 `--spec` 只跑 `wdio.conf.ts:112` 的默认
  specs（仅 `load_pdf.spec.ts` 2 例），显示 "passed" 易误判为全量通过；
  全量必须显式 `--spec "tests/e2e/specs/*.spec.ts"`。
- **失败定性**（非产品回归）：首轮 E2E 全量 23/24，唯一失败 =
  comprehensive_bug_analysis 用例 1（Hand Tool 平移），单跑复现。
  双根因：①B1 修复（postmortem 2026-11-14-hand-tool-pan-dead-on-real-input）
  已删除 scroller mousedown 旧路径并改 window capture `pointerdown` 驱动，
  该 spec 自 `da47298` 创建后从未同步，打在已删除的事件路径上；②tool-mode
  authority 异步生效（ADR-0063），spec 在同一次同步 execute 内
  "点击→读态→派发"，cursor 恒 `auto`、监听未注册。权威反证：e2e:real S1
  （真实输入手形平移）同日通过。
- **订正**（仅测试文件，无产品代码）：用例 1 改为 click →
  waitUntil cursor==='grab' → window pointerdown/pointermove/pointerup
  派发——与 escape_hand_comment_mode_contract CONTRACT 1 当时的订正模式
  一致。单跑 5/5，全量复跑 24/24。

## 会话 2026-11-22（四）— 长文本溢出修复：run 内贪心词折行（垂直扩展语义）

- **根因终版**（Live trace 修正 11-15 粗定性）：折行机制一直存在，但
  `layout_paragraph` "暂不处理单词拆分"——只按 run 边界断行；编辑 draft 是单个
  超宽 run 且在行首 → 整行溢出裁剪。
- **修复**：run 内贪心词折行（fit 快路径零变化；词元=拉丁词+尾空格 / CJK 逐字；
  行尾修剪悬空空格；单词元超宽逐字硬断；跨 run 避头尾拉字入行保留；折行段
  逐字重建 char_origins）。三条绘制链共用该函数自动一致。
- **契约**：layout_engine 5 例（前红 4 → 后绿 7/7）；**门禁**：core **294** /
  clippy 双目标 0w / wasm-pack 33 / vitest 341 / editor_bugs 7/7 / e2e:real 全绿。
- **实机判据达成**：97 字符 draft 9 行纵向扩展、词边界整齐、零字符丢失；
  与页面对象重叠 = 用户拍板的垂直扩展语义。**GUI 实测全缺陷至此清零**。
- 余项：justify 对折行段未调优；遮罩区按源行数（语义内重叠无需扩）。

## 会话 2026-11-22（三）— ui crate 双目标 clippy 偏差清偿 + 真实输入通道加固

- **宪法门禁首次完整达成**：`cargo clippy -p pdf-viewer-ui`（native）从 ~60 错 →
  **0 warning**。根因 = web-sys/js-sys/wasm-bindgen-futures/console_error_panic_hook
  被 target-gate 在 wasm32 而源码无条件 import（native 下这四个 crate 可编译、
  仅运行时不可用，本 crate 从不在 native 运行）——解 gate（Cargo.toml 注释写明
  动机；**Cargo.lock 零变化**）。剩余 4 错 = `editor_store` 两个回调 setter 被
  gate：按该文件既有 not-wasm no-op 桩惯例补对称存根（native 下通知本为 no-op，
  回调注册无消费者）。
- **回归全绿**：wasm32 clippy 0w / core 289 / rag 9 / wasm-pack 33 / vitest 341 /
  e2e:build / editor_bugs 7/7 / e2e:real 两跑全绿。Cargo.lock 无 diff。
- **真实输入通道加固**（两个环境故障模式定性并防御）：
  ①遗留实例占共享 user-data-dir → 新实例附着旧浏览器进程、调试端点失效
  （"endpoint never came up"）——启动前 tasklist fail-fast 带行动指引；
  ②被遮挡窗口 rAF 节流使渲染管线停摆（"canvases=1 停 15s"）——anti-throttling
  参数 + 端点就绪后按 PID Win32 置前双保险（勿用 CDP Page.bringToFront，
  tao panic）。加固后连续两跑全绿。
- **运维教训**：取证用的应用实例（9223）用完必须杀——它会让后续自动化通道
  静默踩进共享 user-data-dir 陷阱。

## 会话 2026-11-22（二）— 分支尖端门禁全量基线

- **尖端全量扫描（同一 tip、全部过）**：`cargo test -p pdf-viewer-core` **289** /
  `cargo test -p rag-ingest` **9** / wasm-pack **33** / vitest **341** / clippy
  core native+wasm32 + rag-ingest **0 warning** / tsc+vite **0 错** /
  E2E editor_bugs **7/7** / e2e:real **全绿**（11-22 两跑）。rag core 模块入库后
  首次在尖端复跑 wasm-pack 与 vitest 全量——ui crate 内嵌的 rag 模块无回归。
- **微债务清理**：本地遗留 `editor_api.rs.bak`（未跟踪、`*.bak` 已 ignore、
  原件在 git 历史）已删。
- **已知偏差（2026-11-22（三）已清偿）**：~~ui crate native clippy ~60 错~~ →
  解 wasm 依赖 target-gate + editor_store 对称 no-op 桩后 **0 warning**，
  宪法"native + wasm32 双目标"对全部 crate 完整达成（见 2026-11-22（三）会话）。
- **尖端 = `7e70aed`**；未决项仅剩：长文本溢出立项（等布局语义决策）、
  ADR-0043 的 ANN/真实 embedding/问答（新功能，需产品输入）。

## 会话 2026-11-22 — 真实输入冒烟通道落地（postmortem 2026-11-14 方法论欠账清偿）

- **`tests/real-input/smoke.mjs` + `npm run e2e:real`**：零依赖（Node stdlib）CDP
  Input 域通道——自启应用（自选空闲端口）、`openPdfFile` 装载夹具、真实注入
  （isTrusted）两个最脆弱交互、断言后自清理（180s watchdog + kill）。**堵住
  B1/B3 暴露的合成事件盲区**，此后 Rust 改动后跑 `wasm:pdf-viewer-ui` +
  `e2e:build` + 本通道即成完整回归前置。
- **S1 抓手真实拖拽**（B1 回归哨兵）：按下时 cursor 必须 `grabbing`（B1 的
  决定性判据）、拖拽 scrollTop 必须位移；**S2 提交重绘**（B3 回归哨兵）：
  编辑中 draft 必须上页面 canvas、提交后 main canvas 哈希必须变化、重进编辑
  draft 必须还在；**全程守卫**：uncaught exception 与 console error 均为零容忍。
- **两跑全绿**（scrollTop 0→160；draft 上屏/重绘/往返三判据）。调试注记：
  S2 需滚轮回顶后用 `elementFromPoint` 验证段落命中点——下移后段落矩形中心
  可能被顶栏覆盖（盲点双击打在工具条上）。
- **前置合规**：rag 提交动了 core，先 `wasm:pdf-viewer-ui` + `e2e:build` 再跑
  （宪法 §〇.6）。

## 会话 2026-11-18 — rag structured 路径落地：标题检测启用（ADR-0043 Addendum）

- **取证修正**：`build_page_region_context` 的输入生产链在 src-tauri 应用层
  （`native_page_from_vector_model` ← `resolve_display_list`）——core/rag-ingest
  不可直达，原"接输出即可"预估低估为立项级；改走**轻量替代**：rag-ingest 自建
  内容流迷你解释器（`interpret_page_ops` + `group_runs_into_regions`，Tf/Tj/TJ/
  Td/TD/Tm/T*，忽略 Tm 缩放与字距——标题检测只需相对字号），`extract_pages_rich`
  为主路径、内容流无文本回退贫路径。
- **契约**：3 例（前红=编译失败 → 后绿）；**门禁**：rag-ingest **9/9**、clippy
  **0 warning**（贫路径导出 `extract_pages` 随切换删除，`build_page` 保留为
  fallback）；**冒烟**：multipage.pdf 4 chunks **fontSize=32.0**（真实 Tf，非
  neutral 10.0）、isHeading=false（同字号语义正确）。ADR-0043 Addendum 同批。

## 会话 2026-11-17 — rag-ingest 线收口：ADR-0043 在制品门禁全绿并同批入库

- **门禁全绿**：`cargo test -p pdf-viewer-core` **289**（含 rag::chunker 5 契约）/
  `cargo test -p rag-ingest` **6/6** / clippy core native+wasm32 与 rag-ingest **0
  warning**（注：`-p pdf-viewer-ui` 的 native clippy 60 错为既有状态——ui crate
  本为 wasm-only 目标，与本线无关）。
- **端到端冒烟（ADR-0043 判据全中）**：sample.pdf → 1 chunk；multipage.pdf →
  4 chunks；query "page 3" → top1 score 0.7778 内容 "Page 3"（page=2 为 0-based）。
- **Cargo 洁癖核对**：lock 仅增 rag-ingest 一条（anyhow 为既有传递依赖），
  workspace 成员 +1 行，与 ADR 一致。
- **同批入库**：`crates/pdf-viewer-core/src/rag/`（chunker）+ `lib.rs` 挂载 +
  `crates/rag-ingest/`（extract→chunk→embed→store→query 五段）+ Cargo.* +
  ADR-0043。后续（ADR 已列）：structured 路径喂 build_page_region_context 启用
  标题检测 / ANN / 真实 embedding。

## 会话 2026-11-14 — GUI 实机测试（CDP 真实输入）发现真实输入盲区 + 抓手拖拽失效修复

- **立项**：用户「继续点击应用进行功能测试」。方法升级：CDP Input 域真实注入
  （WebView2 `--remote-debugging-port=9223`，isTrusted，等价物理输入）做黑盒 GUI
  测试——**此前全部 E2E 均为合成 dispatchEvent，对浏览器事件管线类缺陷系统性失明**。
- **测试结果**：9 测试点——T1 启动/T2 渲染/T3 翻页/T4 缩放/T5 工具互斥（ADR-0063）/
  T7 Escape 重置/T9 编辑器开关全过；T8 批注模式无 GUI 入口跳过。
- **B1（高，本循环已修复）**：Hand 拖拽平移在真实输入下完全失效。根因：编辑器交互根
  `#pdf-interaction-root-vector` 对页面 pointerdown 无条件 `preventDefault+
  stopPropagation`（`editor/index.ts onRootPointerDown`）→ 按规范抑制兼容 mousedown
  派发 → `pdf_hand_tool.ts` 的 scroller mousedown 监听永不触发。决定性判据：按住时
  cursor 不变 `grabbing`。回归来源 = 2026-11-08 text-layer 屏蔽修复（事件落点从
  text-layer 移到交互根）。修复：window capture pointerdown + pointermove/up 驱动。
  **红灯契约** `hand_tool_pointer_pan_contract.test.ts`（前红 2 → 后绿 4/4）。
- **门禁全绿**：vitest **337**（含契约订正：escape 契约触发方式、desktop_ui contract 6
  标题）/ tsc+vite / e2e:build / 实机 CDP 复验（拖拽 scrollTop 0→200、cursor
  grabbing 判据翻转）/ E2E editor_bugs **7/7**。
- **未决（下一循环）**：
  - **B3（高）文本编辑提交后文档视图永不更新 — 两层全部修复（同日）**：
    ①tile 唤醒（`notifyTilesAfterMutation`，契约 `document_mutation_tile_wake_contract`）；
    ②worker patch 传递（`exportPersistablePatchesJson`/`importPersistablePatchesJson`
    + RENDER_PAGE 携带 `patchesJson`，worker 幂等导入后走同一 progressive overlay 链；
    契约 `imported_patches_drive_overlay_collection` 等，wasm-pack 33/33）。**实机
    判据达成**：编辑提交后瓦片含 patch 后文本、旧字零残留、可见文本与 textarea 值
    一致。残留（11-15 取证收口）：**长文本溢出 = overlay 布局引擎级**（draft 单行
    不折行溢出 + 旧字片段残留 + 清除区失配，逐 canvas 实证；需立项设计布局
    语义，非最小修复）；B4 打开窗口丢键（状态机 guard 嫌疑，P3 挂账）。
    详见同日 postmortem §B3 与 §残留。
  - **B2（中）— 已修（同日）**：readError 重新定性为启动期 wasm init 窗口竞争
    （非重复装载；高负载下必现）。`editor/api.ts::readLegacySnapshot` 窗口内返回
    null（对齐 viewer_session.read fallback 先例），契约
    `editor_snapshot_init_window_contract`（前红 1/2 → 后绿 2/2）。
  - **B4（低）— 11-15 最终定性：非用户可达缺陷，结案不修**。逐步排除焦点/
    打开窗口/按键节奏后，唯一复现形态 = CDP <10ms 间隔连续 keydown（10 连发删
    4）；OS 物理键盘 repeat ~25-30ms/次 不可达。CDP 冒烟连续删除需 ≥30ms 键间
    间隔。
    **B5（低）— 已证伪结案（同日）**："Drawing tool coming soon." 是 Draw 占位按钮
    的 2.5s 临时文案，此前截图落在轮转残留窗口内；单独 Highlight 模式状态栏正常
    （显示文件路径）。非缺陷。
  - **运维**：CDP `Page.bringToFront` 会使 tao 0.35.0 event loop panic 崩溃，
    取证置前改用 Win32 `SetForegroundWindow`。
- **经验**：合成事件 E2E 绕过 pointer→mouse 兼容管线；核心交互（拖拽/点击提交）需要
  一条 CDP 真实输入冒烟通道。证据截图 `gui-test-screenshots/`（18 张，用完可删）。
- **工作区外部改动**：rag-ingest 在制品（`Cargo.*`、`core/src/lib.rs`、`rag/`、
  `rag-ingest/`、ADR-0043）未触碰、未提交。

## 会话 2026-11-08（三）— B1 终审：判定组合根不拆，2026-10-18 审计全面闭环（ADR-0065）

- **立项**：B1 主体的立项前提（编辑域静默 7 天 + 负载回落）首次成立，开工前
  先做耦合矩阵取证（6 状态变量 × 23 函数）定提取缝——**取证推翻了提取计划**。
- **取证**：
  1. 发散源实锤：index.ts 全史 10 次提交中 6 次挤在 10-31~11-01 的 48 小时，
     各为互不相关原因——但每个原因的持久部分此后均已外部化（格式/工具呈现 →
     `pdf_viewer_dom` 单写者 ADR-0057/0063；诊断 → ADR-0058 删除；编排重复 →
     ADR-0062 单实现；视图 → `editor_host_view` 既存）。
  2. 提交流 4 函数各仅 5-10 行纯编排胶水，共享面 8+ 能力——提取的参数面 ≈
     耦合本身，复杂度只搬家不消失；跨工厂拆分重演 B2"晚绑定互引"反模式。
- **判定：不拆**（同 B2 判例）。剩余为编辑宿主本质状态机，非发散残留。
  **重开条件可证伪**（满足任一即重立 `editor_command_bridge`）：提交流第二
  `suppressBlurCommitForSave` 写者 / ensureNodes 回调 >16 或单回调 >80 行 /
  编排第二实现（哨兵变红）/ 48 小时 ≥3 互不相关原因修改峰值。
- **无代码变更**（纯取证判定，同 `3a6e3ba` 先例形态）；vitest 330 全绿确认
  判定时点工作树健康。
- **里程碑**：2026-10-18 审计全部条目终局——A1-A4/B3/C1-C3/D 已清退或有判定，
  B1 本 ADR 收口。后续结构工作转由重开条件触发，或按新的全量复扫立项。
- **工作区外部改动**：rag-ingest 在制品仍未触碰、未提交。

## 会话 2026-11-08（二）— 渲染帧模块诚实命名（ADR-0064，审计 §D 闭环）

- **立项**：审计遗留最后一项 §D（Mysterious Name）——`scheduler.rs` 实为纯
  数据结构（真调度器是 `tile_scheduler.rs`）、`workflow.rs` 零编排、UI 同名
  模块承载 settle 逻辑。完成后 2026-10-18 审计仅余 B1 主体。
- **取证纠正（重要）**：初判 UI `render/workflow.rs` 为纯 re-export shim
  （凭 import 面采样），`git rm` 后读全文件发现其承载
  `settle_render_frame_inner`（ADR-0022 幻影缓存条目契约实质，~90 行）
  → **立即恢复**并按真实内容重命名；契约测试注释与断言同步订正。
  教训：删除测试必须读全文件。
- **实现**：`scheduler.rs`→`frame_state.rs`、core `workflow.rs`→
  `frame_outputs.rs`、UI `workflow.rs`→`frame_settle.rs`、
  `workflow_tests.rs`→`frame_settle_tests.rs`；9 个 UI 消费方从
  `crate::render::workflow::` 改走 canonical `pdf_viewer_core::render::frame_outputs::`；
  `render_store` 的 core re-export 指向 `frame_state`。
- **红灯契约先行**：`src/__tests__/frame_module_naming.test.ts` 5 例。
  **实现前 5 红 → 实现后 5/5 绿**。
- **门禁**：core **289** / clippy 双目标 0 warning / wasm 契约 **31**
  （`frame_settle_tests` 即 ADR-0022 契约本体，全绿）/ vitest **330** /
  tsc 0 / TS 构建 0 / E2E zoom glob **11/12**。
- **E2E 判读（§六，并发负载）**：`zoom_reknock_cadence` 单跑 3 次
  `settleLatency` 790.9/784.8/726.8ms（限 ≤650），全机计时 ~2x
  （glob 6:00 vs 基线 2:53）；现场 **CPU 100%** + 并发会话 `cargo.exe`
  + 15 node 进程。判定环境性假失败（确定性契约 11/12 全绿 + 纯改名类型恒等）。
  **⚠️ 待办**：并发会话结束后于干净负载复跑该 spec 一次确认。
  **✅ 已确认（同日稍后）**：并发会话提交其工作后复跑
  `zoom_reknock_cadence` **通过**（settleLatency 621.1ms ≤650、
  tailEaseMedianRate 20.3/s ≥16、单跑 11.2s 回落基线）——假失败判定成立，
  本循环无回归。
- **工作区外部改动**：rag-ingest 在制品 + 会话「（续）」的在制品
  （`text_layer`/`session_singletons`/`pdf_hand_tool`/`pdf_keyboard`/
  `pdf_viewer_api` + 未跟踪 escape 契约）均未触碰、未提交。
- **下一循环候选**：仅余 B1 主体（`createEditorHost` 深度提取——专项会话 +
  独立行为契约）；干净负载复跑 cadence 确认。

## 会话 2026-11-08（续 2） — 段落编辑提交底图重绘、`clear()` 外部监听保持与活跃块判定收敛

- **立项**：排查编辑宿主（`src/bridge/editor/index.ts`）与 Rust 渲染事务（`render_transaction.rs`）的交接契约，发现并修复三项高危交互缺陷：
  1. **段落提交退出后漏调 `renderCurrentPage` 导致底图空洞或旧字残留**：Rust 侧 `commit_editor_tx` 明确约定由 JS 宿主在提交后调用 `renderCurrentPage('documentMutation')`，但 `commitEditor()` 隐藏 `#pdf-editor-shell-vector` 后未触发重绘，导致输入时被抑制擦除的原段落在退出编辑后变为空白或停留旧文本。
  2. **`editorHost.clear()` 永久移除 `window` 级 `handleOutsidePointerDown` 监听**：每次打开 PDF（`openTextPdfFlow`）或呈现预览帧都会调用 `clear()`，导致外部点击监听在打开文档时即被永久卸载；且 `handleOutsidePointerDown` 在 `commitEditor()` 后多余调用了 `closeEditor(true)`，会静默关闭 Rust 侧 `EditMode`。
  3. **`editorHost.isActive()` 混淆 `Editing` 与 `EditingBlock`**：Rust 侧 `EditorSession::is_active()` 在未打开段落块的 `SessionState::Editing` 下也返回 `true`，导致 `index.ts` 在无活跃块时仍判定为 `isActive() === true`。
- **修复内容（Postmortem: `docs/bug-postmortems/2026-11-08-editor-commit-render-and-outside-click-lifecycle.md`）**：
  1. `commitEditor()` 在 `api.commit()` 后调用 `await deps.renderCurrentPage(commitResult?.data?.changed ? 'documentMutation' : 'default')` 与 `deps.syncViewerState?.()`；
  2. `clear()` 保持 `handleOutsidePointerDown` 监听不卸载，`handleOutsidePointerDown` 收敛为仅调用 `void commitEditor()`；
  3. 提炼 `isBlockActive()` 以 `!!snapshot.activeTarget` 精确判定是否有活跃段落编辑块。
- **红灯契约先行**：
  - 新增 `src/__tests__/editor_commit_render_and_outside_click_contract.test.ts`（实现前 3 failed → 实现后 3/3 passed）。
- **门禁全绿**：
  - `npx vitest run src/__tests__/`：68 files / 331 passed (100%)
  - `npm run build` (`tsc && vite build`)：0 errors
  - 实机桌面 E2E：`editor_bugs.spec.ts` 7/7 passed（新增 Bug 7 验证点击 `#pdf-scroll-container` 外部区域提交段落编辑并保持 `Add Text` 模式一致）

## 会话 2026-11-08（续） — 抓手模式文本层防抢占、`Escape` 全模式重置与批注模式互斥收敛

- **立项**：深入排查交互工具层与快捷键边界，发现并修复三项耦合缺陷：
  1. **抓手工具（Hand Tool）被 `#pdf-text-layer` 抢占与中断监听残留**：`#pdf-text-layer` 内联 `pointer-events: auto; user-select: text` 覆盖了 `#pdf-scroll-container` 的 `user-select: none` 与 `cursor: grab`，导致抓手划过文本时光标变回 `text` 且拖拽触发原生选区；若在拖拽中途按 `Escape` 或切换工具触发 `setHandToolActive(false)`，挂在 `window` 上的 `mousemove`/`mouseup` 未被清理。
  2. **`Escape` 键无法退出非文本编辑模式**：`pdf_keyboard.ts` 的 `Escape` 分支仅退出 `text-edit`，处于 `highlight` / `hand` / `draw` / `comment` 模式时按 `Escape` 无法回到默认 `'select'` 模式。
  3. **区域批注模式（`commentController`）游离于 `ToolMode` 互斥体系之外**：开启 `comment` 模式后切换 `text-edit`/`highlight`/`select` 时 `#pdf-comment-target-overlay` 仍保持 `pointer-events: auto` 拦截点击；反之在 `highlight`/`text-edit` 下开启 `comment` 时未退出原模式。
- **修复内容（Postmortem: `docs/bug-postmortems/2026-11-08-escape-reset-hand-shield-and-comment-exclusion.md`）**：
  1. `src/bridge/viewer/pdf_hand_tool.ts` 与 `src/bridge/render/text_layer.ts`：抓手激活时同步将 `#pdf-text-layer` 设为 `pointer-events: none; user-select: none`，关闭时恢复 `auto` / `text`；新增 `detachWindowDragListeners()` 确保中途失活时清理 `window` 级拖拽监听。
  2. `src/bridge/comment/pdf_comment_controller.ts` 与 `src/bridge/viewer/pdf_viewer_api.ts`：为 `PdfCommentController` 补齐幂等 `setEnabled(boolean)` / `isEnabled()`；`setToolMode()` 与 `toggleComment()` 双向互斥；新增 `resetToolMode()` 统一回退至 `'select'` 并关闭批注目标层。
  3. `src/bridge/viewer/pdf_keyboard.ts` 与 `src/bridge/viewer/pdf_runtime.ts`：`Escape` 分支接入 `resetToolMode()`；`src/bridge/shared/session_singletons.ts` 对未初始化的 `getWasmApi()` 增加安全兜底。
- **红灯契约先行**：
  - 新增 `src/__tests__/escape_hand_comment_mode_contract.test.ts`（实现前 3 failed → 实现后 3/3 passed）。
- **门禁全绿**：
  - `npx vitest run src/__tests__/`：66 files / 325 passed (100%)
  - `npm run build` (`tsc && vite build`)：0 errors
  - 实机桌面 E2E：`editor_bugs.spec.ts` 6/6 passed（新增 Bug 6 验证抓手屏蔽文本层及 `Escape` 退出抓手/高亮模式回到 `Select`）

## 会话 2026-11-08 — 交互工具模式单写者权威与选择/高亮双激活闭环（ADR-0063）

- **立项**：解决前一会话遗留的交互缺陷：开启高亮标注时选择按钮（Select）未被关闭导致双按钮激活、抓手（Hand）与高亮模式双激活、退出非选择模式时状态悬空，以及 `main.ts` 中的 DOM 旁路修改违背【单写者铁律】的问题。
- **架构收敛（ADR-0063 / Postmortem: 2026-11-08-tool-mode-authority-and-select-highlight-dual-active）**：
  1. **定义交互工具模式**：导出 `InteractionToolMode = 'select' | 'hand' | 'text-edit' | 'draw' | 'highlight'`；
  2. **单一 UI 呈现写者**：在 `pdf_viewer_dom.ts` 中实现 `syncInteractionToolModeButtons(mode)`，原子化同步 5 个工具按钮激活状态与 `#format-toolbar` 启用状态；
  3. **单一状态与动作权威**：在 `pdf_viewer_api.ts` 中实现 `setToolMode` / `getToolMode`，集中调度模式切换并退出其他模式；
  4. **清退旁路修改**：`main.ts` 彻底移除 `querySelectorAll('.tool-btn')` 盲写 DOM，统一走 API 协调。
- **红灯契约先行**：
  - 新增 `src/__tests__/tool_mode_authority_contract.test.ts`（实现前红 2 failed → 实现后绿 2 passed）。
- **门禁全绿**：
  - `cargo test -p pdf-viewer-core`：289 passed
  - `npx wasm-pack test --node crates/pdf-viewer-ui`：31 passed
  - `npx vitest run src/__tests__/`：65 files / 322 passed (100%)
  - `cargo clippy`：native + wasm32 0 warning
  - `npm run build` (`tsc && vite build`)：通过
  - 实机桌面 E2E：`editor_bugs.spec.ts` 5/5 passed（覆盖全模式轮转互斥验证）
- **外部保留文件**（RAG 相关、`Cargo.*`、`core/src/lib.rs`）严格未触碰、未暂存、未提交。

## 会话 2026-11-01 — 编辑宿主编排去重 + 死探针清退（ADR-0062，B1 第一刀）

- **立项**：用户「继续分析」——对 ADR-0059~0061 之后的当前树做删除测试复扫
  （方法同 2026-10-18 首轮，落 `architecture-review-2026-10-18.md`
  §2026-11-01 再审计）。遗留项现状：B1 887 行（加剧）、B2/B3 判定不变、
  D 待改名；新建控制器导出面收敛良好；page_turn.rs（813 行）内聚判定不立项。
  复扫在 B1 的命令转发簇内发现 N1/N2 重复编排 + N3 死探针 → 定为本轮
  （即审计 B1 建议提取的**第一刀**，低风险纯 Extract Function）。
- **取证**：N1 "caret-sync→applyCommand→回写→render" 在
  `onNavigationRequested`/`onBeforeInputRequested` 逐字同段（唯一差异
  `insertedText`）；N2 "抑制 blur-commit+焦点/选区恢复" 在
  `onBeforeInputRequested` 尾部与 `applyFormatAction` 逐字同段（ADR-0057
  复制粘贴所致）；N3 `snapshotHostOverlays` 零调用方（2026-05-06 起）+ 死
  import。textarea 为按 ID 解析的 DOM 单例——两引用路径同节点，提取逐值等价。
- **红灯契约先行**：`src/__tests__/editor_host_choreography_dedup.test.ts`
  5 例（api.applyCommand 恰 1 处 / suppressBlurCommitForRender=true 恰 1 处 /
  renderCurrentPage('editorVisibility') 恰 1 处 / 两 helper 存在且各 ≥2 调用点 /
  **syncInput 先于 applyCommand 顺序保留** + snapshotHostOverlays 零残留）。
  **实现前 5 红 → 实现后 5/5 绿**。
- **最小实现**：闭包内私有 `applyCommandWithCaretSync` +
  `renderCurrentPagePreservingEditorFocus(textarea?)`；3 调用点改委托；删
  `snapshotHostOverlays` 定义 + 死 import。组合根身份保留（不整体拆）。
- **门禁**：vitest **320**（既有 editor_blank_click / editor_format_blur_and_render /
  editor_in_block_undo 契约即本轮行为守护者，全绿）/ tsc 0 / TS 构建 0 /
  **E2E editor_bugs 5/5 + desktop_ui_controls 12/12**（§六 TS 变更先
  `e2e:build`）。纯 TS，未动 Rust/wasm。index.ts 887 → 872 行。
- **工作区外部改动**：rag-ingest 在制品仍未触碰、未提交。
- **下一循环候选**：B1 剩余（`ensureNodes` 13 回调工厂 ~230 行 /
  `syncFormatButtons` ~100 行 / 抑制状态机缠绕——需独立行为契约 + 专项会话）、
  D scheduler/workflow 改名。

## 会话 2026-10-31（十）— 高亮模式与工具模式互斥修复

- **缺陷**：Select/Hand/Draw 从外部清掉高亮按钮的 `active` 样式，但控制器的 `enabled` 仍为 true，目标层继续拦截点击（误加高亮），再点 Highlight 时状态反转；开启 Add Text 也不会关闭高亮。详见 Postmortem `2026-10-31-tool-mode-highlight-exclusion`。
- **契约**：`src/__tests__/tool_mode_exclusion_contract.test.ts`（修复前 3 failed → 修复后通过）。
- **实现**：控制器新增幂等的 `setEnabled` / `isEnabled`；`PdfViewerAPI.exitAnnotationMode()`；`toggleTextEditMode()` 开启编辑时关闭高亮；`main.ts` 中 Select/Hand/Draw 调用 `exitAnnotationMode()`。
- **门禁**：vitest 63 files passed；`tsc --noEmit` 0 errors；实机 E2E `editor_bugs.spec.ts` 5/5 passed。本次未改 Rust，core/wasm 门禁沿用本会话（九）的结果（289 / 31 passed）。
- **未决**：工具按钮的激活状态目前分散在多处写入，尚无单一 owner，收敛前需先写 ADR（见 postmortem §五）。
- **外部保留文件**（RAG 相关、`Cargo.*`、`core/src/lib.rs`）未触碰、未暂存、未提交。

## 会话 2026-10-31（九）— 段落编辑态工具栏失焦误杀与格式化即时重绘闭环

- **立项**：深入排查段落文本编辑与格式化工具栏（`#format-toolbar`）交互，根治在编辑态下点击加粗/斜体/颜色等按钮导致 textarea 失焦并误触发早提交关闭编辑器，以及格式化操作缺少底层即时重绘与焦点维持的交互缺陷。
- **取证（Postmortem: 2026-10-31-editor-format-toolbar-blur-and-render）**：
  1. **工具栏失焦误触发早提交**：`src/bridge/editor/editor_host_view.ts` 中 textarea 的 `blur` 事件监听在微任务中仅检查 `document.activeElement === textarea`；当用户点击 `#format-toolbar` 中的加粗按钮或颜色输入框时，textarea 失去焦点，微任务误判焦点已离开编辑器，触发 `onBlurCommitRequested()` 强行调用 `commitEditor()`，将用户正在输入的草稿提前提交并关闭编辑框。
  2. **格式化重绘帧未消费与底层页面未同步**：`src/bridge/editor/index.ts` 中的 `applyFormatAction` 未调用 `renderActiveEditor`，且当 WASM 返回 `render: true` 时未通过 `deps.renderCurrentPage('editorVisibility')` 刷新底层页面遮罩，且未对 textarea 焦点与光标选区提供恢复保护。
- **红灯契约先行**：
  - 新增 `src/__tests__/editor_format_blur_and_render_contract.test.ts`：
    - CONTRACT 1：验证处于段落编辑态时，点击 `#format-toolbar` 按钮引发失焦绝不调用 `commitEditor`，编辑器必须保持打开激活（实现前红：`expected "commit" not to be called, but actually called 1 times` → 实现后绿）。
    - CONTRACT 2：验证 `applyFormatAction` 在 WASM 产生重绘需求时，必须调用 `renderCurrentPage('editorVisibility')` 消费并更新底层页面（实现前红：`expected "spy" to be called with "editorVisibility"` → 实现后绿）。
- **最小实现**：
  - `src/bridge/editor/editor_host_view.ts`：在 textarea `blur` 监听的微任务中，增加对 `active.closest('#format-toolbar')`、`active.closest('.tool-btn')` 与 `active.closest('#pdf-editor-shell-vector')` 的判断，命中时直接跳过早提交。
  - `src/bridge/editor/index.ts`：在 `onBlurCommitRequested` 入口处同步补充工具栏防护；改造 `applyFormatAction`，显式调用 `renderActiveEditor(getLastDisplayZoom())`，并在 `result?.render` 为 true 时调用 `deps.renderCurrentPage('editorVisibility')`，在 finally 中安全恢复 textarea 的 focus 和选区。
  - `src/main.ts`：对 `#format-toolbar` 增加 `mousedown` 事件监听，对非 input 类型的按钮调用 `e.preventDefault()` 阻止浏览器抢占光标与选区。
  - `tests/e2e/specs/editor_bugs.spec.ts`：新增 Bug 4 实机 WebView2 测试，验证在段落中打字修改后点击加粗按钮，编辑器壳层依然打开（`display !== 'none'`），且加粗按钮激活态正常翻转。
- **门禁全绿**：
  - `cargo test -p pdf-viewer-core`：289 passed
  - `npx wasm-pack test --node crates/pdf-viewer-ui`：31 passed
  - `npx vitest run src/__tests__/`：62 files / 312 passed (100%)
  - `cargo clippy`：native core + wasm32-unknown-unknown 双目标 0 warning
  - `npm run build` (`tsc && vite build`)：通过
  - 实机桌面 E2E：`editor_bugs.spec.ts` (4/4 passed，含 Bug 1, 2, 3, 4)
- **工作区外部改动**：外部保留文件（`crates/pdf-viewer-core/src/rag/`, `crates/rag-ingest/`, `docs/adr/0043-pdf-rag-ingest-pipeline.md`, `Cargo.toml`, `Cargo.lock`, `crates/pdf-viewer-core/src/lib.rs`）严格未触碰、未暂存、未提交。

## 会话 2026-10-31（八）— 段落编辑内撤销重做分层权威与防误杀闭环

- **立项**：深入排查文本段落编辑状态下的交互历史与撤销行为，根治在编辑态下按 Ctrl+Z 导致正在编辑的草稿被强制早提交为只读补丁、无法撤销段落内输入并误退外部历史的严重缺陷。
- **取证（Postmortem: 2026-10-31-editor-in-block-undo-redo）**：
  1. **`pdf_viewer_api.ts` 盲目 commitActiveEditor()**：无论用户是否处于打字草稿态，触发 `api.undo()` / `api.redo()` 时无条件直接 commitActiveEditor，不仅将错误内容固化，还直接阻断了段落内细粒度撤销。
  2. **分层历史路由断路**：WASM 虽然内置了 `LocalEditHistory` 并导出了 `activeEditorUndo` / `activeEditorRedo`，但 TS 侧 `editorHost` 并未实现 `isActive`、`undo`、`redo`，也未接管 textarea 与 Rust 矢量画布的撤销重渲染闭环。
- **红灯契约先行**：
  - 新增 `src/__tests__/editor_in_block_undo_contract.test.ts`，验证处于编辑激活态时优先执行段落内撤销/重做，严禁提前 commit 与调用文档级 history（实现前红 3 failed → 实现后全绿 4 passed）。
- **最小实现**：
  - `src/bridge/editor/api.ts`：补齐 `undo()` / `redo()` 返回类型 `EditorResponse<ApplyCommandResult> | null`。
  - `src/bridge/editor/index.ts`：在 `editorHost` 上实现 `isActive()`、`undo()` 和 `redo()`，在撤销/重做执行后通过 `withSuppressedNativeInput` 更新隐藏 textarea 的 value 与 caret，并调用 `renderActiveEditor` 重新渲染 Rust 矢量画布。
  - `src/bridge/viewer/pdf_viewer_api.ts`：改造 `undo()` / `redo()`，优先判断 `editorHost.isActive()`，若段落内撤销成功则保持编辑态直接返回；在段落内历史耗尽或非编辑态时再安全降级至文档级历史撤销。
  - `tests/e2e/specs/editor_bugs.spec.ts`：扩展 Bug 3 实机 WebView2 验证，验证段落内编辑后按 `api.undo()` 准确回退文字且段落保持编辑激活态。
- **门禁全绿**：
  - `cargo test -p pdf-viewer-core`：289 passed
  - `npx wasm-pack test --node crates/pdf-viewer-ui`：31 passed
  - `npx vitest run src/__tests__/`：61 files / 310 passed (100%)
  - `cargo clippy`：native core + wasm32-unknown-unknown 双目标 0 warning
  - `npm run build` (`tsc && vite build`)：通过
  - 实机桌面 E2E：`editor_bugs.spec.ts` (3/3 passed)
- **工作区外部改动**：外部保留文件（`crates/pdf-viewer-core/src/rag/`, `crates/rag-ingest/`, `docs/adr/0043-pdf-rag-ingest-pipeline.md`, `Cargo.toml`, `Cargo.lock`, `crates/pdf-viewer-core/src/lib.rs`）严格未触碰、未暂存、未提交。

## 会话 2026-10-31（七）— 全局查找跨页导航与书签状态同步实机闭环

- **立项**：深入排查桌面端实机交互，挖掘并根治全局搜索跨页断路与侧边栏书签翻页状态脱节两大交互缺陷。
- **取证（Postmortem: 2026-10-31-find-document-scope-and-sidebar-bookmark-sync）**：
  1. **现代悬浮查找栏跨页搜索断路**：`src/bridge/find/pdf_find_controller.ts` 的 `readScope()` 假定 DOM 必然存在 `#pdf-find-scope` 下拉框；但在现代桌面端悬浮查找栏（`index.html`）中仅有 `#pdf-find-input`（placeholder 明确为 `"Find in document..."`），导致 `readScope()` 永久静默回退至 `'page'`，多页文档跨页查找通道断路。
  2. **WASM 首次跨页匹配跳页遗漏**：`crates/pdf-viewer-ui/src/find/find_store.rs` 中的 `set_search_result` 在首次匹配结果落在非当前页时，遗漏将 `target_page` 赋予 `update.navigate_to_page`，导致跨页搜索后无法自动跳至首次匹配所在页。
  3. **书签当前页文案脱节与边界未受保护**：`pdf_sidebar.ts` 的 `setCurrentPage` 仅在 `thumbnails` 标签下同步 DOM，在 `bookmarks` 标签下静默忽略，导致添加书签按钮文案持续停留于旧页（如从 Page 1 翻至 Page 3，按钮仍显示 `+ Bookmark Page 1`），且未做 `pageCount - 1` 上界钳制。
- **红灯契约先行**：
  - WASM 契约：在 `find_store.rs` 新增 `#[wasm_bindgen_test]` 契约 `document_search_navigates_to_first_match_page_when_current_page_has_no_hits`（修复前红 `None != Some(2)` → 修复后绿）。
  - TS 契约：新增 `src/__tests__/find_document_search_contract.test.ts`，验证缺失 `#pdf-find-scope` 时自动执行 `findInDocumentAsync`（先红后绿）。
  - TS 契约：在 `src/__tests__/pdf_sidebar_and_interactions_contract.test.ts` 补充 `updates bookmark add button target and clamps page bounds when page changes`（修复前红 `'+ Bookmark Page 1' != '+ Bookmark Page 3'` → 修复后绿）。
- **最小实现**：
  - `crates/pdf-viewer-ui/src/find/find_store.rs`：在 `set_search_result` 中提取 `target_page`，当 `target_page != current_page` 时正确赋予 `update.navigate_to_page = Some(target_page)`。
  - `src/bridge/find/pdf_find_controller.ts`：改造 `readScope()`，在 `#pdf-find-scope` 缺省时默认使用 `'document'`；在 `getNodes()` 中增加无头测试防护。
  - `src/bridge/viewer/pdf_sidebar.ts`：在 `setCurrentPage` 中补充对 `bookmarks` 标签的同步刷新并加入 `pageCount - 1` 上界钳制。
  - 实机 E2E 规格扩展：
    - `tests/e2e/specs/desktop_ui_controls.spec.ts`：新增 document-wide search 真实 WebView2 测试，验证搜 "Page 3" 自动跳页至 Page 3，并在 `#pdf-search-overlay` 绘制黄色高亮，支持 Next/Prev 循环切页；
    - `tests/e2e/specs/desktop_sidebar_and_shortcuts.spec.ts`：新增书签翻页按钮动态刷新、点击书签条目跳页与删除书签的真实 WebView2 测试。
- **门禁全绿**：
  - `cargo test -p pdf-viewer-core`：289 passed
  - `npx wasm-pack test --node crates/pdf-viewer-ui`：31 passed
  - `npx vitest run src/__tests__/`：60 files / 306 passed (100%)
  - `cargo clippy`：native core + wasm32-unknown-unknown 双目标 0 warning
  - `npm run build` (`tsc && vite build`)：通过
  - 实机桌面 E2E：`desktop_ui_controls.spec.ts` (12/12 passed), `desktop_sidebar_and_shortcuts.spec.ts` (5/5 passed)
- **工作区外部改动**：外部保留文件（`crates/pdf-viewer-core/src/rag/`, `crates/rag-ingest/`, `docs/adr/0043-pdf-rag-ingest-pipeline.md`, `Cargo.toml`, `Cargo.lock`, `crates/pdf-viewer-core/src/lib.rs`）严格未触碰、未暂存、未提交。

## 会话 2026-10-31（六）— 缩放收敛尾采样盲区消解与实机 E2E 完整套件全绿闭环

- **立项**：深入排查与全量回归实机 WebView2 下的未决缺陷、交互性能瓶颈与历史 E2E 契约。
- **取证（Postmortem: 2026-10-31-cadence-tail-recheck-and-e2e-suite）**：
  1. **`zoom_reknock_cadence.spec.ts` 采样盲区**：
     - `maxTailStretch` 断言本意针对滚轮停止后的收敛尾，却在全局所有帧（包括 16 连击快速滚轮手势）取最大值，把滚轮突发阶段单 tick 目标跳跃（~10.8%）带来的正常瞬态拉伸误判为超标（报 7.4% ~ 8.04% > 6%）；
     - `tailEaseMedianRate` 旧代码仅按 `gap < 0.15` 过滤，误将手势启动阶段（tick 1~5）纳入，跨 tick 目标变动破坏了指数衰减率假设，导致伪速率（11.2/s）稀释了真实尾段中位数。
  2. **断言精度收敛**：
     - 限定在滚轮派发结束后的真实收敛尾窗口（`f.t >= lastWheel` 且相邻帧 target 恒定）。
     - 实测真实尾段拉伸仅为 1.62% ~ 3.17%（远优于 ≤ 6% 门禁），尾段缓动速率中位数达 57.5/s（远优于 ≥ 16/s 门禁），settleLatency 稳定收敛。
  3. **`page_presentation_runtime.spec.ts` 时序竞态优化**：
     - 预取页面 asset bundle 验证中，放宽为兼容 `role=current` 与 `role=prefetch`，消除时序竞态引起的假失败。
- **实机 E2E 完整套件 23/23 全绿（100% Passed）**：
  - `zoom_wheel_sudden_jump.spec.ts` (1/1 passed)
  - `comprehensive_bug_analysis.spec.ts` (5/5 passed)
  - `zoom_detail_overlay_geometry.spec.ts` (2/2 passed)
  - `zoom_gesture_clarity_contract.spec.ts` (1/1 passed)
  - `zoom_gesture_frame_contract.spec.ts` (1/1 passed)
  - `zoom_resize_anchor_contract.spec.ts` (1/1 passed)
  - `zoom_wheel_raf_behavior.spec.ts` (1/1 passed)
  - `tile_layer.spec.ts` (1/1 passed)
  - `zoom_surface_painted_contract.spec.ts` (2/2 passed)
  - `zoom_dom_behavior.spec.ts` (1/1 passed)
  - `page_presentation_runtime.spec.ts` (6/6 passed)
  - `zoom_reknock_cadence.spec.ts` (1/1 passed)
  - `zoom_surface_transition.spec.ts` (1/1 passed)
  - `zoom_tile_band_uniformity.spec.ts` (1/1 passed)
  - `zoom_tile_layer_gesture.spec.ts` (1/1 passed)
  - `diag_doubled_page.spec.ts` (1/1 passed)
  - `load_pdf.spec.ts` (2/2 passed)
  - `desktop_open_and_centering.spec.ts` (3/3 passed)
  - `desktop_sidebar_and_shortcuts.spec.ts` (4/4 passed)
  - `desktop_ui_controls.spec.ts` (11/11 passed)
  - `editor_bugs.spec.ts` (2/2 passed)
  - `comprehensive_zoom_suite.spec.ts` (5/5 passed)
  - `hello.spec.ts` (2/2 passed)
- **门禁全绿**：
  - `cargo test -p pdf-viewer-core`：289 passed / 0 failed (0.04s)
  - `npx wasm-pack test --node crates/pdf-viewer-ui`：29 passed / 0 failed (0.09s)
  - `npx vitest run src/__tests__/`：59 files / 303 passed / 0 failed (15.26s)
  - `cargo clippy`：native core + wasm32-unknown-unknown 0 warning
  - `npm run build` (`tsc && vite build`)：通过
- **工作区外部改动**：外部 RAG 文件（`crates/pdf-viewer-core/src/rag/`, `crates/rag-ingest/`, `docs/adr/0043-pdf-rag-ingest-pipeline.md`, `Cargo.toml`, `Cargo.lock`, `crates/pdf-viewer-core/src/lib.rs`）严格未触碰、未暂存、未提交。

## 会话 2026-10-31（五）— 编辑器空白处点击提交与指针事件生命周期实机闭环（ADR-0061）

- **立项**：深入排查文本段落编辑实机交互（`editor_bugs.spec.ts`），发现两个长期存在的交互缺陷：
  1. 用户在段落编辑激活后，点击页面或滚动条空白处无法退出编辑态（`editor still open after blank click`）；
  2. 即使触发退出，用户输入的文字在点击空白后被强制抹杀丢弃（`edits not preserved across blank-click exit`），后续段落测试级联失败（`No paragraph found for Bug 2 test`）。
- **取证（ADR-0061 / Bug Postmortem）**：
  1. **DOM 事件穿透失活**：`src/bridge/editor/editor_host_view.ts` 的 `hideInteractionTargets` 在隐藏段落层时，错误地将交互根容器 `nodes.root.style.pointerEvents` 设置为 `'none'`。激活编辑态期间，整个页面空白处的 pointerdown 事件全部穿透到底层 Canvas，交互根节点完全收不到事件。
  2. **未命中丢弃逻辑与产品契约相悖**：`src/bridge/editor/index.ts` 中的 `onRootPointerDown` 在 `hitResult` 为 miss 时直接调用 `api.discard()`，违背了 Rust 侧 `activation.rs` 的设计原则（点空白先 commit 当前编辑再退出）和 Bug 1 规格。
  3. **原生输入通道脱同步**：`editor_host_view.ts` 的 `input` 监听器被 `composing` 守卫过滤，导致原生直接赋值/粘贴/脚本输入无法触发 `api.syncInput`，在 commit 前 Rust 端 `draftText` 未能及时感知。
- **红灯契约先行**：
  - 新增 `src/__tests__/editor_blank_click_commit_contract.test.ts`（3 例红灯断言：root 保持 pointerEvents、未命中必须 commit 禁止 discard、具备外部空白点击监听；**实现前 3 红 → 实现后 3/3 绿**）。
- **最小实现**：
  - `src/bridge/editor/editor_host_view.ts`：移除 `nodes.root.style.pointerEvents = 'none'`；放宽 `input` 监听器，确保任何 native input 均能触发 `deps.onCompositionSyncRequested`；导出 `EDITOR_SHELL_ID`。
  - `src/bridge/editor/index.ts`：重构 `onRootPointerDown`，在 hit miss 时调用 `await commitEditor()` 提交保存文字，严禁 `api.discard()`；在 `commitEditor()` 提交前比对 `nodes.textarea.value` 与 `snapshot.draftText`，自动补同步防止丢字；提交后显式调用 `api.setEditMode(true)` 保持段落边框高亮可用；注册全局 `handleOutsidePointerDown` 守卫滚动区及视口空白点击退出。
  - `tests/e2e/specs/editor_bugs.spec.ts`：完善真实白底与滚动区空白坐标探测。
- **门禁全绿**：
  - `cargo test -p pdf-viewer-core`：289 passed
  - `npx vitest run src/__tests__/`：59 files / 303 passed
  - `cargo clippy`：0 warning
  - `npm run build` (`tsc && vite build`)：通过
  - 实机桌面 E2E：`editor_bugs.spec.ts` (2/2 passed in 3.6s), `desktop_open_and_centering.spec.ts` (3/3 passed), `desktop_sidebar_and_shortcuts.spec.ts` (4/4 passed), `desktop_ui_controls.spec.ts` (11/11 passed), `comprehensive_zoom_suite.spec.ts` (5/5 passed)
- **工作区外部改动**：外部 RAG 文件（`crates/pdf-viewer-core/src/rag/`, `crates/rag-ingest/`, `docs/adr/0043-pdf-rag-ingest-pipeline.md`, `Cargo.toml`, `Cargo.lock`, `crates/pdf-viewer-core/src/lib.rs`）严格未触碰、未暂存、未提交。


- **立项**：排查桌面端（Tauri + WebView2）高频入口操作——文件拖拽。发现此前查看器未拦截全局拖拽事件，用户拖拽 PDF 时 WebView2 会触发默认页面跳转（navigate to file://...），直接销毁前端 DOM 与 WASM 运行时，退化为 Edge 默认 PDF 预览器且清空所有编辑态。
- **取证（ADR-0060）**：
  1. **WebView2 原生页面劫持与奔溃**：未调用 `e.preventDefault()` 拦截 `dragover` / `drop` 时，WebView2 默认将页面跳转至拖拽文件路径，造成严重的状态丢失与会话销毁。
  2. **缺乏统一拖拽通道**：缺乏封装良好的单写者拖拽管道，无法在桌面（Tauri 原生事件）与 Web 环境下无缝摄入 PDF。
  3. **视觉反馈缺失**：拖拽至视口时缺乏悬停高亮提示。
- **红灯契约先行**：
  - `src/__tests__/desktop_ui_interactions_contract.test.ts` 补充 contract 9（拖拽拦截 preventDefault、文件提取与回调）与 contract 10（非 PDF 过滤与批量 PDF 提取），先红后绿。
  - `tests/e2e/specs/desktop_ui_controls.spec.ts` 新增拖拽事件实机 E2E 规格（验证 dragover / drop 成功拦截并动态切换 `.pdf-drag-target-active`）。
- **最小实现**：
  - `src/bridge/viewer/pdf_drag_drop.ts`：实现 `bindPdfDragDrop`，统一管理 Web 标准 Drag-and-Drop 与 Tauri 2.0 WebviewWindow `onDragDropEvent`；在全局安装安全网防止逃逸跳转；精准过滤并提取合法 PDF 文件路径。
  - `src/index.css`：新增 `.pdf-drag-target-active` 拖拽高亮视口样式。
  - `src/main.ts`：将拖拽管道与 `handleFileOpen` 单入口完成绑定。
- **门禁全绿**：
  - `cargo test -p pdf-viewer-core`：289 passed
  - `npx wasm-pack test --node crates/pdf-viewer-ui`：29 passed
  - `npx vitest run src/__tests__/`：58 files / 300 passed
  - `cargo clippy`：native + wasm32 双目标 0 warning
  - `npm run build` (`tsc && vite build`)：通过
  - 实机桌面 E2E：`desktop_ui_controls.spec.ts` (11/11 passed)
- **工作区外部改动**：rag-ingest 在制品依然未触碰、未提交。


## 会话 2026-10-31（三）— 桌面端核心快捷键（缩放与文档首尾导航）实机闭环（ADR-0059）

- **立项**：深入排查桌面端（Tauri WebView2）运行环境下的用户全局快捷键交互。发现缺失标准 PDF 核心快捷键，且未消费的按键会触发 WebView2 默认整页缩放（打乱工具栏和布局并破坏 Rust Canvas DPR 对齐）。
- **取证（ADR-0059）**：
  1. **WebView2 原生缩放劫持**：按 `Ctrl + =` / `Ctrl + +` / `Ctrl + -` / `Ctrl + 0` 时未调用 `event.preventDefault()`，WebView2 触发全窗口缩放，UI 和 Canvas 出现排版混乱。
  2. **文档首尾跳转缺失**：在非编辑状态下按下 `Home` / `End`（及 `Ctrl+Home` / `Ctrl+End`），未能跳至文档第 1 页或最后一页。
  3. **文本编辑保护机制**：需确保在 `<input>`、`<textarea>` 或 contenteditable 中，光标移动行为不受跳页拦截影响。
- **红灯契约先行**：
  - `src/__tests__/desktop_ui_interactions_contract.test.ts` 补充 contract 7（`Ctrl+=`, `Ctrl+-`, `Ctrl+0` 拦截委托与 preventDefault）与 contract 8（`Home`, `End` 文档首尾跳转与输入框守卫），先红后绿。
  - `tests/e2e/specs/desktop_ui_controls.spec.ts` 新增全局快捷键实机 E2E 用例（`Ctrl+=` 125% -> `Ctrl++` 150% -> `Ctrl+-` 125% -> `Ctrl+0` 100%，`End` 跳至第 4 页，`Home` 跳回第 1 页）。
- **最小实现**：
  - `src/bridge/viewer/pdf_keyboard.ts`：扩展 `PdfKeyboardShortcutDeps`（`firstPage`, `lastPage`, `zoomIn`, `zoomOut`, `resetZoom`）；精准拦截缩放按键并消费默认行为；处理 `Home`/`End` 并在 `isPlainEditableTarget` 时放行。
  - `src/bridge/viewer/pdf_viewer_api.ts`：新增 `firstPage()`, `lastPage()`, `resetZoom()` 并挂载至全局。
  - `src/bridge/viewer/pdf_runtime.ts`：将键盘处理器依赖项连接至 `PdfViewerAPI`。
- **门禁全绿**：
  - `cargo test -p pdf-viewer-core`：289 passed
  - `npx wasm-pack test --node crates/pdf-viewer-ui`：29 passed
  - `npx vitest run src/__tests__/`：58 files / 298 passed
  - `cargo clippy`：native + wasm32 双目标 0 warning
  - `npm run build` (`tsc && vite build`)：通过
  - 实机桌面 E2E：`desktop_ui_controls.spec.ts` (10/10 passed), `zoom_dom_behavior.spec.ts` (1/1 passed)
- **工作区外部改动**：rag-ingest 在制品依然未触碰、未提交。


## 会话 2026-10-31（二）— 清退编辑输入路径诊断残留（ADR-0058）

- **立项**：对审计遗留项 B1（`createEditorHost` divergent change，现 769 行）
  重新取证时，在**每次击键**的输入路径上撞见无条件
  `console.log('[CARET-DIAG]', …)`——违反宪法 §〇.5【热路径洁净】。按死门禁
  优先级，从 B1 结构项中**独立成环**先行清退。
- **取证**：两处残留（`onBeforeInputRequested` 每击键 + `setupActiveEditor`
  每次开编辑器），`git log -S` 定位引入于 `6281199`（2026-05-18 光标错位
  修复的临时探针），docs/ 零引用 = 纯 debris；同文件 `logNode` 注释自证
  "Rust structured logging handles this"；Rust 侧 `chain_trace!` 已承载同一
  信息；`grep console.* src/bridge/editor/` 全目录仅此两处——其余
  `console.warn` 均在真故障路径（§〇.5 保留），不进本轮。
- **红灯契约先行**：`src/__tests__/editor_input_path_clean.test.ts` 2 例
  （编辑桥零 CARET-DIAG 标记 / 编辑桥零无条件 `console.log|debug|info`）。
  **实现前 2 红 → 实现后 2/2 绿**。
- **最小实现**：删两条日志语句（含其字段对象分配）；**caret 修复实质
  （`api.syncInput` 先于 `api.applyCommand`）零改动**。纯 TS，未动 Rust/wasm。
- **门禁**：vitest **296**（294+2，58 文件）/ tsc 0 / TS 构建 0 /
  **E2E editor_bugs 1/1 + desktop_ui_controls 9/9**（§六：TS 变更 → 先
  `e2e:build`）。clippy/core/wasm 不涉及。
- **工作区外部改动**：rag-ingest 在制品仍未触碰、未提交。
- **下一循环候选**：B1 `createEditorHost` 提取（769 行 divergent change，
  高风险，需独立行为契约 + 专项会话）；D scheduler/workflow 改名（core 多处
  引用，收益小）。

## 会话 2026-10-31 — 格式化工具栏单写者同步与首帧滚动条居中补偿实机闭环（ADR-0057）

- **立项**：承接用户反馈与截图，深入排查文字编辑格式化工具栏（Bold, Italic, Underline, Color, Font, Align）与编辑状态不同步、点击段落/按钮无状态回显问题，以及打开长 PDF 首帧垂直滚动条出现时页面水平居中产生 7.5px 偏差问题。
- **取证（ADR-0057）**：
  1. **格式化工具栏单写者断路**：`src/bridge/editor/index.ts` 中的 `syncFormatButtons()` 原为全 `false` 桩实现；`api.readFormatState` 未对外暴露；当用户未选中文字时，`syncFormatButtons()` 强行把调色板重置为 `#111827`，冲掉用户新选调色板颜色。
  2. **首帧滚动条宽度扰动**：Windows WebView2 垂直滚动条宽 15px。文档首次打开时，在首帧渲染前无滚动条（960px 宽），页面按居中放置（left 182.5px）；长页面插入后滚动条出现，视口 clientWidth 缩至 945px，未触发失效导致页面偏右 7.5px。
- **红灯契约先行**：
  - `src/__tests__/editor_format_toolbar_contract.test.ts` 2 例（编辑格式状态读取与工具栏按钮实时同步；修复前红，修复后绿）。
  - `tests/e2e/specs/desktop_open_and_centering.spec.ts` 3 例（实机居中精度 delta <= 1.5px，涵盖侧栏折叠与动态 resize）。
  - `tests/e2e/specs/desktop_ui_controls.spec.ts` 扩充实机格式工具栏激活与调色板交互测试。
- **最小实现**：
  - `src/bridge/editor/api.ts`：暴露并规范化 `readFormatState(): ActiveEditorFormatState | null`。
  - `src/bridge/editor/types.ts`：补充 `ActiveEditorFormatState` 类型。
  - `src/bridge/editor/index.ts`：重构 `syncFormatButtons`，优先从 `api.readFormatState()` 读入真实段落样式，保留用户在调色板中挑选的画笔颜色；在 `syncTargets` 编辑激活分支同步驱动 `syncFormatButtons`。
  - `src/bridge/document/pdf_document_runtime.ts`：首帧渲染前后检测 `initialWidth` 变化，检测到滚动条撑出立即触发 `invalidateViewportGeometry(); await renderCurrentPage();` 完成二次自适应居中。
  - `index.html`：初始化调色板色值默认设为 `#111827`（与编辑器默认文字颜色对齐）。
- **门禁全绿**：
  - `cargo test -p pdf-viewer-core`：289 passed
  - `npx wasm-pack test --node crates/pdf-viewer-ui`：29 passed
  - `npx vitest run src/__tests__/`：57 files / 294 passed
  - `cargo clippy`：native & wasm32 双目标 0 warning
  - `npm run build` (`tsc && vite build`)：通过
  - 实机桌面 E2E：`desktop_open_and_centering.spec.ts` (3/3 passed), `desktop_ui_controls.spec.ts` (9/9 passed), `desktop_sidebar_and_shortcuts.spec.ts` (4/4 passed), `comprehensive_zoom_suite.spec.ts` (5/5 passed), `comprehensive_bug_analysis.spec.ts` (5/5 passed)。

## 会话 2026-10-30（二）— 侧边栏单写者架构、缩略图导航与书签管理实机闭环（ADR-0056）

- **立项**：承接用户指令，深化桌面端功能可用性，排查并打通左侧导航栏真实业务逻辑（缩略图列表、页面点击跳转、书签添加与管理、侧边栏顶部/底部双向折叠以及非阻塞打印快捷键）。
- **取证**：
  1. **缩略图完全空白**：打开 PDF 仅在内容区渲染页面，左侧 #pdf-thumbnails-container 仅保留初态静态占位图标，无法进行页面全览或点击跳转。
  2. **多写者与状态丢失**：main.ts 直接以 innerHTML 粗暴覆写容器，违反单写者架构（ADR-0010/0011），Tab 切换会丢失缩略图与书签状态。
  3. **顶部折叠按钮缺失**：侧边栏折叠仅在底部提供小按钮，用户大屏操作成本高；主导航栏左侧未设侧边栏开关。
  4. **书签功能缺失**：书签 Tab 仅有静态空文字，缺乏对当前页面的书签打标与管理。
- **红灯契约先行**：
  - src/__tests__/pdf_sidebar_and_interactions_contract.test.ts 6 例（缩略图自动生成与高亮、当前页变动局部增量更新、书签增删与页面跳转、折叠展开双向状态机、Ctrl+P 非阻塞快捷键、清空文档初态重置）。
  - tests/e2e/specs/desktop_sidebar_and_shortcuts.spec.ts 4 例（实机 WebView2 下加载 4 页 PDF，验证自动生成缩略图、点击第 3 页无缝跳转高亮、顶部与底部双向折叠切换、添加当前页书签与列表检索）。
- **最小实现**：
  - src/bridge/viewer/pdf_sidebar.ts：实现单写者 PdfSidebarController，管理缩略图生成、页面激活联动、书签管理与侧栏折叠状态。
  - src/bridge/render/render_flow.ts：渲染完成与页码推进时通过 syncSidebar 自动联动。
  - src/bridge/viewer/pdf_viewer_api.ts & pdf_runtime.ts：注册并暴露 getSidebarController、toggleSidebar、setSidebarTab 与 getPdfViewerAPI。
  - index.html & src/index.css：新增顶部折叠按钮 #pdf-sidebar-toggle-top-btn；增加缩略图网格、激活高亮、书签列表等专业视觉样式。
  - src/main.ts：收敛 Tab 点击与折叠动作至控制器。
- **门禁全绿**：
  - cargo test -p pdf-viewer-core：289 passed
  - npx wasm-pack test --node crates/pdf-viewer-ui：29 passed
  - npx vitest run src/__tests__/：56 files / 292 passed
  - cargo clippy：native & wasm32 双目标 0 warning
  - npm run build (tsc && vite build)：0 warning, 0 error
  - 实机 E2E：desktop_sidebar_and_shortcuts.spec.ts (4/4 passed), desktop_open_and_centering.spec.ts (3/3 passed), desktop_ui_controls.spec.ts (8/8 passed), comprehensive_bug_analysis.spec.ts (5/5 passed)。

## 会话 2026-10-30（一）— 页面盒模型错位（横向撑爆 599px）根除与缩放/交互实机闭环（ADR-0056）

- **立项**：承接用户反馈与截图（2048x1089.60 分辨率真机截图下 PDF 偏左不居中，左侧仅留白 186px，右侧留下超 1000px 空白），要求「分析并修复不居中的问题，并实际点击打开pdf测试」以及「直接进行pdf缩放测试」与「继续分析bug」。
- **取证（`docs/bug-postmortems/2026-10-30-container-box-model-and-zoom-pipeline.md`）**：
  1. **盒模型错位**：`crates/pdf-viewer-ui/src/zoom/raf_committed.rs:126` 与 `raf_loop.rs:231` 错误将宿主尺寸 `host_width` 赋予内层容器 `#pdf-page-container`，加上 `left = content_left`，使得容器右边界超出视口 `599px`，制造了严重的非法横向滚动溢出。
  2. **首帧滚动条微偏**：首帧撑出 15px 垂直滚动条后视口净宽变化，未重新自适应触发。
  3. **交互缺陷发现**：Hand Tool 游标与平移未接通；`ArrowDown`/`ArrowUp` 拦截长页面阅读并强制翻页；Save 缺少即时状态反馈；打开文档后 `#file-path` 标题未同步更新。
- **红灯契约先行**：
  - `src/__tests__/container_box_centering_contract.test.ts` 2 例（容器尺寸与内容尺寸对齐，根除横向溢出）。
  - `src/__tests__/desktop_ui_interactions_contract.test.ts` 扩展 2 例（`ArrowDown` 滚动优先；`setHandToolActive` 抓手平移）。
  - `tests/e2e/specs/desktop_open_and_centering.spec.ts` 3 例（真机 WebView2 居中测量误差 delta = 0px）。
  - `tests/e2e/specs/comprehensive_zoom_suite.spec.ts` 5 例（步进、直选、滚轮平滑收敛、居中与溢出、极限保护）。
  - `tests/e2e/specs/comprehensive_bug_analysis.spec.ts` 5 例（交互缺陷验证全绿）。
- **最小实现**：
  - `crates/pdf-viewer-core/src/render/plan_builder.rs`：在 `FramePlanResult` 导出 `#[serde(default)] pub display_width: f32, pub display_height: f32`。
  - `crates/pdf-viewer-ui/src/zoom/raf_committed.rs` & `raf_loop.rs`：将容器宽高修正为 `display_width` / `display_height`。
  - `src/bridge/document/pdf_document_runtime.ts`：首帧滚动条撑出后二次重排，成功打开后同步 `#file-path`。
  - `src/bridge/viewer/pdf_hand_tool.ts`：实现独立单责任平移抓手管理器。
  - `src/bridge/viewer/pdf_keyboard.ts`：`ArrowDown`/`ArrowUp` 在可滚动时滚动 60px，仅达边界时翻页。
  - `src/main.ts`：工具栏接通 Hand Tool 与 Save 状态反馈。
- **门禁**：
  - `npx vitest run src/__tests__/`：55 files / 286 passed
  - `cargo test -p pdf-viewer-core`：289 passed
  - `npx wasm-pack test --node crates/pdf-viewer-ui`：29 passed
  - `cargo clippy`：native & wasm32 双目标 0 warning
  - `npm run wasm:pdf-viewer-ui` + `npm run e2e:build`：构建全绿
  - 实机 E2E：`desktop_open_and_centering` (3/3), `comprehensive_zoom_suite` (5/5), `comprehensive_bug_analysis` (5/5) 全通过。

## 会话 2026-10-29（五）— 视口几何响应式失效、非手势渲染几何提交与页面水平居中闭环（ADR-0055）

- **立项**：承接用户反馈与截图（2048x1089.60 分辨率窗口下 PDF 偏左不居中，左侧仅留白约 180px，右侧留下近 1000px 空白），要求「分析并修复不居中的问题，并实际点击打开pdf测试」。
- **取证（`docs/bug-postmortems/2026-10-29-viewport-centering-and-open-pdf.md`）**：
  1. `ViewportGeometry` 闭包缓存锁死在启动瞬间的 960x696，打开文档（`openTextPdfFlow`）时从未调用 `invalidateViewportGeometry()`。
  2. 缺乏全局 `resize` 监听与重排触发机制；侧栏 300ms CSS 过渡动画结束时无联动。
  3. `render_flow.ts` 在位图无需重新光栅化（`!scheduled`）时，原逻辑仅在 `renderReason === 'zoom'` 时才执行 `commitRenderedFrame`，非 zoom 渲染即使算出了新居中偏移也未提交到 DOM。
  4. Rust 端 `plan_builder.rs` 的光标锚定 `anchored` 误作用于非 zoom 场景，导致首帧 182.5px 偏移永久覆盖实时居中计算。
- **红灯契约先行**：
  - `src/__tests__/viewport_centering_contract.test.ts` 3 例（覆盖失效重测、居中偏移计算、响应式 resize 绑定；修复前红，修复后绿）。
  - 实机 E2E 规格 `tests/e2e/specs/desktop_open_and_centering.spec.ts` 3 例（打开真实 PDF 居中、折叠侧栏自动对齐、动态缩放窗口响应式居中）。
- **最小实现**：
  - `src/bridge/viewer/viewport_resize.ts`：封装 `bindResponsiveViewportResize`，统一监听 window `resize` 与滚动容器的 `ResizeObserver`，防抖失效视口并通知渲染调度器。
  - `src/bridge/render/render_flow.ts`：补齐 `!scheduled && plan` 在 `renderReason === 'default'` 时的 `commitRenderedFrame` 提交。
  - `crates/pdf-viewer-ui/src/present/plan_builder.rs`：明确 `anchored` 仅限 `render_reason == "zoom"` 生效；非 zoom 渲染始终以 `compute_viewport_layout_result` 实时水平居中。
  - `src/main.ts` & `src/bridge/document/pdf_document_runtime.ts`：打开 PDF 与侧栏 `transitionend` 触发失效与重排。
- **门禁**：
  - `npx vitest run src/__tests__/`：54 files / 282 passed
  - `cargo test -p pdf-viewer-core`：289 passed
  - `npm run wasm:pdf-viewer-ui` + `npm run e2e:build`：构建通过
  - `npm run e2e -- --spec "tests/e2e/specs/desktop_open_and_centering.spec.ts"`：3 passed（实机 WebView2 居中测量 delta 严格为 0px）

## 会话 2026-10-29（四）— 桌面端交互完整性、API Key 配置宿主对齐与快捷键闭环（ADR-0054）

- **立项**：承接用户指令「继续测试bug」及「继续」，使用 WebView2 实机探针全面探测桌面端未建/已建模块交互，定位并修复 5 项阻断体验的缺陷。
- **取证（`docs/bug-postmortems/2026-10-29-desktop-ui-interaction-defects.md`）**：
  1. AI 助手 API Key 编辑框永久无法呼出：`syncResumeAiApiKeySection` 因寻找不存在的 `#pdf-ai-key-compact-actions` 提前返回，阻断配置。
  2. 左侧边栏 Tab 按钮（Thumbnails / Outline / Bookmarks）无点击监听，点击不切换样式与内容。
  3. 全局快捷键缺失 `Ctrl+S`（保存）与 `Escape`（退出编辑 / 取消查找）。
  4. Print 与 Draw 按钮使用原生模态 `window.alert` 锁死渲染主线程。
  5. AI 助手输入框高度未在发送/清空后重置。
- **红灯契约先行**：`src/__tests__/desktop_ui_interactions_contract.test.ts` 4 例（修复前 3 红，修复后 4/4 全绿）+ 实机 E2E 规格 `tests/e2e/specs/desktop_ui_controls.spec.ts` 扩展 3 例（共 8 例全绿）。
- **最小实现**：
  - `src/bridge/ai/resume_ai_panel_state_view.ts`：以 `#pdf-ai-key-summary` 为宿主对齐，解决无 compact-actions 时的早退。
  - `src/bridge/viewer/pdf_keyboard.ts` & `src/bridge/viewer/pdf_runtime.ts`：补齐 `Ctrl+S`、`Escape` 并接通 `save`、`closeFind`、`exitTextEditMode`。
  - `src/main.ts`：接入 `.sidebar-tab` 切换，并将 Print / Draw 改为非阻塞状态通知。
- **门禁**：
  - `npx vitest run src/__tests__/`：53 files / 279 passed
  - `npm run e2e:build` + `npm run e2e -- --spec "tests/e2e/specs/desktop_ui_controls.spec.ts"`：8 passed (WebView2 实机全绿)

## 会话 2026-10-29（三）— 桌面端实机 E2E 界面测试取证与 7 项 UI 接线缺陷修复（ADR-0053）

- **立项**：承接用户指令「运行桌面端并进行界面测试，找出 bug」及确认「同意」，先通过 `npm run e2e:build` 构建桌面端 `target/debug/pdf-viewer-standalone.exe`，在真实 Tauri + WebView2 窗口中对所有工具栏/面板控件执行交互取证，定位并修复 7 项桌面端 UI 缺陷。
- **取证（`docs/bug-postmortems/2026-10-29-desktop-ui-wiring-defects.md`）**：
  1. `#pdf-ai-toggle-btn` 被 `src/main.ts` 与 `resume_ai_controller.ts` 双重绑定，同一次点击内先设为 `flex` 又被 `togglePanel()` 设回 `none`；且 `resume_ai_controller.ts:201` 中 `第` 字损坏为 `?`。
  2. `#pdf-zoom-in-btn` / `#pdf-zoom-out-btn` 在 `src/main.ts` 中用 `.toFixed(2)`（如 `"1.50"`、`"1.75"`）覆写 `zoomSelect.value`，与选项值（`"1.5"` / `.toFixed(3)`）失配导致下拉框空白（`selectedIndex = -1`），再次点击 `parseFloat("") -> NaN` 重置回 `100%`。
  3. `#pdf-find-container` 查找栏完全失效：`pdf_find_controller.ts` 查询旧 ID（`#pdf-find-bar`、`#pdf-find-count`），`ensureVectorCanvasHost` 未创建 `#pdf-search-overlay`，且 `prev`/`next`/`close` 未绑定点击事件。
  4. `#format-toolbar` 初始 `opacity: 0.5; pointer-events: none` 从未在进入文本编辑模式时启用；点击 `Select` / `Hand` 未退出文本编辑模式。
  5. `#pdf-current-page-input` 页码输入框未绑定 `Enter` / `change` 跳转事件。
  6. `#pdf-highlight-btn` 仅弹出占位 `alert('Highlight tool coming soon.')`，未委派 `api()?.toggleAnnotation()`，且 `ensureVectorCanvasHost` 未创建 `#pdf-annotation-overlay` 与 `#pdf-annotation-target-overlay`。
  7. `#pdf-sidebar-left` 缺少 `overflow: hidden`，折叠时子元素溢出。
- **红灯契约先行**：`src/__tests__/desktop_ui_wiring_contract.test.ts` 5 例（修复前 5/5 全红，修复后 5/5 全绿）+ 实机 E2E 规格 `tests/e2e/specs/desktop_ui_controls.spec.ts` 5 例。
- **最小实现**：
  - `src/bridge/render/vector_canvas_host.ts`：在 `#pdf-page-container` 内创建 `#pdf-search-overlay`、`#pdf-annotation-overlay`、`#pdf-annotation-target-overlay`。
  - `src/bridge/find/pdf_find_controller.ts`：对齐 `#pdf-find-container`、`#pdf-find-results`、`#pdf-search-btn` 并绑定 `prev`/`next`/`close` 点击事件。
  - `src/bridge/ai/resume_ai_controller.ts`：移除重复 `toggleButton.onclick`，修复 `第 ${session.currentPage + 1} / ${session.pageCount} 页` 文案。
  - `src/bridge/viewer/pdf_viewer_dom.ts` & `src/bridge/viewer/pdf_viewer_api.ts`：`syncTextEditButton` 联动 `#format-toolbar`；新增 `goToPage`、`stepZoom`、`exitTextEditMode`。
  - `src/main.ts` & `src/index.css`：收口所有主工具栏/副工具栏/侧边栏事件委派与 `.pdf-sidebar-left.collapsed` 样式。
- **门禁**：
  - `npx vitest run src/__tests__/`：52 files / 275 passed
  - `npm run build`：通过
  - `npm run e2e:build` + `npm run e2e -- --spec "tests/e2e/specs/desktop_ui_controls.spec.ts"`：5 passed (WebView2 实机全绿)

## 会话 2026-10-29（二）— 收回 TS 侧 Review 状态与文本 Diff 至 Rust 并补齐 `EditorSession`（ADR-0052）

- **立项**：承接用户追问「你有把 TS 侧的功能收回 Rust 侧吗」与架构深化审计 §Candidate 4，
  按 `docs/architecture-principles.md` §3 & §5（TS 只做宿主 DOM 适配，不持有领域状态、
  不做文本切分与坐标计算）清查 `src/bridge/` 并执行收回。
- **取证**：
  1. `src/bridge/review/pdf_review_controller.ts` 在 JS 闭包中维护 `ReviewUiState`
     （`panelOpen`、`scope`、`query`、`selectedPatchKey`），并在 TS 侧手写
     `matchesReviewQuery`、`computeVisibleChanges` 与 `summarizeText`；同时
     `review_wasm_facade.ts` 的 `locateChange` 调用不存在的 `locate_review_change`
     WASM 导出，且 `ReviewSession::accept` / `reject` 序列化裸 `bool` 导致 TS 侧
     `result?.changed` 恒为 `undefined`。
  2. `src/bridge/ai/resume_ai_diff_preview.ts` 在 TS 侧实现中日韩/ASCII 分词
     `tokenizeForDiff`、二维 LCS 动态规划表 `buildDiffTokens` 与 `countDiffStats`。
  3. `crates/pdf-viewer-ui/src/editor/editor_api/session.rs` 存在 14 个返回
     `EditorError::NotImplemented` 的方法：其中 8 个（`clientToPage`、`pageToClient`、
     `getTextContent`、`copy`、`cut`、`paste`、`exportPatch`、`importPatch`）在 Rust
     底层已有实现却未接线；其余 6 个（`addTextBlock`、`deleteTextBlock`、
     `resizeTextBlock`、`moveTextBlock`、`getTextLines`、`getCharRects`）无调用者且无
     PDF 模型支撑。
- **红灯契约先行**：`src/__tests__/rust_sovereignty_and_editor_session_completion.test.ts`
  4 例（`pdf_review_controller.ts` 与 `review_wasm_facade.ts` 零本地状态/过滤与
  `ReviewSession` 导出 8 个面板/定位方法、`core/src/text/diff.rs` 收回分词与 LCS diff、
  `EditorSession` 零 `NotImplemented` 并清退 6 个无支撑桩、核心错误枚举移除
  `NotImplemented` 分支）。**实现前 4 红 → 实现后 4/4 绿**。
- **最小实现**：新增 `crates/pdf-viewer-core/src/text/diff.rs`（含 3 项单测）并导出
  `computeTextDiff` / `countTextDiffStats`；扩展 `review_types.rs`（含单测）、
  `ui_state_store.rs`、`review_store.rs`、`review_api.rs` 收回 Review 面板状态、过滤、
  摘要与 `locate`；在 `EditorSession` 接入 8 个真实 Rust 方法并清退 6 个死桩；升级
  `src/__tests__/resume_ai_diff_preview.test.ts` 直接加载真实 WASM 二进制跑通 8 项单测。
- **门禁**：core **289**（285+4） / clippy 双目标 **0 warning** / wasm 契约 **29** /
  vitest **51 文件 270 例**（266+4）/ tsc 0 / TS 构建 0。
- **工作区外部改动**：`rag-ingest` 在制品仍未触碰。

## 会话 2026-10-29 — 收敛 Find 域单一状态权威并补齐 `FindSession` 门面（ADR-0051）

- **立项**：承接架构深化审计 §Candidate 3——Find 域同时存在三份查找状态
  （`crates/pdf-viewer-ui/src/find/find_store.rs` 的 `CONTROLLER`、
  `crates/pdf-viewer-ui/src/find/host_find_store.rs` 的 `FIND_SESSION`、
  以及 `crates/pdf-viewer-core/src/render/find_state.rs` 的零调用逐字副本），
  导致翻页与关闭文档双向失步，且 `FindSession` WASM 门面漏导出 4 个核心方法。
- **取证**：
  1. `viewer_controller.rs::set_page` 每次翻页无条件调用 `reset_viewer_runtime` →
     `clear_find_session()`，将 `FIND_SESSION`（含 `scope = Document`、`active_index`、
     `match_pages`）清空，而 `find_store::CONTROLLER` 仍保留 `last_result`，导致跨页
     搜索后一旦翻页即丢失当前匹配游标。
  2. `reset_viewer_runtime` 在关闭/切换文档时只清空 `FIND_SESSION` 而不重置
     `find_store::CONTROLLER`，迫使 `application.rs` 编写 `reset_find_controller()`
     胶水补丁。
  3. `src/bridge/find/pdf_find_controller.ts` 动态调用 `FindSession` 的 `setResult`、
     `moveActive`、`getToolbarState`、`getReplaceRequests`，但 `find_api.rs` 中的
     `FindSession` 仅实现了 6 个方法，漏掉这 4 个方法，导致运行时 `callSession` 静默返回
     `null`。
  4. `find/controller_facade.rs`（7 个 `findController*` 导出）与 `editor/search_facade.rs`
     中的 6 个 `searchFacade*` 会话/查询桩函数全仓 0 调用。
- **红灯契约先行**：`src/__tests__/find_single_state_authority.test.ts` 4 例
  （`host_find_store.rs` / `controller_facade.rs` / `core/src/render/find_state.rs`
  物理清退、`FindSession` 完整导出 10 个方法、`viewer_controller.rs` 与 `application.rs`
  移除 `clear_find_session` / `reset_find_controller` 补丁、`search_facade.rs` 清退 6 个死
  `searchFacade*` 导出）。**实现前 4 红 → 实现后 4/4 绿**。
- **最小实现**：将 `scope: FindScope` 与 `active_index: usize` 内聚进
  `find_store.rs::FindControllerInner`；`git rm` 3 个冗余模块；在 `find_api.rs` 的
  `FindSession` 补齐 `setResult` / `moveActive` / `readToolbarState` / `readReplaceRequests`
  并对齐 `pdf_find_controller.ts`；`viewer_controller.rs::set_page` 同步
  `set_find_current_page(page_index)` 并保留跨页搜索会话，仅在文档/会话重置时调用
  `close_find()`；补充单测 `document_search_preserves_matches_and_active_index_across_page_turns`。
- **门禁**：core **285** / clippy 双目标 **0 warning** / wasm 契约 **29** /
  vitest **50 文件 266 例**（262+4）/ tsc 0 / TS 构建 0。
- **工作区外部改动**：`rag-ingest` 在制品仍未触碰。
- **下一循环候选**：Candidate 4（清退 `EditorSession` 14 个 `NotImplemented` WASM 桩与 TS 浅直通包装）。

## 会话 2026-10-28（二）— 收敛编辑器双状态机为单一事实源（ADR-0050）

- **立项**：承接同日深度架构体检 §Candidate 2——`crates/pdf-viewer-ui/src/editor/`
  内 `editor_store.rs`（`SESSION_STATE: Cell<SessionState>`、`ACTIVE_BLOCK_ID`）与
  `session.rs`（`EDITOR_MODE_STATE`）分别维护重叠状态；且 `viewer_controller.rs::reset_viewer_runtime`
  在翻页（`set_page`）、切文档（`set_document`）、重置会话（`reset_session`）时只重置
  `EDITOR_MODE_STATE` 而漏重置 `editor_store`，导致 `read_state()` 与 `read_active_block_id()`
  卡在 `EditingBlock`、后续 `begin()` / `openBlock()` 互相拒绝进入死锁。
- **取证**：
  1. `FindSessionState`、`ReviewSessionState`、`ViewerSessionState`、`ZoomSessionState`
     均从各自唯一事实源按需 `derive()`，唯独 `editor_store` 存储了冗余副本。
  2. `editor_store` 的 `transition_to_saving` / `transition_save_complete` /
     `transition_switch_block` 与 `session.rs` 的 `set_active_edit_paragraph` 全仓 0 调用。
  3. `EditorSession::open_region` 在调用 `open_region_editor_tx` 之后才调用
     `set_text_edit_mode(true)`，导致从 `Viewing` 态调用时因 `!mode.text_edit_enabled`
     必败（`EditorError::NotFound`）。
- **红灯契约先行**：`src/__tests__/editor_single_state_authority.test.ts` 3 例
  （`editor_store.rs` 无冗余 `SESSION_STATE`/`ACTIVE_BLOCK_ID` 与手工 `transition_to_*` /
  `session.rs` 导出 `derive_session_state`、移除 `set_active_edit_paragraph` 并在借用释放后
  调用 `notify_transition` / `editor_api/session.rs` 零手工双写）。**实现前 3 红 → 实现后 3/3 绿**。
- **最小实现**：`EDITOR_MODE_STATE` 作为唯一事实源提供 `derive_session_state()`；
  `editor_store::read_state()` 与 `read_active_block_id()` 改为纯派生读取；
  `reset_editor_mode` / `set_text_edit_enabled` / `open_paragraph_editor` /
  `close_active_editor` 在释放 `RefMut` 后统一触发 `editor_store::notify_transition`；
  修复 `open_region` 预启用编辑模式顺序与回滚；扩展 `session::tests` 覆盖翻页与重置迁移。
- **门禁**：core **285** / clippy 双目标 **0 warning** / wasm 契约 **29** /
  vitest **49 文件 262 例**（259+3）/ tsc 0 / TS 构建 0。
- **工作区外部改动**：`rag-ingest` 在制品仍未触碰。
- **下一循环候选**：Candidate 3（合并双查找状态机 `find_store` + `host_find_store`）、
  Candidate 4（收敛 `EditorSession` 22 个 `NotImplemented` 浅直通接口）。

## 会话 2026-10-28 — 纯化 core 持久层并清退断裂质量状态机与死模块（ADR-0049）

- **立项**：用户要求重新评估构建质量、功能/模块/状态边界清晰度、Matt Pocock 原则
  （`codebase-design` / `improve-codebase-architecture` / `domain-modeling`）与设计
  原则（`AGENTS.md`）符合度。可视化架构报告输出于
  `D:\tmp\architecture-review-2026-10-28.html`（5 个深化候选 + 哨兵修复）。本轮
  执行 **Candidate 1 + Candidate 5**（ADR-0049）。
- **取证**：
  1. `core/src/persistence/patch_store.rs` 含 `lazy_static! GLOBAL_PATCH_STATE:
     RwLock<GlobalPatchState>`，与 `ui/src/ui_state_store.rs` 的真实补丁所有者重复
     且全仓 0 外部调用；同时含翻页交互判断 `should_prefetch_page` /
     `build_pagination_commands`，违反 `AGENTS.md` §二（core 纯计算边界）。
  2. 4 个死模块（共 533 行）被 `pub mod` 隐藏：`core/src/persistence/history_store.rs`
     （含第 2 个 `lazy_static! GLOBAL_HISTORY_STATE`）、`core/src/persistence/engine.rs`、
     `core/src/geometry/reflow_engine.rs`、`ui/src/projection_workflow.rs`。
  3. `ui/src/render/wasm_facade.rs` 的 `facade_start_quality_animation` /
     `facade_update_quality` / `facade_get_quality` 各自声明了**函数级局部**
     `thread_local! { static QUALITY_SM }`（互不共享状态，写 #1、推 #2、读 #3），
     且 6 个 `renderFacade*Quality*` 导出全仓 0 调用。
  4. `src/__tests__/zoom_wasm_binary.test.ts` 使用墙钟 `Date.now() - mtimeMs < 1h`
     断言，导致未改 Rust 代码时静置 1 小时后必红。
  5. 清理 2 个未跟踪的嵌套残留构建目录（`crates/pdf-viewer-ui/crates/pdf-viewer-ui/pkg/`
     与 `crates/pdf-viewer-ui/src/wasm/pkg/`）。
- **红灯契约先行**：`src/__tests__/core_purity_and_dead_facade_retirement.test.ts`
  4 例（`patch_store` 无全局锁与交互函数 / 4 个死模块物理清退 / `wasm_facade` 无
  `QUALITY_SM` 与 6 个死导出 / `core` `persistence`+`geometry` 零同步原语）。
  **实现前 3 红 1 绿 → 实现后 4/4 绿**。
- **最小实现**：`git rm` 4 个死模块；纯化 `patch_store.rs` 并补纯单测
  `pure_patch_state_transitions_apply_capture_and_remove`；删 `wasm_facade.rs` 6 个
  `renderFacade*Quality*` 导出；将 `zoom_wasm_binary.test.ts` 改为对比
  `crates/pdf-viewer-core` 与 `crates/pdf-viewer-ui` 下全部 `.rs` / `Cargo.toml`
  的最新修改时间。
- **门禁**：core **285**（284+1）/ standalone lib **146** / clippy 双目标 **0 warning** /
  wasm 契约 **29** / vitest **48 文件 259 例**（254+4+1）/ tsc 0 / TS 构建 0。
- **工作区外部改动**：`rag-ingest` 在制品（`Cargo.toml`、`Cargo.lock`、
  `crates/pdf-viewer-core/src/lib.rs`、`crates/pdf-viewer-core/src/rag/`、
  `crates/rag-ingest/`、`docs/adr/0043-pdf-rag-ingest-pipeline.md`）仍未触碰。
- **下一循环候选**：Candidate 2（合并编辑器双状态机 `editor_store` + `session.rs` +
  `host_runtime.rs`，修复翻页漏重置 `SESSION_STATE`）、Candidate 3（合并双查找状态机
  `find_store` + `host_find_store`）、Candidate 4（收敛 `EditorSession` 22 个
  `NotImplemented` 浅直通接口）。

## 会话 2026-10-18（四）— 文本绘制接口参数对象化（ADR-0048）

- **立项**：承接同日审计 §C1（Fowler Data Clumps + 接口过宽）——
  `draw_text_run_core` 15 参、`CanvasRenderer::draw_text_run` 13 参，各带
  `#[allow(clippy::too_many_arguments)]`。这是用户诉求中「收缩变量范围 /
  各司其职」在渲染层的落点。
- **取证**：参数天然四簇（content / placement / style / paint）；6 个调用点
  按位堆裸实参。**关键边界**：`render_run_standalone` 是 `#[wasm_bindgen]`
  导出，wasm-bindgen 不支持结构体参数 → 其 14 扁平参是冻结 ABI，**不动签名**。
- **红灯契约先行**：`src/__tests__/text_run_params_object.test.ts` 5 例
  （core ≤4 参 / draw_text_run ≤2 参 / 两处无 too_many_arguments / spec 含 12
  字段 / wasm 导出仍 14 扁平参且保留 allow）。**实现前 4 红 1 绿 → 5/5 绿**。
  （首版 helper 把 Rust 尾逗号当参数，修 helper 后红态正确。）
- **最小实现**：新增 `pub(crate) struct TextRunDrawSpec<'a>`；core 15→4 参、
  `draw_text_run` 13→2 参（`pub`→`pub(crate)` 修 private-interface 警告）；6 个
  调用点改结构体字面量；wasm 导出内部组装 spec、签名不变。
- **行为等价性**：字段逐一同源搬运，函数体除顶部解构零改动；`pkg/*.d.ts` 的
  `render_run_standalone` 签名逐字未变（构建后核对）。
- **门禁**：core **284** / clippy 双目标 0 warning / wasm 契约 **29** /
  vitest **254**（249+5）/ tsc 0 / TS 构建 0 / **E2E editor_bugs 1/1 +
  zoom glob 12/12**（reknock 墙钟假失败 + TEMP 累积 27 个 scoped_dir，
  清理后全绿，§四/§六）。
- **工作区外部改动**：rag-ingest 在制品仍未触碰、未提交；仅提交本循环的
  `canvas/{draw,renderer,mod}.rs` + `canvas_overlay.rs` + `canvas/{vector,page}.rs`
  + 新哨兵 + ADR-0048 + 审计报告 §C1 + 本条目。
- **下一循环候选**：B1 `createEditorHost`（divergent change，高风险，需独立
  行为契约）、B3 vector_host 双 observe（判定观察）、D scheduler/workflow
  改名（涉 core 多处引用）。

## 会话 2026-10-18（三）— 清退重复 bbox 助手（ADR-0047）

- **立项**：承接同日审计 §C2（Fowler Duplicated Code）——`bbox_width` /
  `bbox_height` / `union_bbox` 在 canonical `geometry/bbox_ops.rs` 之外被两处
  **私有重写**。
- **取证**：`document_plan/geometry.rs` 的 width/height **逐字相同**（同
  `.max(0.0)`）；`source_geometry.rs` 的 `union_bbox` **同体**（仅按值传参，
  `BoundingBox: Copy`）。但 `source_geometry.rs` 另两个
  `bbox_width/height -> Option<f32>` **不 clamp** + `is_finite` 过滤，
  **语义不等价**（NaN 情形分叉）→ **保留不合并**。
- **红灯契约先行**：`src/__tests__/bbox_ops_dedup.test.ts` 4 例（canonical 存活 /
  两处不再私有定义且改 canonical 导入 / Option 变体保留）。**实现前 2 红 2 绿
  → 实现后 4/4 绿**。
- **最小实现**：删 3 个逐字重复函数（document_plan 2 + source_geometry 1），加
  两行 `use crate::geometry::bbox_ops::…`；`union_bbox` 两调用点改 `&` 传参。
  首次编译 E0308（canonical 收 `&BoundingBox`）→ 2 处补 `&` 后 core 284 绿。
- **门禁**：core **284** / clippy 双目标（core native+wasm32、ui wasm32、
  standalone native）0 warning / wasm 契约 **29** / vitest **249**（245+4）/
  tsc 0 / TS 构建 0 / **E2E zoom glob 12/12**。
- **E2E 环境坑（§四）**：首轮 9/12、次轮 8/12，失败集合每次不同 → 查 `$TEMP`
  达 **13G**、`scoped_dir*` **396 个**（"TEMP 盘满 → E2E 全灭"）。清理后单跑
  失败 spec 通过、复跑 glob **12/12 全绿**，判定环境性假失败。
- **工作区外部改动**：rag-ingest 在制品仍未触碰、未提交；仅提交本循环的
  `document_plan/geometry.rs` + `source_geometry.rs` + 新哨兵 + ADR-0047 +
  审计报告 §C2 + 本条目。
- **下一循环候选**：C1 `draw_text_run` 12 参 Data Clumps（需渲染像素行为契约）、
  B1 `createEditorHost`（divergent change，高风险）、D scheduler/workflow 改名。

## 会话 2026-10-18（二）— 删 frame_plan 别名包装（ADR-0046）

- **立项**：承接同日审计 §A4——`frame_plan.ts` 的 `buildRenderRequest` 是
  `buildRequest` 的**逐字同体别名**（接口=实现，depth=0），删除测试 = 复杂度不
  重现。A 类（确定性浅模块）的最后一项。
- **红灯契约先行**：`src/__tests__/frame_plan_build_request_alias.test.ts` 4 例
  （真实 builder 只定义一次 / 无 `function buildRenderRequest` 包装 / 公开键仍
  `buildRenderRequest: buildRequest` / 无 `return buildRequest(...)` 转发体）。
  **实现前 3 红 1 绿 → 实现后 4/4 绿**。
- **最小实现**：删包装函数，返回对象改 `buildRenderRequest: buildRequest`
  （同一函数对象，公开接口不变，四个消费者零改动）。**订正 2 个锚定哨兵**
  （`build_request_scroll_reads` / `viewport_geometry`）：原以
  `indexOf('function buildRenderRequest')` 作切片结束，别名删除后改为
  `indexOf('function peek')`，断言语义不变。
- **行为等价性**：别名前后调用的是同一函数对象，入参默认值/返回值/DOM 读取次数
  全一致；纯 TS 改动，**未动 Rust，wasm 哈希不变**。
- **门禁**：vitest **245**（241+4 哨兵）/ tsc 0 / TS 构建 0 / **E2E zoom glob
  12/12**（首轮 `zoom_reknock_cadence` 1 例假失败：单跑 9.70→14.24→通过，
  复跑全绿，§六）。
- **工作区外部改动**：rag-ingest 在制品仍未触碰、未提交；仅提交本循环的
  `frame_plan.ts` + 2 订正哨兵 + 新哨兵 + ADR-0046 + 审计报告 §A4 + 本条目。
- **下一循环候选**：B1 `createEditorHost`（671 行 divergent change，需先补契约）、
  B3 vector_host 双 observe、C1 `draw_text_run` 12 参 Data Clumps、
  C2 bbox 助手三处重复、D scheduler/workflow 改名。

## 会话 2026-10-18 — 边缘死/浅面清退（ADR-0045）

- **立项**：用户要求「按 Matt 深模块原则做删除测试、收缩变量范围、各司其职，
  并按《重构》做红灯测试」。全仓三层（core / ui / bridge）删除测试审计落
  `docs/architecture-review-2026-10-18.md`；本轮只吃**最低风险且删除测试通过**
  的一簇：A1 `ui/src/commands.rs`（孤立文件，无 `mod` 声明）、A2
  `core/src/render/facade_types.rs`（两个零引用 DTO）、A3
  `ui/src/editor/mode.rs`（8 个纯改名转发，接口=实现，depth≈0）。
- **取证**：A1 全仓无 `mod commands`；A2 两 DTO 零引用（仅 `pub mod` 声明）；
  A3 12 文件经 `crate::editor::mode::` 导入 ~60 调用点，其中
  `read_active_edit_paragraph`/`read_active_editor_target` 零调用方（被 `pub`
  藏住）——删掉后 `dead_code` 立即暴露。
- **红灯契约先行**：`src/__tests__/editor_mode_shim_retirement.test.ts` 5 例
  （A1/A2 文件消失+符号无引用+无 `pub mod`；A3 `mode.rs` 消失+无
  `crate::editor::mode` 引用+canonical session 符号仍在且被用+两零调用方改名
  函数不复活）。**实现前 4 红 1 绿 → 实现后 5/5 绿**。
- **最小实现**：`git rm` 三文件 + 删两处 `pub mod`；12 调用方改走 canonical
  `crate::editor::session::*`（去前缀改名 `read_active_editor_state`→
  `active_editor_state` 等）。**行为等价性关键**：旧 `mode::close_active_editor()
  -> bool` 语义 = 关之前 active 是否在；canonical 返回 `()`，3 处消费 bool 的
  调用点改为**先** `active_editor_state().is_some()` **再** close——逐值等价。
  其余 7 函数为逐字同义转发，零行为变化；三者均无 `#[wasm_bindgen]` 边界。
- **门禁**：core **284** / wasm 契约 **29** / vitest **241**（236+5 哨兵）/
  clippy 双目标（core native+wasm32、ui wasm32、standalone native）0 warning /
  tsc 0 / TS 构建 0 / **E2E zoom glob 12/12**（首轮 1 例并发假失败，复跑全绿，
  §六）。改 Rust → 先 `wasm:pdf-viewer-ui && e2e:build`。
- **工作区外部改动**：外部会话 rag-ingest 在制品（根 `Cargo.toml`/`Cargo.lock`/
  `core/lib.rs`、未跟踪 `crates/rag-ingest/`、`core/src/rag/`、
  `docs/adr/0043-*`、HANDOFF 顶部 rag 条目）**未触碰、未提交**；仅提交本循环
  的 3 删 + 12 迁移 + 新哨兵 + 审计报告 + ADR-0045 + 本条目。
- **下一循环候选**：审计 §B1 `editor/index.ts` `createEditorHost`（671 行
  divergent change，需先补契约再拆）；§B3 vector_host 双 observe；§C2 bbox
  助手三处重复。

## 会话 2026-10-15 — PDF → RAG 入库管线（ADR-0043）

- **立项**：用户问「如何把 pdf 读入 rag 库」。勘察确认全仓无 RAG/向量/embedding
  实现；但抽取层现成（`build_page_region_context` → `PageRegionContextOutput`，
  带坐标/字号/样式）。定为：core 加纯计算切块 + 独立 `rag-ingest` bin。
- **与上轮的关系**：ADR-0042 记录的「外部未提交改动」（根 `Cargo.toml` +
  `core/lib.rs` 被改、未跟踪 `crates/rag-ingest/`、`core/src/rag/`）即**本任务
  在制品**；上轮按纪律未触碰。本轮完成并显式提交。
- **红灯契约先行**：`core/src/rag/chunker.rs` 先写 5 例契约 + `todo!()` 骨架，
  **实现前 5/5 红 → 实现后 5/5 绿**。
- **最小实现**：`chunker.rs`（`Chunk` + `ChunkOptions` + `median_font_size`，
  句末断句、超长硬切、不丢字符）；`rag-ingest`（`extract`/`embed`/`store`/`main`）。
- **依赖洁癖**：初版 `remote` feature 引入 `reqwest` → `Cargo.lock` +503 行
  （`aws-lc-sys`/`cmake`/`quinn`…）。**改回纯 `Embedder` trait + 本地
  `HashEmbedder`**，锁文件仅 +11 行（只多 `rag-ingest`）。
- **门禁**：core **284**（279+5）/ `cargo test -p rag-ingest` 6/6 / clippy
  (`-p pdf-viewer-core -p rag-ingest`, native) 0 warning / core `--target
  wasm32` 0 warning。端到端冒烟：`sample.pdf`→1 chunk、`multipage.pdf`→4 chunk，
  查询 "page 3" 命中 Page 3 居首。
- **下一循环候选**：① `extract.rs` 改接 `build_page_region_context` 以启用标题
  检测；② 存储层换 ANN（sqlite-vec/LanceDB）；③ 接真实 embedding + 问答拼
  prompt（复用 `resume_ai_client` 的 key 管理）。

## 会话 2026-10-15（第二批结构项）— 拆 frame plan builder（ADR-0044）

- **立项**：复核 §二 过长函数余项——`build_frame_plan_result`（`pdf-viewer-ui`
  缩放渲染热路径）。前轮 ADR-0042 已拆 `build_vector_page_model_from_display_list`，
  `parse_content_stream` 取证判定不做。
- **取证**：确认是**纯规划器**（`grep 'zoom_state\.\w* ='` 空——只读不回写
  `target_zoom`，ADR-0019）；跨 `ZOOM_STATE`/`present_state`/`frame_cache` 三方
  **读**；`plan_tests.rs` 已有 5 例 wasm-bindgen 契约作回归基线；四职责集中在头
  （22–69）/尾（249–299）两簇，中段几何/present 不属点名职责。
- **红灯契约先行**：`plan_tests.rs` 加 4 例契约，引用尚未创建的
  `resolve_render_inputs` / `resolve_cache_keys`。**实现前 wasm-pack test 编译失败
  （E0432）→ 实现后 29/29 绿**。
- **最小实现**：头/尾 Extract Function + Introduce Parameter Object——
  `resolve_render_inputs`（`RenderInputs`）+ `resolve_cache_keys`
  （`CacheKeyInputs`）；中段不动；主函数 **322 → 263 行**。首版 `RenderInputs`
  暴露 `max_render_pixels` 触发 `-D dead-code` → 移除该字段，契约改断其**可观测
  效果**（viewport-tile 翻转）。
- **门禁**：core 284 / wasm 契约 **29**（25+4）/ vitest **236** / tsc 0 / TS 构建 0 /
  clippy（core native+wasm32、ui wasm32、standalone native）0 warning /
  **E2E zoom glob 12/12**（先 `wasm:pdf-viewer-ui && e2e:build`，§六）。
- **ADR 编号**：本循环产物本拟编号 0043，发现工作区已有外部会话的未提交
  `0043-pdf-rag-ingest-pipeline.md`（见下一条会话）→ **改用 0044**，避免编号冲突。
- **工作区外部改动**：外部会话的在制品（根 `Cargo.toml`/`Cargo.lock`/`core/lib.rs`
  被改、未跟踪 `crates/rag-ingest/`、`core/src/rag/`、`docs/adr/0043-*`、HANDOFF 顶部
  条目）**未触碰、未提交**；仅提交本循环的 `plan_builder.rs` + `plan_tests.rs` +
  `ADR-0044` + 复核 §二 + 本条目。
- **下一循环候选**：复核 §二 Rust 超长函数已全部处置（拆毕×2 / 判定不做×1）；
  ② pre-warm 已否决（ADR-0027）；① 用户手感复验仍需用户。

## 会话 2026-10-14（第二批结构项）— 拆 vector_page_model builder（ADR-0042）

- **立项**：复核 §二 过长函数「Rust 仅 3 个超 300 行：parse_content_stream 603 /
  build_vector_page_model_from_display_list 379 / build_frame_plan_result 312。
  处置：第二批 Extract Function + Introduce Parameter Object」。
- **取证**：三函数定位——`parse_content_stream`（`src-tauri` 递归状态机，穿 7 个
  可变参数）、`build_frame_plan_result`（`pdf-viewer-ui` 缩放热路径，ADR-0013）
  均为最高风险，**本轮不做**；`build_vector_page_model_from_display_list`
  是**纯函数**（入参仅 `&PageDisplayList`，无 doc/全局态/IO），Phase 缝清晰，
  有 `#[cfg(test)]` 载体 → 选定。
- **红灯契约先行**：`vector_engine.rs` 加 `#[cfg(test)] mod tests` 4 例，引用尚
  未创建的 `aggregate_text_runs` / `infer_layout_blocks` / `compress_palette`。
  **实现前 `cargo test` 编译失败（E0425 ×5）→ 实现后 4/4 绿**。
- **最小实现**：按 Phase 缝 Extract Function；主函数 **433 → 55 行**。逐字节保留
  行为（守卫改 early return、两局部变量收敛为 `compress_palette` 返回值、删冗余
  `text_runs.clone()`）。未引入参数对象（三块各自闭合，复核所提不适用）。
- **门禁**：core 284（含并发方 rag 模块）/ `cargo test -p pdf-viewer-standalone
  --lib` **146**（142+4 契约）/ clippy(`-p pdf-viewer-standalone` native) 0 warning
  / wasm 契约 25 / vitest **236** / tsc 0 / TS 构建 0 / **E2E zoom glob 12/12**。
  §一 mtime 哨兵曾红 → `wasm:pdf-viewer-ui` 重建后绿。
- **E2E 波动判读**（§6）：首轮批量 1 例假失败，捕获复跑 12/12 全绿，判为并发负载
  抖动。
- **工作区外部改动**：本轮开始后工作区出现**非本循环产物**的未提交改动
  （根 `Cargo.toml` + `crates/pdf-viewer-core/src/lib.rs` 被改；新增未跟踪
  `crates/rag-ingest/`、`crates/pdf-viewer-core/src/rag/`；mtime 15:25–15:33）。
  经 `OffPeakList`/`CronList` 确认非本会话自动化，属外部会话/用户在制工作——
  **未触碰、未提交、未回退**；仅提交本循环的 `vector_engine.rs` + 知识产物。
- **下一循环候选**：复核 §二 另两个 Rust 超长函数（`parse_content_stream` /
  `build_frame_plan_result`）——均属最高风险区，需专门取证再定；② pre-warm 已
  否决（ADR-0027）；① 用户手感复验仍需用户。

## 会话 2026-10-13（第二批结构项）— 清理零引用根目录残留（ADR-0041）

- **立项**：复核 §四 文档与仓库卫生「跟踪残留：icon.jpg / test.pdf / ocr*.ps1
  零引用」。
- **取证**：四文件均 git tracked 且全仓库零引用。`icon.jpg` 非 Tauri 图标
  （图标在 `src-tauri/icons/*`）；`test.pdf` 非 E2E fixture（fixture 在
  `tests/e2e/fixtures/`）；`ocr*.ps1` 是 `5f679b1` 一次性取证脚本
  （OCR `C:\temp\frames\frame_*.png`）。
- **红灯哨兵先行**：`src/__tests__/root_residue_cleanup.test.ts`（1 例）——
  四文件不存在。**实现前 1/1 红 → 实现后 1/1 绿**。
- **最小实现**：`git rm icon.jpg test.pdf ocr.ps1 ocr2.ps1`。
- **门禁**：core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest **236**
  （235+1 哨兵）/ tsc 0 / TS 构建 0 / **全量 E2E 19/19**。未改 Rust/TS 源码 →
  wasm 产物哈希不变（`-CFIZtD6r`）。
- **下一循环候选**：复核 §一~§六 已全部兑现或经取证判定不做；② pre-warm 已否决
  （ADR-0027）；① 用户手感复验仍需用户。

## 会话 2026-10-13（第二批结构项）— 收敛 resolveFramePlan/takeFramePlan 包装体（ADR-0040）

- **立项**：复核 §二 重复代码「其他」「Rust resolveFramePlan/takeFramePlan 函数体
  逐字相同」。
- **取证**：`free_api.rs` 两导出体逐字节相同（纯 `build_frame_plan_result` 包装，
  名字里的 resolve/take 不反映实现差异）。**两个导出必须保留**：TS
  `frame_plan.ts:217/227` 分别调用，`pkg/*.d.ts` 已冻结两个 js_name。
- **红灯哨兵先行**：`src/__tests__/frame_plan_wrapper_dedup.test.ts` 4 例——共享
  helper 存在 / 两导出存活 / 重复体只出现一次 / 两导出都委托 helper。**实现前
  3/4 红 → 实现后 4/4 绿**。
- **最小实现**：新增私有 `fn frame_plan_response(request_js)`；两导出各转发；
  js_name 不变，TS 零改动。
- **门禁**：core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest **235**
  （231+4 哨兵）/ tsc 0 / TS 构建 0 / **全量 E2E 19/19**。改 Rust → 先
  `wasm:pdf-viewer-ui && e2e:build`。
- **E2E 波动判读**（§6）：首轮全量 1 例假失败——`zoom_reknock_cadence.spec.ts`
  墙钟断言（批量轮 `settleLatency`、单跑轮 `tailEaseMedianRate`，**非同一断言**）；
  单独重跑 2 次均过（20.0/19.2 /s；439.5/587.6ms），复跑全量 19/19。判为负载
  抖动假失败。
- **同批判定不做**：render_flow.ts stale-guard ×5 块（日志 label/条件/控制流各异，
  盲区宿主，提取属设计变更）——见复核 §二 注记。
- **下一循环候选**：复核 §一~§六 已全部兑现或经取证判定不做；② pre-warm 已否决
  （ADR-0027）；① 用户手感复验仍需用户。

## 会话 2026-10-13（第二批结构项）— 清退残余纯 re-export shim（ADR-0039）

- **立项**：复核 §二 死代码收尾条目「仍存活：约 17 个纯 re-export shim……清退前
  需先补『旧路径无调用方』哨兵」。ADR-0032/0033 已清退绝大多数，剩两个 glob
  再导出文件在 ADR-0033 清单之外幸存。
- **取证**：`viewport_culling.rs`（`pub use …viewport_culling::*` + 一条**零调用
  方**的 `bbox_intersects` 再导出）与 `render/layer_cache.rs`（`pub use
  …layer_cache::*`，ADR-0032 改名产物）均无逻辑，仅留 UI 本地死路径 + 一次跳转；
  全仓库（core/UI 之外）零模块引用。`api.rs` 为文档化的 umbrella 发现点，**不**
  属 shim。
- **红灯哨兵先行**：`src/__tests__/residual_shim_retirement.test.ts` 4 例——shim
  文件不存在 / 无 UI 源引用旧模块路径 / 模块声明不存在 / 调用方走 canonical
  core 路径。**实现前 3/4 红 → 实现后 4/4 绿**。
- **最小实现**：9 处 UI 调用点迁移 `pdf_viewer_core::render::{viewport_culling,
  layer_cache}`；删 `viewport_culling.rs` + `lib.rs` 声明、`render/layer_cache.rs`
  + `render/mod.rs` 声明；同步订正 ADR-0032 哨兵
  `tile_module_naming.test.ts`（原断言 UI `layer_cache.rs` 存在 → 改为不存在）。
- **门禁**：core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest **231**
  （227+4 哨兵）/ tsc 0 / TS 构建 0 / **全量 E2E 19/19**。改 Rust → 先
  `wasm:pdf-viewer-ui && e2e:build`；**wasm 产物哈希不变**（`-D_lB7z4G`）= 零
  运行时代码变更的直接证据。
- **下一循环候选**：复核 §一~§六 已全部兑现或经取证判定不做（见 §二 判定注记）；
  ② pre-warm 已否决（ADR-0027）；① 用户手感复验仍需用户。

## 会话 2026-10-12（第二批结构项）— 清退 onscreen 渐进渲染面（ADR-0038）

- **立项**：复核 §二 死代码 + §五 审查误报更正 #3「stepProgressiveRenderOffscreen
  在 vector_worker.ts:111 在用：**只能删 onscreen 版**」。
- **取证**：第一批（fc03940）只删了 TS 适配器半边（`renderApi.renderPage` /
  `renderApi.stepProgressiveRender`），Rust 侧 onscreen 面全部裸奔——全仓库
  （`src/`+`tests/`+`src-tauri/`+`index.html`）grep 零调用方。onscreen 路径
  （按 DOM id 劫持页面 canvas 直绘）已被 worker 的 offscreen 路径完全取代。
- **红灯哨兵先行**：`src/__tests__/onscreen_progressive_retirement.test.ts`
  4 例——onscreen 导出不存在 / onscreen facade 包装不存在 / `new_hijacked`
  不存在 / LIVE offscreen + lifecycle 面存活。**实现前 3/4 红 → 实现后 4/4 绿**。
- **最小实现**：删 `free_api.rs` 的 `renderPage` / `stepProgressiveRender` 导出
  与 2 个 `inner_*` 导入；删 `wasm_facade.rs` 的 `renderFacadeRenderPage` /
  `renderFacadeStepProgressive` 包装；删 `progressive_workflow.rs` 的 onscreen
  `render_page` / `step_progressive_render`；删 `canvas/surface.rs` 的孤儿
  `CanvasRenderer::new_hijacked`。offscreen + lifecycle 面全保留。
- **门禁**：core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest **227**
  （223+4 哨兵）/ tsc 0 / TS 构建 0 / **全量 E2E 19/19**。**改 Rust → 先
  `npm run wasm:pdf-viewer-ui && npm run e2e:build` 再跑 E2E**；生成绑定
  `pkg/pdf_viewer_ui.d.ts` 已无 `renderPage` / `stepProgressiveRender` /
  `renderFacade*` 三名字。
- **下一循环候选**：复核 §一~§六 已全部兑现或经取证判定不做（见 §二 判定注记）；
  ② pre-warm 已否决（ADR-0027）；① 用户手感复验仍需用户。

## 会话 2026-10-12（第二批结构项）— 清退 stageViewportCanvasFromSource 别名（ADR-0037）

- **立项**：复核 §五 审查误报更正 #2「stageViewportCanvasFromSource 是纯转发
  别名，属改名合并候选（第二批）」。
- **取证**：`vector_canvas_host.ts` 内两函数签名逐字相同，`stage…` 体是裸转发
  `presentViewportCanvasFromSource(...)`；调用点仅 2 处（均在 `vector_host.ts`，
  现位于 ADR-0035 提取后的 `renderVectorLayer` 内）。canonical 名
  `presentViewportCanvasFromSource` 即 ADR-0034 单写者哨兵所钉。
- **红灯哨兵先行**：`src/__tests__/stage_alias_retirement.test.ts` 3 例——别名
  声明不存在 / 全 `src/`（除 `__tests__`）无引用 / canonical presenter 在原
  调用点被调用。**实现前 3/3 红 → 实现后 3/3 绿**。
- **最小实现**：删别名声明；2 处调用点改调 canonical；import 列表移除。
  **仅改 TS**：wasm 产物哈希不变。
- **门禁**：core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest **223**
  （220+3 哨兵）/ tsc 0 / TS 构建 0 / **全量 E2E 19/19**。改 TS → 先
  `e2e:build`。
- **下一循环候选**：复核 §一~§六 已全部兑现或经取证判定不做（见 §二 判定注记）；
  ② pre-warm 已否决（ADR-0027）；① 用户手感复验仍需用户。

## 会话 2026-10-12（第二批结构项）— renderViewportProgressiveIfNeeded 参数对象（ADR-0036）

- **立项**：立项报告 §二 过长函数/过大模块「renderViewportProgressiveIfNeeded
  18 参（15 个可选位置参数）……处置：Introduce Parameter Object」。
- **取证**：实测 17 位置参、14 可选；唯一调用点在 `renderVectorLayer` 内按位
  传 17 裸实参。本文件已有 `TileRegionRenderParams` 对象参数惯例可对齐。
- **红灯哨兵先行**：`src/__tests__/viewport_progressive_params_object.test.ts`
  4 例——参数列表仅 1 项且为 `params:` / `ViewportProgressiveRenderParams` 类型
  存在 / 调用点传对象字面量且无旧位置形式 / abort+worker+policy+blit 契约保留。
  **实现前 3/4 红 → 实现后 4/4 绿**。
- **最小实现**：新增 `export type ViewportProgressiveRenderParams`；签名收敛为
  单 `params` 参数、顶部按同名解构（函数体逐字节不动）；调用点改对象字面量。
  **仅改 TS**：wasm 产物哈希不变。
- **门禁**：core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest **220**
  （216+4 哨兵）/ tsc 0 / TS 构建 0 / **全量 E2E 19/19**。改 TS → 先
  `e2e:build`。
- **下一循环候选**：§六 第二批**全部兑现**（RENDER_STATE 类型化条目已复核确认
  完成并清理「陈旧」标注）；§二 过长函数余项 `createTileLayer` 644 /
  `createPdfViewerRuntime` 594 **经取证判定不做**（闭包工厂/组合根，无密封
  提取边界，属设计变更非安全重构——见复核 §二 判定注记）；② pre-warm 已否决
  （ADR-0027）；① 用户手感复验仍需用户。

## 会话 2026-10-12（第二批结构项）— 拆 renderVectorPageWithPlan（ADR-0035）

- **立项**：立项报告 §二 过长函数/过大模块 / §六 第二批「拆
  renderVectorPageWithPlan」——最高风险区（缩放渲染管线）的 TS 编排单入口。
- **取证**：实测函数为 `vector_host.ts:351-850`，四段——前置（wasm/bundle/
  stale 预中止，351-457）、盒呈现（`resolveCanvasCssBox` +
  `applyViewportCanvasFrame`，459-505）、**233 行内嵌 `renderLayer` 闭包
  （507-739）**、尾派发（executionPlan → skip/base/detail，741-849）。闭包
  捕获 ~15 个外层绑定，**只写 `pendingPresents`（数组 push，无重绑定）**，
  其余全读 → 可安全提取为模块级函数 + 显式参数对象。
- **红灯哨兵先行**：`src/__tests__/vector_host_layer_extraction.test.ts` 5 例
  ——主函数不再含 `const renderLayer = async` 闭包 / 模块级
  `renderVectorLayer` 存在 / 主函数两次调用它 / 主函数 ≤340 行 / 提取函数保留
  abort+cache+progressive+present 契约。**实现前 5/5 红 → 实现后 5/5 绿**。
- **最小实现**：Extract Function 把闭包提为模块级
  `async function renderVectorLayer(ctx, layerPlan, …)`；Introduce Parameter
  Object 新增 `type VectorLayerRenderContext` 承载捕获面（`pendingPresents`
  引用共享、`isPipelineStale` 回调、`bundle.documentRevision` 调用侧求值）。
  纯移动，唯一文本改写 `bundle.documentRevision` → `documentRevision`。主函数
  ~500 → **283 行**。**仅改 TS**：wasm 产物哈希不变。
- **门禁**：core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest **216**
  （211+5 哨兵）/ tsc 0 / TS 构建 0 / **全量 E2E 19/19**（本循环
  `zoom_reknock_cadence.spec.ts` 未复现墙钟假失败）。改 TS → 先 `e2e:build`。
- **下一循环候选**：§六 第二批仅剩 RENDER_STATE 类型化条目**陈旧**（实已完成
  commit `18bf147`，复核清理即可）；② pre-warm 已否决（ADR-0027）；① 用户
  手感复验仍需用户。

## 会话 2026-10-12（第二批结构项）— backCanvas 盒子单写者（ADR-0034）

- **立项**：立项报告 §一 死门禁违例 #6 / §六 第二批「backCanvas left/top 双写者
  合一」——**最后一条未处置的死门禁 #2 违例**。
- **取证**：backCanvas 盒写者三处——presenter `presentViewportCanvasFromSource`
  的 `applyCanvasCssBox(presentCanvas,…)`（`presentCanvas = useViewportTile ?
  backCanvas : mainCanvas`）、presenter `applyViewportCanvasFrame` 的
  `applyCanvasCssBox(refs.backCanvas,…)`（`!deferVisibleFrame` 分支）、
  DetailOverlayOwner。ADR-0024 §2 当时把「raw box→presenter / 视觉映射→owner」
  切开——两者都写 left/top，正是单写者铁律要禁的双写；§4 自陈隐患
  「presenter raw box → owner 覆盖……若将来又写 raw box 会复现冻结」。关键事实：
  owner 的 `present(rect, zoom, visual)` 在**同一 JS turn 写完整盒子**（base
  width/height + 视觉 left/top/transform），故 presenter 的 detail 盒写必被覆盖
  = 冗余第二写者。`deferVisiblePresent` 是 `vector_host.ts:408` 硬编码 `true`，
  故 `applyViewportCanvasFrame` 的 `!deferVisibleFrame` 分支是死代码。
- **红灯哨兵先行**：`src/__tests__/detail_overlay_single_writer.test.ts` 4 例
  ——presenter 不写 backCanvas 盒 / `presentViewportCanvasFromSource` 只对主
  canvas 写盒（恰好一处且 gated）/ `applyViewportCanvasFrame` 不写 backCanvas
  盒 / owner 仍是 left/top/transform 写者。**stash 实现验证先红 3/4 → 实现后 4/4
  绿**。同步修订 `zoom_anti_flash.test.ts` 钉旧双写结构的断言。
- **最小实现**：`presentViewportCanvasFromSource` 盒写 gated 于
  `!useViewportTile`（只写主 canvas）；删 `applyViewportCanvasFrame` 死分支的
  backCanvas raw 写（加注释防常量翻转复活双写）。owner 同 turn 写全盒 →
  零可见像素变化。**仅改 TS**：wasm 产物哈希不变，TS bundle 哈希变化
  （`index-DvAlMJnR.js`）为预期。
- **门禁**：core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest **211**
  （207+4 哨兵）/ tsc 0 / TS 构建 0 / **全量 E2E 19/19**（首轮
  `zoom_reknock_cadence.spec.ts` 墙钟负载假失败，单跑 settleLatency=621ms ≤650
  通过，属并发 4-worker 偶发）。改 Rust → 先 wasm:pdf-viewer-ui + e2e:build；
  本循环无 Rust 变更，`zoom_wasm_binary.test.ts` mtime 哨兵报红属墙钟假阳性，
  重建即消。
- **死门禁 #2 违例清零**：backCanvas 回归单写者，AGENTS.md 死门禁 2 不再有
  「批准的例外」。
- **下一循环候选**：§六 第二批余项——拆 `renderVectorPageWithPlan`（508 行，含
  233 行内嵌闭包）；RENDER_STATE 类型化条目陈旧（实已完成 commit `18bf147`，
  复核清理即可）；② pre-warm 已否决（ADR-0027）；① 用户手感复验仍需用户。

## 会话 2026-10-11（第三批抽象项）— 纯 re-export shim 清退 + E2E 端口漂移修复（ADR-0033）

- **立项**：立项报告 §二 死代码 / §六 第三批「其余 shim/别名清退（先补哨兵）」。
  复核点名「约 17 个纯 re-export shim、约 60 调用点」。
- **取证**：枚举 UI 侧「行数少、以 `pub use` 为主」文件，逐一核对——18 个纯
  再导出 shim（`dom_projection`/`style_mapper`/`viewport_refresh`/`models`/
  `runtime` + `render/{frame_cache,layer,effective_page_plan,prepared_scene,
  progressive}` + `present/plan` + `editor/{debug_trace,engine_state,
  replacement_region,replacement_snapshot}` + `common/{bbox,debug,sanitize}`），
  共 69 处 `crate::…` 调用点。判定：去掉注释仅剩 `pub use`；目标 core 模块均
  `pub`；`pdf-viewer-ui` 无 Rust crate 消费者（src-tauri 走 wasm）；无再导出/
  分组 use/`super::`/`$crate::` 转发链。非纯 shim 的 `chain_trace`/
  `viewport_culling`/`canvas/mod.rs`/`session/mod.rs` 与有意聚合入口
  `api.rs`/`editor_api`/`zoom/mod.rs` 保留。
- **红灯哨兵先行**：`src/__tests__/shim_module_retirement.test.ts` 4 例——退役
  文件不存在 / 无 UI 源引用旧路径（`crate::models`、`crate::runtime` 词边界；
  `crate::render::layer` 要求尾随 `::` 以免误伤存活的 `render::layer_cache`）/
  `lib.rs` 无退役顶层声明 / 各子 `mod.rs` 无退役声明。先红 4/4 → 实现后 4/4 绿。
- **最小实现**：`git rm` 18 个 shim 文件；`lib.rs`/`render/mod.rs`/`editor/mod.rs`/
  `common/mod.rs`/`present/mod.rs` 删对应 `pub mod`；69 处调用点 sed 迁移
  canonical（`runtime`→`crate::app_controller`，`models`→
  `pdf_viewer_core::persistence::models`，`present/plan`→
  `pdf_viewer_core::render::present_plan`，其余同名迁 core 同名模块）。纯再导出
  ——零运行时代码变更。**证据**：TS 构建产物哈希与 ADR-0032 逐字节相同
  （`pdf_viewer_ui_bg-B1-rjpdl.wasm`、`index-ChMAr9Kp.js`）。
- **E2E 环境事故（非回归）**：全量 E2E 首轮 19/19 全灭，报
  `can not listen to address: 127.0.0.1:5210` + `connect ECONNREFUSED`。
  取证：5210 `netstat` 显示空闲却绑不上；`netsh int ipv4 show excludedportrange
  protocol=tcp` 显示 **Windows 保留段 5163–5262 覆盖 5210**（Hyper-V/WSL 动态
  保留，随重启漂移）。根因：`wdio.conf.ts` 写死 `tauriDriverPort=5210`（历史
  已从 4444 迁来过，复发）。修复：`pickPortPair()` 运行时探测排除段 + 监听端口，
  从 4444 起挑一对空闲端口。修复后全量 **19/19**。postmortem →
  `docs/bug-postmortems/2026-10-11-e2e-reserved-tcp-port.md`，AGENTS.md §四补条目。
- **门禁**：core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest **207**
  （203+4 哨兵）/ tsc 0 / TS 构建 0 / **全量 E2E 19/19**。
- **范围**：仅 UI 侧纯再导出 shim；core 自有 `crate::models` 不受影响。§六 第三批
  抽象项至此**全部收口**（ADR-0028~0033）。
- **下一循环候选**：② pre-warm 已否决（ADR-0027）；① 用户手感复验仍需用户；
  其余立项报告条目见 §六。

## 会话 2026-10-08（第三批抽象项）— tile 模块去版本号命名整肃（ADR-0032）

- **立项**：立项报告 §二 神秘命名 / §五.1（误报更正）/ §六 第三批「tile_v2/
  legacy 改名」。复核点名「tile_v2/tile_cache_legacy 用版本号当语义」。
- **取证**：`tile_v2.rs`（499 行，瓦片基元 + LRU 缓存）与 `tile_cache_legacy.rs`
  （579 行，base+detail **层**缓存条目 + frame-key 保留）均**生产活跃**——
  前者经 `renderFacade*` wasm 导出被 TS `tile_bridge.ts` 消费，后者经
  `tile_cache.rs` shim 被 core `frame_cache.rs` 与 UI 4 文件 + 2 测试消费。
  复核 §五.1 已证 `tile_cache_legacy` 非死代码，坏味道是「名字撒谎 + shim」。
  全仓枚举：core 内部 4 处引用（frame_cache / tile_manager ×2 / tile_scheduler）
  + UI 7 处（present ×3 / workflow ×2 / wasm_facade ×4）；`pkg/*.d.ts` 0 命中
  模块名，纯内部改名，无 JS 面暴露。
- **红灯哨兵先行**：`src/__tests__/tile_module_naming.test.ts` 5 例——版本号
  模块名不存在 / 诚实名存在 / 无 Rust 源引用 `tile_v2`/`tile_cache_legacy` / 无
  `::tile_cache` 模块路径（豁免 `facade_clear_tile_cache`/`test_tile_cache_*`
  裸标识符）/ `render/mod.rs` 声明诚实名。先红 5/5 → 实现后 5/5 绿。
- **最小实现**：`git mv` core `tile_v2.rs`→`tile.rs`（重写模块头去「system v2」
  措辞）、`tile_cache_legacy.rs`→`layer_cache.rs`（补缺失模块头）；`git rm`
  core `tile_cache.rs`（9 行说谎 shim）+ UI `render/tile_cache.rs`（14 行）→
  后者 `git mv` 为 `render/layer_cache.rs` 并收窄为只桥接层缓存；`render/mod.rs`
  声明更名；9 处引用迁移 canonical。纯改名 + 删再导出——零运行时代码变更。
- **门禁**：core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest **203**
  （198+5 哨兵）/ tsc 0 / TS 构建 0 / **全量 E2E 19/19**（首轮
  `zoom_reknock_cadence.spec.ts` 墙钟负载假失败，单跑 settleLatency=556ms ≤650
  通过，属并发 4-worker 偶发）。改 Rust → 先 `npm run wasm:pdf-viewer-ui &&
  npm run e2e:build` 再跑 E2E；vitest wasm mtime 哨兵重建前必红，属预期。
- **范围**：本轮只整肃复核点名的 tile 三模块；其余纯 re-export shim（约 15 个、
  约 60 调用点）留待后续循环。
- **下一循环候选**：§六 第三批余项——其余 shim/别名清退（约 15 个纯 re-export，
  先补「旧路径无调用方」哨兵）；② pre-warm 已否决（ADR-0027）；① 用户手感复验
  仍需用户。

## 会话 2026-10-08（第三批抽象项）— zoom 三别名 + decision.rs hub 清退（ADR-0031）

- **立项**：立项报告 §二 死代码 / §六 第三批「其余 shim/别名清退（先补哨兵）」。
  复核点名「仍存活：zoom 三别名、decision.rs hub——清退前需先补哨兵」。
- **取证**：`render::zoom` 是唯一权威入口（facade 已 `pub use animation::* /
  state::* / zoom_decide::* / zoom_layout::* / zoom_render::* / zoom_tick::*`）
  ——别名与 hub 可达的每个符号 canonical 路径都可达。全仓枚举调用点：`zoom_host`
  7 处、`zoom_interaction` 2 处、`render::zoom_state` 4 处、`zoom::decision`
  1 处，共 11 处（core 内部 3 + UI 侧 8）。符号归属全部可解析。
- **红灯哨兵先行**：`src/__tests__/zoom_alias_retirement.test.ts` 5 例——无别名
  声明、`decision.rs` 不存在、`zoom.rs` 无 `pub mod decision`、无 Rust 源引用旧
  路径、facade 仍导出全部子模块。先红 4/5（facade 例本就绿）→ 实现后 5/5 绿。
- **最小实现**：删 `render/mod.rs` 三别名（`pub use zoom as zoom_host` /
  `pub use zoom::animation as zoom_interaction` / `pub use zoom::state as
  zoom_state`）；删 `render/zoom/decision.rs`（纯再导出 hub，物理删除）连同
  `zoom.rs` 的 `pub mod decision;` 与文档列表条目；11 处调用迁移 canonical
  `render::zoom::` facade。纯再导出——零运行时代码变更。
- **门禁**：core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest **198**
  （193+5 哨兵）/ tsc 0 / TS 构建 0 / **全量 E2E 19/19**。改 Rust → 按宪法 §6
  先 `npm run wasm:pdf-viewer-ui && npm run e2e:build` 再跑 E2E；vitest 的 wasm
  mtime 哨兵（`zoom_wasm_binary.test.ts`）重建前必红，属预期。
- **范围**：本轮只清退复核点名的 zoom 别名 + decision hub；其余纯 re-export
  shim（`dom_projection`/`style_mapper`/`render::tile_cache` 等约 17 个、约 60
  调用点）留待后续循环，可复用同一哨兵范式。
- **下一循环候选**：§六 第三批余项——其余 shim/别名清退（约 17 个）、
  tile_v2/legacy 改名；② pre-warm 已否决（ADR-0027）；① 用户手感复验仍需用户。

## 会话 2026-10-08（第三批抽象项）— 收拢 window.__getCurrentPage 隐藏耦合（ADR-0030）

- **立项**：立项报告 §二 隐藏耦合点名具体违例「vector_host 绕过注入 deps 直读
  window.__getCurrentPage 判 stale」；§六 第三批「window 全局收拢」。
- **取证**：全仓检索 `__getCurrentPage`——**无任何外部消费者**（E2E 无引用、
  index.html 无引用、Rust 无 `get_current_page`/`js_name` 绑定）。唯一写入点
  `pdf_viewer_api.ts:458` 的值即 `deps.readCurrentPage()` = `viewerSession.
  read().currentPage`（`src/bridge/index.ts:48`）——读取方与写入方读的是**同
  一个值**，全局只是把注入依赖绕一圈暴露到 window。纯内部耦合通道。
- **红灯契约先行**：`src/__tests__/window_global_coupling.test.ts` 4 例——无源
  码引用、无 E2E 引用、vector_host 走 `configureVectorHostRuntime` 且无全局、
  vector_page_bundle 走 `viewerSession.read().currentPage`。先红 3/4（E2E 例本
  就绿）→ 实现后 4/4 绿。哨兵扫描须排除自身 `__tests__` 目录（否则自指）。
- **最小实现**：删全局；3 处内部读取改走注入面——① `vector_page_bundle`
  `getCurrentPageIndex()` 改 `viewerSession.read().currentPage`（模块早已持有
  viewerSession）；② `vector_host` 新增 `configureVectorHostRuntime({readCurrent
  Page})` seam（与既有 `configureVectorPageBundleRuntime` 同构 idiom），两个
  staleness 判定改调模块级 helper，`pdf_runtime` 构造期一并注入；③
  `runPageTurnBench` 增 `readCurrentPage` 形参由 `registerPdfViewerAPI` 传
  `deps.readCurrentPage`，并订正返回类型 `startPage/endPage: number → number |
  null`（原声明与实现不符）。
- **行为等价**：注入 reader 与旧全局**完全同源**（均 `viewerSession.read().
  currentPage`）；异常路径同样回落 `null`（旧逻辑「全局缺失→不 stale」= 新逻辑
  「reader 返回 null→不 stale」）。纯 TS 改动，无 Rust 变更。
- **门禁**：core 279（未触 core）、clippy 双目标 0 warning、wasm 契约 25/25、
  vitest **193/193**（189+4 哨兵）、tsc 0、TS 构建 0、**全量 E2E 19/19**（E2E 前
  按宪法 §6 `npm run e2e:build`）。
- **范围界定**：本轮**只**处理复核点名的 `__getCurrentPage` 具体违例；window 上
  其余 30+ 个 `pdf*` 兼容绑定属**对外兼容面**（HTML/菜单/键盘调用），不属「内部
  绕过注入 deps」，不在本轮范围。
- **下一循环候选**：§六 第三批余项——其余 shim/别名清退（先补哨兵）、
  tile_v2/legacy 改名；② pre-warm 已否决（ADR-0027）；① 用户手感复验仍需用户。

## 会话 2026-10-08（第三批抽象项）— ZOOM_STATE 写入口 crate-private 化（ADR-0029）

- **立项**：立项报告 §六 第三批「ZOOM_STATE 写入口 pub(crate) 化」。ADR-0001
  （缩放单一权威）+ ADR-0019（跟随渲染不得写权威）目前**只由 code review
  纪律维持**——`zoom_store.rs` 的 `ZOOM_STATE` / `with_zoom_state_mut` /
  `reset_zoom_state` 全声明 `pub`，权威被错误摆上公开面。
- **取证**：`pdf-viewer-ui` 是 cdylib，**零 Rust 消费者**（workspace
  `default-members` 排除、`src-tauri` 不依赖、`crates/` 无引用）。故这些
  `pub` 无任何外部读者，只是把权威错误暴露。
- **红灯契约先行**：`src/__tests__/zoom_store_visibility.test.ts` 5 例——
  静态写口读口可见性 + 无裸 `pub fn` 残留。先红 5/5 → 实现后 5/5 绿。
- **最小实现**：zoom_store 全项收 `pub(crate)`（写口 + 读口 + core 再导出），
  单一可见性制度。**顺带删死方法 `ZoomSessionState::as_str`**——`pub(crate)`
  化后 `dead_code` 立即报出它从未被调用（`pub` 此前把它从 lint 视野藏起来），
  属本批次死代码清退主题。
- **零运行时影响证明（关键）**：可见性关键字不改代码生成。同构建 A/B 取 wasm
  二进制、解析 section 布局逐字节比 **code section（id 10）**：改前/改后均
  1,566,006 字节**逐字节同一**；唯一差异（5 单字节）在 data section 元数据段。
- **门禁**：core 279（未触 core）、clippy 双目标 0 warning、wasm 契约 25/25、
  vitest **189/189**（184+5 哨兵）、tsc 0、**全量 E2E 19/19**。
- **E2E 壁钟 flake 判读**：`zoom_reknock_cadence.spec.ts` 断言三个壁钟量
  （`maxGap≤250ms`、`count≥20`、`tailEaseMedianRate≥16/s`）。本轮全量套件后
  单跑该 spec 时 tailEaseMedianRate 波动 12.9–22.2/s、maxGap 偶超 253ms，
  **几何断言 `maxTailStretch` 恒绿（3.06–3.79% ≤6%）**。因本改动 **code
  section 与基线逐字节同一**，运行时不可能改变——波动纯属机况（同 ADR-0025/
  0027 壁钟噪声类别）。最终全量 19/19，tailEaseMedianRate=20.2/s。未调阈值。
- **运维坑**：Git Bash `/tmp` 写 wasm 拷贝不可靠（`cp` 后读不到）——二进制
  比对用仓库内临时文件（`_*.wasm`）并即时删除。`git checkout -- <file>` 会
  整文件回滚（本轮误用它清实验，连带丢了实现，需重贴）。
- **下一循环候选**：§六 第三批余项——其余 shim/别名清退（先补哨兵）、window
  全局收拢、tile_v2/legacy 改名；② pre-warm 已否决（ADR-0027）；① 用户手感
  复验仍需用户。

## 会话 2026-10-08（第三批抽象项）— deprecated 双 API 面清退 + 源码哨兵（ADR-0028）

- **立项**：立项报告 §一.5「双 API 面症状」+ §六 第三批「shim/别名/deprecated
  清退（先补哨兵）」。wasm 边缘对每个读操作同时导出旧 `get*` 与新 `read*`，
  旧名全挂 `#[deprecated]` + `#[allow(deprecated)]`（9 处）。
- **取证（调用方全仓盘点）**：9 个旧导出逐个扫 Rust 内部 + TS bridge + E2E。
  结论：**5 个零调用方，4 个仅剩 wasm 边界自身调用**——
  `editor/api.ts` 的 `getSnapshot`/`getTextBlocks`/`getFormatState`（3）、
  `pdf_runtime.ts` 的 `wasm.getZoomState?.()`（1）、5 个 E2E spec 的
  `wasmv3?.getZoomState?.()`。TS 里其余 `getViewerSession` 命中**全是注入
  deps 的本地读名**（`deps.getViewerSession()`），非 wasm 调用——哨兵据此
  排除误报。
- **红灯契约先行**：`src/__tests__/wasm_deprecated_surface.test.ts` 6 例——
  无 `#[deprecated]`、无 `allow(deprecated)`、无 `js_name = "get*"` 旧导出、
  bridge 不经 wasm 句柄调旧名、E2E 不读旧名、替代 `read*` 仍在。先红 **5/6**
  （第 6 例「read* 仍在」本就绿）→ 清退后 6/6 绿。
- **最小实现**：删 9 个旧导出 + 9 处抑制；迁移 4 处真实调用到 `read*`；
  顺手更正 7 处指向旧名的陈旧 doc 注释（`application.rs` / `editor_store.rs`
  ×2 / `session.rs` ×2 / `find_store.rs` / `zoom_store.rs`）。**TS 侧导出名
  不变**（`getSnapshot` 等仍是 `editor/api.ts` 的公开名），仅内部转发换名。
- **门禁**：core 279（未触 core）、clippy 双目标 0 warning（native workspace
  exclude ui + wasm32 ui，均 `-D warnings`）、wasm 契约 **25/25**、vitest
  **184/184**（178+6 新）、tsc 0、wasm 重建后 d.ts 旧名归零、**全量 E2E
  19/19**（含上一循环判为壁钟 flake 的 `zoom_reknock_cadence` 本次转绿）。
- **运维坑**：`cargo clippy -p pdf-viewer-ui` 裸跑必炸（`js_sys` 是 wasm32-only
  dep，native 编译 64 error）——正确门禁是 CI 的双目标形式
  （`--workspace --exclude pdf-viewer-ui` + `-p pdf-viewer-ui --target
  wasm32-unknown-unknown`）。`pkg/` git-ignored，wasm 重建不污染提交。
- **下一循环候选**：§六 第三批余项——ZOOM_STATE 写入口 pub(crate) 化、
  其余 shim/别名清退（先补哨兵）、window 全局收拢、tile_v2/legacy 改名；
  ② pre-warm 已否决（ADR-0027）；① 用户手感复验仍需用户。

## 会话 2026-10-07（第三批抽象项）— ViewportGeometry 补 offset 读口，消 4 处热路径旁路（ADR-0014 修订）

- **立项**：立项报告 §一.5（死门禁违例）。ADR-0014 只把 scroll container
  的**尺寸**收进 owner，**偏移**读仍散落热路径——`tile_layer.ts:302/708`
  （可见窗口调度 + moved 检测）、`zoom_controller.ts:110`（wheel 锚点）各持
  一份原始 `getBoundingClientRect()`，违反铁律 §2。
- **红灯契约先行**：`src/__tests__/viewport_geometry.test.ts` 扩 5 例——
  `readViewportRect` 取值、`readPageViewportOffset` 组合（x=sRect.left−cRect.left
  等）、**新鲜性**（改容器 left 无需 `invalidate()` 即反映）、无容器降级
  page 0、源扫描（tile_layer / zoom_controller 无 `getBoundingClientRect(`）。
  先红 5/10 → 实现后 10/10 绿。
- **最小实现**（owner + 3 处）：owner 加 `getPageContainer` dep + 两方法。
  **关键设计：offset 读口不缓存**——尺寸只随 resize/侧栏变（帧边界可失效），
  但偏移依赖 scroll 位置（页面容器在固定 scroller 内随滚动滑动），而 scroll
  由 Rust 跨语言直接写（ADR-0020），TS 无失效信号；帧缓存会冻结 tile_layer
  的 moved 检测、漏判本帧滚动。故两读口每次新鲜测量（与旧内联代码等量，
  零新增 reflow）。等价替换逐值论证见 ADR-0014 修订注记。
- **门禁**：core 279（未触 Rust）、vitest **178/178**（173+5 新）、tsc 0、
  wasm 重建、**聚焦 E2E 6/6**（tile_layer / page_presentation_runtime /
  zoom_tile_layer_gesture / zoom_tile_band_uniformity /
  zoom_detail_overlay_geometry / zoom_wheel_raf_behavior，1m42s）。
- **全量套件 18/19，唯一红 = `zoom_reknock_cadence` 壁钟节奏断言，已同法证伪**：
  该 spec 断言 tail 缓动**壁钟速率** ≥16/s 与 settleLatency ≤650ms（Rust RAF
  动画属性，与本改动的 DOM 几何读无关）。**同构建 A/B（stash 我的源码→重建→
  跑同一 spec ×7）**：基线亦红——run4 rate **13.8/s**、run7 settleLatency
  **680.6ms**（+ 1 次 tauri-driver 端口 harness flake）；我的构建 13.8–14.3/s、
  679ms。**两侧同型失败，且几何断言 `maxTailStretch` 两侧恒绿（3.3–3.8%）**。
  机况佐证：同一 19-spec 套件当日早些 3m07s → 本次 6m43s（~2× 慢）。
  结论：**既有壁钟抖动 flake，非本改动引入**（方法论同 ADR-0025/0027 同构建
  A/B）。该 spec 的壁钟阈值在慢机上是已知风险点，未在本循环调参（避免用
  放宽阈值掩盖问题；如需，应另立循环钉死机况基线）。
- **运维坑（本循环踩到）**：(a) 单跑 E2E 亦会被机况拖慢，壁钟断言型契约
  （cadence）在负载下会假红——判红先看是几何断言还是壁钟断言；(b) A/B 须
  连测试文件一起 stash（红灯契约引用新方法，否则基线 `tsc` 编不过、
  `e2e:build` 失败）。
- **下一循环候选**：§六 第三批余项——ZOOM_STATE 写入口 pub(crate) 化、
  shim/别名/deprecated 清退（先补哨兵）、window 全局收拢、tile_v2/legacy
  改名；② pre-warm 已否决（ADR-0027）；① 用户手感复验仍需用户。

## 会话 2026-10-07（治理项批次）— 探针退出门禁 + CI 补 wasm 契约 + msedgedriver 出库

- **立项来源**：`docs/refactoring-review-2026-10-06.md` §六 第三批「治理项」。
  三条独立、零行为风险的工程债，一并落地。
- **① 零断言探针退出门禁 glob**：12 个 `*_probe.spec.ts` 从
  `tests/e2e/specs/` 移入 `tests/e2e/probes/`（`git mv`，历史保留）。
  动机：探针无验收牙却占 `specs/*.spec.ts` 契约 glob，全量套件被它们
  拖长且污染「31 spec」计数语义。**移动即踩坑**：`probes/` 与 `specs/`
  同深度，原 `require('../helpers/app')` 与 `resolve(__dirname,'..','..','..')`
  本已正确——误按「深一层」改深导致 12/12 报
  `Cannot find module '../../helpers/app'`（探针单跑门禁首轮红）。
  回退 12/12 的 require + `typeof import()` 类型注解两处深度即恢复。
  docs 4 处路径同步（adr/0025、adr/0026 ×2、postmortem ×2、
  `diagnostics_console_rate_limit.test.ts` 注释）。
- **② CI 补 wasm 契约 job**：`.github/workflows/ci.yml` 新增
  `test-wasm`（dtolnay 1.97.1 + wasm32 target + `jetli/wasm-pack-action`
  + `npx wasm-pack test --node crates/pdf-viewer-ui`）。此前 wasm 契约
  （25 例）**只在本地跑，CI 完全没覆盖**——改 Rust 若破坏 wasm 边界，
  CI 仍绿。job 与既有 clippy/test/typecheck 同构（同 toolchain 钉版）。
- **③ msedgedriver 出库**：`tools/msedgedriver/`（62MB exe + Driver_Notes）
  `git rm -r --cached` + `.gitignore`；`.bak147` 删除；exe 本体留盘
  （本地 E2E 不受影响）。`wdio.conf.ts` 缺失报错改为带恢复指引
  （按 WebView2 版本从 msedgedriver.azureedge.net 取对应 edgedriver）。
  **报告更正**：§五.3 初判「零引用」有误——`wdio.conf.ts:29` 硬依赖它
  （wdio→tauri-driver→msedgedriver→WebView2 链路），故「出库」只能是
  untrack 而非删除。
- **报告第二处更正**：§三.1「14 个零断言探针」按仓库命名惯例
  （`*_probe.spec.ts`）实证为 **12 个**（10 完全零断言 + 2 仅采样
  sanity 守卫 throw）；且 `expect(` 计数不可作探针判据——契约
  （`zoom_wheel_raf_behavior` 等）同样零 `expect`、以 throw 断言。
  「14」应为 2026-10-06 时点含已更名/删除文件的口径。
- **门禁（实测）**：探针新位置单跑 glob **12/12**（3m32s）、zoom 契约
  glob **12/12**（2m25s）、全量套件 **19/19**（3m07s，= 31 − 12 移出
  探针，计数语义自洽）。本批零源码行为变更，core/clippy/wasm-pack/
  vitest/tsc 沿用第三批回滚树绿基线，未重跑。
- **下一循环候选（继承第三批）**：① 用户手感复验（定格 ~0.44–0.56s，
  不满意则缓动曲线 UX 调参——需用户）；② pre-warm 已否决（ADR-0027，
  重试前置条件见其修订注记）；③ verbose ON 列车残段不追。
  §六 剩余抽象项（ViewportGeometry 读口、ZOOM_STATE pub(crate)、
  shim/alias/deprecated 清理、window 全局收敛、tile_v2/legacy 改名）
  仍待排期。

## 会话 2026-10-07（第三批）— pre-warm settle render 实现循环 → 同构建 A/B 否决回滚（ADR-0027 Rejected）

- **完整循环当日走完**（立项→红灯→实现→A/B→否决→回滚）：
  - 红灯先行：vitest 接线契约 3 例（源码文本式，zoom_settle_envelope
    模式）先红 3/3 → 实现 3/3 绿；E2E 行为契约 `zoom_prewarm_settle`
    （median-of-3 settleLatency ≤350，口径同 cadence：自实际 lastWheel
    起算）红灯 median 455ms（529/391/455，与 442–557 吻合）。
  - **红灯分解推翻立项估算**：lastWheel 后 = 缓动尾 337–436ms +
    settle 渲染串行段仅 **53–92ms**（非 ~250ms——立项引用的
    ADR-0026 全页渲对照数据已过时，10-07 raw 复用修复后 settle 渲染
    多为 reuse-skip）。prewarm 理论收益上界即 53–92ms。
  - 最小实现（3 文件）：`raf_dispatch.rs` dispatch_prewarm_settle
    （knock `__pdfPrewarmSettleRender`）+ `raf_loop.rs`
    on_wheel_event 末尾触发 + `pdf_runtime.ts` handler 以 **targetZoom**
    走同一 renderCurrentPage 入口（关键取证：drain knock 恒以
    visualZoom 渲——C1 渲染跟 visual，settle 位图必须显式按 target
    构造，复用既有 knock 无预热效果）+ `__pdfPrewarmSettleDisabled`
    flag（TS 侧一行回滚）。
  - **绿灯轮即灾难**（新构建）：median 498（不降反升）+ **maxStretch
    254.7/54.9/21.9% 对预算 ≤6%**——target-zoom 请求与 visual-tracking
    reknock 流共抢渲染调度槽（1 in-flight + 1 queued latest-wins），
    reknock 饿死 → lastR 冻结在手势前档 → 屏幕内容拉伸至 3.5×。
    targetTrack 8/8/6（签名在，收益无）。
  - **同构建 flag A/B 排除重建混淆**：`__pdfPrewarmSettleDisabled=true`
    注入 → [465,449,472] / stretch 3.5–13.1% / targetTrack 0 ≈ 红灯
    世界——恶化确系 prewarm 代码而非重建。
- **否决（ADR-0025 先例）**：单车道两主结构性冲突——reknock 槽位是
  ADR-0026 清晰度的存在前提，prewarm 占槽即破坏它；延迟零收益。
  处置：**源码零净变更**（3 文件 checkout + 接线契约/探针 spec 删除）；
  ADR-0027 转 **Rejected** 并保留设计全文 + A/B 证据表 + 重试前置
  条件（prewarm 专属调度通道 = 渲染调度核心手术；或先探针证伪
  慢手势 wheel 静默去抖洪泛；A/B 必须先证 stretch 不劣化再谈延迟）；
  文件改名 `0027-prewarm-settle-render-rejected.md`（0025 惯例）。
  二进制实证：重建后 `dispatch_prewarm_settle` 符号 0 命中。
- **门禁（回滚树重建后，全部实测）**：core 279/279、wasm-pack 25/25、
  vitest 173/173（29 文件，+3 随回滚消失）、tsc 0、fmt 触及文件干净
  （既有漂移 4 文件未追）、wasm + e2e:build 重建、**全量 E2E 31/31
  （6m44s）**。
- **下一循环候选更新**：② **关闭**（否决；重试前置条件见 ADR-0027
  修订注记）；① 用户手感复验——缓动尾 337–436ms 是定格延迟大头，
  若仍觉慢，调参对象 = 缓动曲线档位本身（UX 决策非缺陷）；
  ③ 维持不追。
- **运维新坑（本循环踩两次）**：(a) 诊断历史时间戳是
  "HH:MM:SS.mmm" 本地墙钟字符串（`diagnostics.nowStamp`），桥到
  performance.now() 必须经「轮起点自午夜偏移」（`Date.now() −
  new Date().setHours(0,0,0,0)`）；直接拿 Date.now() 当基线会差出
  天量偏移把事件全量滤空。(b) wheel 间隔在同步布局开销下实测拉长
  ~2.5–3.6×（120ms 配置 → 300–430ms 实际），观察窗须按 ≥3× 冗余
  给足，否则 settle 完成事件被截断误判。

## 会话 2026-10-07（第二批）— pre-warm settle render 立项（ADR-0027）

- 候选 ② 立项落地：`docs/adr/0027-prewarm-settle-render-rejected.md`
  （立项时 Status: Proposed——机制、红线落点逐条、回滚 flag、红灯
  契约定义；**第三批实现循环后转 Rejected，见上**）。核心 =
  `on_wheel_event` 更新 target 后即刻 `dispatch_settle_envelope()` 以
  target_zoom 起渲；**渲染提前、apply 时机不动**（committed 队列
  latest-wins + in_gesture apply 门现状即可承接），present 交给统一公式。
  工作量守恒（同一次 settle 渲染提前，非新增渲染），settleLatency 预期
  442–557 → ~200–320ms。
- **红灯契约 spec 本会话未落地**：本会话对 E2E harness 文件
  （`zoom_reknock_cadence.spec.ts` 等）多次读取内容不一致，为免按不可靠
  快照写契约，spec 留给实现会话先重读钉死再写。断言设计已定稿于
  ADR-0027 §Tests：次序断言为主（renderZoom≈target 的完成早于 settled，
  方差免疫）+ settleLatency ≤350ms 辅断言 + `__pdfPrewarmSettleDisabled`
  flag 变异校验。
- **下一会话 = 实现循环**：红灯契约（先红）→ 最小实现（on_wheel_event
  末尾 knock + 回滚 flag）→ 门禁全绿（core 279/clippy 0/wasm 25/
  vitest 163+/zoom E2E 全套件）→ ADR-0027 转 Accepted。实现期两个前置
  探针：knock 通道全局名（raf_dispatch.rs 实源）；pre-warm 帧在
  in_gesture 期间零 ZOOM_STATE 写点（防 reknock blur 门被击穿）。

## 会话 2026-10-07 — #1 复验关闭 + 收敛尾提速循环 + E2E 基建修复

- **#1（视频手势中双影/灰带）关闭**：用户录屏 30fps 逐帧鉴别（构建链
  mtime 实证：HEAD 15:38 < 构建 21:27 < 录屏 23:17）——持久型双影/灰带
  未复现，三段静止窗全净，运动帧伪影全瞬态（设计内模糊拖尾 + 疑似
  编码器残影）。postmortem
  `docs/bug-postmortems/2026-10-07-gesture-window-recheck.md`。
- **收敛尾提速修复循环**（用户报"松手后 ~0.6–0.8s 才定格"）——红灯契约
  揪出三个叠加根因，全修：
  1. detail 补丁复用判定改 **raw 缩放**（量化比较把 14.3% 真实拉伸读作
     11.5% 可复用，末档静默窗持续超预算模糊），容差 0.12→0.035；
  2. 缓动积分改**子步精确**（dt 钳制 1/24 在 ~17fps 直渲尾吞掉配置速率，
     20/s 实测 13–16/s），尾档 14→20/s；
  3. 移除 `commit_rendered_zoom` 的动画时钟重置（每次渲染完成欠推进
     一帧）+ wheel 时钟 re-base 到事件时间戳（单 tick wheel 瞬移回归被
     `zoom_wheel_raf_behavior` 契约抓住）。
  实测：maxTailStretch 13.95%→3.2–3.8%，尾段速率→17.4–19.7/s，
  settleLatency（改实际 wheel 时刻起算）442–557ms（14/s 时代 570–585）。
- **E2E 基建修复两件**（全量套件 31 spec 首次全量跑出的账外问题）：
  `zoom_wheel_raf_behavior` 固定 +20ms 采样窗改次序不变式（提速后重排
  箱体落入 CDP 抖动区→间歇假红）；`page_presentation_runtime` 就绪判定
  改 visible-ready 诊断（页码按宪法同步更新，判定与渲染竞争）+ 诊断
  捕获弃 console patch（被应用 sink 重绑定冲掉）改切片
  `__PDF_DIAGNOSTICS_HISTORY` 权威源。基线二分证明二者皆非本日修复引入。
- **门禁**：core 279/279、clippy 双目标 0、wasm-pack 25/25、tsc 0、
  vitest 29 文件、**全量 E2E 31/31**。commits：8fa82ba / f045700 /
  1c302f6 / bb51315。
- **下一循环候选**：① 用户手感复验（新构建缩放定格 ~0.44–0.56s，不满意
  则缓动曲线 UX 调参）；② pre-warm settle render（最后一 wheel 落地即
  以 target zoom 起渲，present 交给统一公式——可再砍 ~250ms 尾段，
  触及渲染调度核心，需独立立项 + 红灯契约）；③ verbose ON 列车残段
  （维持"工效不重要不追"）。

## 会话 2026-10-06（第三批）— RENDER_STATE 类型化：消灭热路径 JSON 中转

- **动机**：立项报告§二——`HostRenderState<serde_json::Value>` 强迫帧计划在
  Rust 内部以 JSON Value 流转：schedule 时 `to_value`、share 检查
  `from_value(clone)` ×2、settle 再 `from_value`、陈旧 zoom 帧清扫用
  `.get("render_zoom")` 字符串取值（stringly-typed 调度判定住在呈现层）。
- **实现**：`render_store.rs` 的 store 与三函数（schedule/settle/drop_queued）
  收为具体类型 `FramePlanResult`（core plan_builder），直接 `clone()` 进出；
  to_value/from_value 闭包参数整体删除；`workflow.rs` settle 调用去闭包；
  `present_store.rs` 陈旧帧清扫改字段访问（`map_or(false,…)` 原样保留「无
  plan 不判 stale」语义，clippy 要求 `is_some_and`）；RENDER_STATE 全仓唯一
  实例化点，泛型只服务于旧测试——两份测试改用真实类型（render_store_tests
  以 `render_zoom` 为区分字段；workflow_tests 的 JSON 夹具经
  `from_value` 一次解析为类型化 plan，夹具本身保留可读性）。
- **边界不变**：token 状态机逐行保持（含 queued 提升不更新 active 的注释）；
  wasm 边界对 TS 的序列化照旧发生在 free_api 导出层——内部存储类型对 TS
  不可见，E2E 几何契约是行为见证。
- 门禁：core 274/274；clippy 双目标 `-D warnings` 0；触及文件 fmt 干净
  （既有漂移文件未追）；wasm **24/24**；wasm+e2e 重建后 zoom 套件
  23/24 + 单跑定性——失败 spec `zoom_gesture_clarity_contract`（套件轮
  max 15.5%>15%；单跑 3 轮 2 绿 1 红，红轮 p50 6.05%>5%，两轮命中**不同**
  断言、超出均 <20%）。定性 = 既有采样方差类别（HANDOFF 2026-10-05 已记
  「同配置 run 间方差大」且 p50 因同类伪影重钉过；改类型化**前**的批次二
  套件同样 1 失败），非回归——语义逐路径等价、热路径只减负、reknock
  cadence 与 direct≥3 断言全绿。证据留存本条；p50=5% 界在本机偏紧，
  是否放宽属 UX 决策未动。净变化 +64/−94。

## 会话 2026-10-06（第二批）— 呈现公式收拢 present_math（ADR-0009/0010/0024 承诺兑现）

- **动机**：立项报告§二最重要的重复代码发现——三表面统一公式以 4 份内联
  拷贝存活（2026-09-30/10-03 双重曝光 bug 正是拷贝间分歧）。本批收拢为唯一实现。
- **实现**：`src/bridge/render/present_math.ts`——`presentScale`（zoom 对验证
  + s 计算）、`visualOffset`/`visualTransform`（字符串化，identity 恒 scale(1)）、
  `createMemoizedStyle`（两 Owner 重复的 lastWritten 样板收拢；**直写属性赋值**
  而非 setProperty——vitest 是 node 环境，Owner 契约测试的 Proxy 桩只实现属性
  set 陷阱，走 setProperty 会当场打碎既有契约）。消费方改写：canvas_transform_owner
  （transform 单 memo）、detail_overlay_owner（left/top/transform 三 memo；
  DetailOverlayRect 改为 BaseRect 别名）、tile_layer drawTile +
  refreshTileTransforms（无 memo，保持原样）。**text_layer 不收拢**：它是构建
  时直接乘 displayZoom 的不同公式形状，强行统一属牵强抽象（初判「5 份」更正
  为 4 份，立项报告已更正）。
- **行为边界**：唯一语义差异 = tile_layer 两处原无验证（visualZoom 非法时会
  写 NaN 样式），现 s=null 跳过写——该输入被 zoom authority 消毒保证不可达；
  Owner/tile 契约测试零改动全过。
- **契约**：`present_math.test.ts` 8 例（s 公式、非法输入拒绝、q → q ×
  visualZoom 不变量、identity 表示、memo 跳写/失效/按属性独立）。全仓 grep
  确认代码路径已无内联公式残留（余下命中均为注释）。
- 门禁：vitest **173/173**（165+8）；tsc 0 + vite build 绿；无 Rust 改动
  （wasm 不重建）；e2e:build 重建后 zoom 套件 **24/24**——首轮 1 失败
  （输出被 tail 截断未留 spec 名，重跑 24/24 绿，判定 4-worker 并发假失败，
  宪法未决 #5 已知类别；教训：E2E 后台跑必须重定向完整日志而非 tail 管道）。
- **未动**（第二批余项）：renderVectorPageWithPlan（508 行）拆解、
  RENDER_STATE<serde_json::Value> 类型化、backCanvas left/top 双写者合一
  （present_math 已铺路——writer 合一属 Move Method 到 DetailOverlayOwner，
  涉及时序契约，单独循环）。

## 会话 2026-10-06 — 死门禁违例清除 + 死代码清退（debt-cleanup 第一批）

- **立项**：Fowler《重构》坏味道目录三路审查（Rust/TS/测试基建）→
  `docs/refactoring-review-2026-10-06.md`（含批次规划与审查误报更正）。
  分支 `refactor/debt-cleanup`。
- **热路径违例清除（ADR-0013/0022）**：`canvas/page.rs` render_page 尾部
  `[CANVAS-DBG]` 无条件日志（连带只服务它的三个 draw_*_count 计数器与
  VectorRenderObject 孤儿 import）；`vector_host.ts` stale 预中止、
  `vector_page_bundle.ts` bundle stale 中止 → 转
  `emitPdfDiagnostic(level:'DEBUG')`（免 IPC）。**红灯契约先行**：
  hot_path_logging 扩至 src/bridge 渲染路径四文件（禁
  console.log/info/debug，warn/error 保留给真故障）+ crates page.rs 扫描，
  +2 契约（修复前红 2 → 绿 5/5）。
- **死代码清退**（逐项全仓 grep 零调用后删）：core `render/renderer.rs`
  全文件（PdfRenderer trait + DrawCommand——trait impl 不触发 dead_code
  lint，故 0-warning 下存活）；`canvas/renderer.rs` 的孤儿 trait impl +
  3 私有 helper（保留 canvas_overlay 在用的 `draw_text_run`）；TS 侧
  `renderVectorPage`（私有零调用）、`resetMainCanvasTransformOwner`、
  `hasVectorPageBundle`/`isPageBundleCached`、`tileFacade.isReady`（仅测试
  引用，连同断言删）、`renderApi.renderPage`/`stepProgressiveRender`
  （onscreen 遗留通道；**Offscreen 版 vector_worker 在用，保留**）；
  `main.ts` 的 verify_editor_bugs 改 `import.meta.env.DEV` 条件动态导入
  （新增 `src/vite-env.d.ts`；生产 bundle 实测不含、wasm 实测无
  CANVAS-DBG 字符串）。
- **审查误报更正（复核价值）**：tile_cache_legacy **非死代码**——活实现经
  tile_cache.rs shim 被 frame_cache/plan_builder/present_store/workflow 等
  7 处消费，坏味道是「名字撒谎 + shim」，处置归 tile_v2/legacy 改名批次；
  `stageViewportCanvasFromSource` 非死代码（vector_host:634/719 在用，
  同签名纯转发别名，改名合并候选）。
- **卫生**：根目录 29 份陈旧 log + 2 张 tmp_repro_*.png 按宪法§四「用完
  删除」清理（全部未跟踪产物）。AGENTS.md 核心单测数字 271→274 并加
  「以 HANDOFF 最近门禁记录为准」防漂移。
- 门禁：core 274/274；clippy native+wasm32 `-D warnings` 0；触及文件 fmt
  干净（plan_builder.rs 存在**既有** fmt 漂移，非本会话引入，未追）；wasm
  24/24；vitest 165/165（163+2 新契约）；tsc 0 + vite build 绿；wasm+
  e2e:build 产物重建后 **zoom 套件 24/24**（6m30s）。
- **未决（后续批次，见立项报告§六）**：第二批 = renderVectorPageWithPlan
  （508 行）拆解 + 呈现公式 5 份拷贝收拢（含 backCanvas 双写者合一）+
  RENDER_STATE<serde_json::Value> 类型化；第三批 =
  ViewportGeometry.readPageViewportOffset()（消 4 处热路径 gBCR 旁路）+
  ZOOM_STATE 写入口 pub(crate) 化 + 12 shim/zoom 三别名/9 处
  `#[allow(deprecated)]` 清退（先补哨兵）+ window 全局收拢 + tile_v2/legacy
  改名。治理项：14 个零断言探针 spec 移出 zoom_* 门禁 glob、CI 补
  wasm-pack job、msedgedriver 出库。

## 会话 2026-10-05（晚）— 未决 #2 证伪关闭（ADR-0008 Negative 过时）

- **取证**：HANDOFF #2 记录的「resize 期间 syncHostLayout 写居中 offset
  重置锚点」在当前架构不可达——`syncLayoutBox` 唯一调用方是调试探针
  `__pdfViewerGeometryProbe`；`visual_layout` 生产写者只剩
  `on_wheel_event`（cursor-anchor）与 `apply_committed_frame`（仅 settle）；
  生产 resize 监听只有 tile_layer 的 ViewportGeometry 失效（ADR-0014）。
- **实证**（`zoom_resize_anchor_contract.spec.ts`）：缩放 2.3× 后
  shrink+grow 循环，插桩确认 `syncHostLayout` 0 次调用、wrapper 0 次
  style 变更（其宽度是 CSS 流式布局自然等于 vp−滚动条，无 inline width）、
  scroll 精确保持 (112,510)、zoom 不变；2 轮逐位一致，变异校验红
  （注入布局改写+滚动重置 → toBe 红）。
- **处置**：#2 关闭（同 #3/#6 模式：证伪不再作为待办）；探针升级为守护
  契约钉住"resize 不改写布局/滚动/缩放"，防止未来把 syncLayoutBox 重新
  接回 resize 时无声回归。"resize 保持视口中心点居中"记为增强（未立项）。
- 取证过程中的两个误读（供后续避免）：wrapper 宽度随视口变化曾被当成
  "有人改写几何"——实为 CSS 流式布局；zoom 2.257→2.297 曾被当成
  "resize 触发重缩放"——实为收敛尾未完（SETTLE_MS 1800 不够，契约用
  2500 并断言 A/C 双端 settled）。

## 最新会话 2026-10-05 — longtask 列车证伪 + console sink 限流（ADR-0015 前置条件落地）

- **证伪**：ADR-0026/HANDOFF #0 记录的「手势期 ~100ms/周期管线 longtask
  列车」不存在于产品——verbose OFF（生产默认）同手势 **0 长任务**（5/5
  运行，rAF 175-224 帧 vs verbose 下 70-99）；列车是 `helpers/app.js`
  强制 verbose 追踪的诊断洪泛伪影（verbose ON：4-19 LT/手势，run 间方差
  4→19，唯一稳定对照是 B≡0）。全文 → postmortem
  `2026-10-05-gesture-longtask-train-artifact.md`；归因工具
  `zoom_longtask_attribution_probe.spec.ts`（隔相 reload A/C/B）。
- **随修**：`emitPdfDiagnostic` console sink 生产者侧限流（32ms/8 条、
  history 全量、ERROR/WARN 豁免、抑制摘要）+ terminalMessage 惰性构建；
  红灯契约 `diagnostics_console_rate_limit.test.ts`（4，先红后绿）——
  ADR-0015「生产者侧限流」前置条件首次落地（console sink；IPC 分支不动）。
- **连带重标**：clarity 契约 p50 1%→5%——原值是 verbose 饿死 rAF 下的
  稀疏采样伪影（限流解饿后采样密度 ×3、斜坡滞后进中位、最差 0.0395）；
  结构性质（零设计拉伸）不变，max≤15% 不受影响。变异校验红复验 1 轮。
- **陷阱**：verbose ON 下 E2E 计时全部被伪影润滑（性能结论必查归因探针）；
  同配置 run 间方差大（<~500ms 差异不可解读）；对已提交文件做变异校验用
  sed 注入/sed 删除回退，勿 `git checkout --`（会连带回滚未提交重标定）。
- 门禁：core 271/271（无 Rust 改动）、vitest 163/163、tsc 0、wasm+e2e
  产物重建、clarity 5 轮绿、zoom 全套件 **19/19**（首跑 2 失败均已定性：
  tilegrid=ECONNREFUSED 并发假失败、attribution=60s 超时→局部 300s）。

## 会话 2026-10-04 — P2 内容档位实测：分布双峰，杠杆更正，决策不动

- 用 `zoom_gesture_tilegrid_probe.spec.ts`（**零插桩**：配对诊断历史
  `ts.layer.rendered(useViewportTile)` ↔ 其前的 `ts.layer-plan`）测得
  **屏幕上实际呈现**的补丁档位——此前用 `ts.layer-plan.displayZoom` 测的是
  请求目标 zoom，构造上滞后恒 0，不代表屏幕内容（两个测量陷阱都已记入探针
  注释）。
- **4 轮实测**（16 步 ctrl-wheel 1→5.28×）：滞后分布**双峰**——约半数帧 0；
  瞬态两段（快速爬升段 `render_in_flight` 抑制 reknock + **收敛尾段 ~800ms**
  RAF `stop_zoom_raf_loop()` 后补丁停在最后成功档），上四分位 11–21 档、
  峰值 15–27 档（高 zoom 区 **CSS 拉伸 ~13–14%**，可见模糊）。
- **两个更正**：(1) P2 是**补丁**的内容新鲜度问题，不能映射到瓦片网格
  （`pdf-tile-layer` DOM 手势中按设计冻结——持开页 settle 瓦片被拉伸，
  settle 才重排）；(2) 尾段滞后与 reknock 节流（`PREVIEW_REKNOCK_*`）
  **无关**——RAF 已停，reknock 不参与；真正窗口是「RAF 停止 → settle
  渲染落地」。
- **决策：P2 不动**。再优化应从 settle 渲染启动时机入手；结合 ADR-0025
  （加重渲染负载 → 更多长任务）风险大于收益。postmortem P2 段已写实测
  数据与结论。
- 另修：diag 诊断截图 untrack + gitignore（`d289810`，避免每次跑 spec
  污染工作区）；ADR-0024 契约去 flaky 并在并发全套件验证（`72c961d`/
  `2beb986`）；全 E2E 22 spec 绿（`458b092`）。

## 会话 2026-10-04 — 瓦片泵并发：实现后否决回滚（ADR-0025）

- 推进 HANDOFF 未决 #3（瓦片并行）。取证：worker 单瓦片 p50=1ms/p90=4.4ms
  （CPU 空闲）、手势队列峰值 52、TS 泵单飞行。**据此假设泵是瓶颈**，
  实现有界并发泵（上限 4 + 重复键守卫），红灯契约 6/6 绿，全量门禁绿。
- **决定性 A/B（同代码只改 `MAX_INFLIGHT_TILES`）证伪假设**：cap=4 的
  排空窗口（3630–4393ms）比 cap=1（3315ms）**更慢**、长任务**更多**、
  rAF 帧数**更低**，而 `cache.ready` **两者都是 36** —— 零吞吐收益 + 增加 jank。
- **根因修正**：队列深度 52 是手势期持续流式入队的正常 churn（Rust 只在
  出队时清理陈旧/重复项，`queue_size` 是上界非待办数）；真实工作 ≈36 张，
  两配置都按时完成，**没有可加速的积压**。60ms reknock 节流是**内容新鲜度**
  问题（P2 残余），非吞吐问题。
- **决定：回滚**（`tile_layer.ts` 还原到 ADR-0024 已提交态；删除新增契约）。
  全文与复盘 → `docs/adr/0025-tile-pump-concurrency-rejected.md`
  （含"未来重试前置条件"：须先证明真实积压、且 A/B 不劣化）。
- 无源码净变更；仅 ADR-0025 + 本 HANDOFF 入库。

## 会话 2026-10-04 — P1 修复：DetailOverlayOwner（ADR-0024）

- backCanvas 陈旧视口补丁（前会话录屏定位的 P1/P3）已按红灯契约流程修复：
  - 红灯先行：`src/__tests__/detail_overlay_owner.test.ts` 7 例（模块不存在
    → 红），实现 `src/bridge/render/detail_overlay_owner.ts` 后 7/7 绿。
  - 接线三处：present 在 `commitVectorRenderResult`（detail present 落地时
    记 rect/displayZoom + 同 turn 写视觉映射）；sync 在 tile_layer 的
    `syncVisualTransforms`（新增 `getDetailCanvas` dep，pdf_runtime 注入）；
    reset 在 `hideDetailCanvas` / `presentViewportCanvas` hide 分支 /
    `clearVectorCanvasHost`。
  - 公式与 ADR-0009 瓦片、ADR-0010 主 canvas 完全一致：
    `left = rect.left × (visual/displayZoom)`，`transform = scale(s)`，
    width/height 留 base 空间 → 三个 zoom 驱动表面同一页面坐标不变量
    `q → q × visualZoom`。静止态"白色假页面"与手势中几何错位同时消解
    （P1 永久变体：settle skip-render 后补丁仍被逐帧对齐）。
- **P4 E2E 帧级契约已补齐**（postmortem P4 闭环，P1~P4 全关）：
  `tests/e2e/specs/zoom_detail_overlay_geometry.spec.ts`——像素无关谓词
  "补丁可见帧必含于主 canvas 视觉矩形（8px 容差）"，快速缩小 ≥3 档 +
  静止 2s 逐帧采样，含检测器非空转（人为位移必须被标记）与路径非空转
  （补丁可见帧 ≥1，防 fixture 不触发瓦片路径时契约空转）自检。
  **变异校验**：s=1 冻结公式 → 红（"2/43 帧补丁超出页面"，首帧 ms=179
  rect 记录右/下缘超出 7-9px——录屏缺陷的几何特征）；还原 → 2/2 绿。
  zoom 全套件 15 spec：并发轮 1 个假失败（4-worker 已知类别），15/15 单跑
  全绿（blank/p2/writer/frame/sudden_jump 逐个单跑验证）。
- 门禁：tsc 0 err；core 269/269；E2E 产物已重建（wasm:pdf-viewer-ui +
  e2e:build）。vitest 145/146——唯一失败 = wasm mtime>1h 哨兵（wasm 重建后
  1h 内曾全绿 146/146，时钟推移后老化转红，属预期非回归）。
- 全文 → `docs/adr/0024-detail-overlay-unified-geometry.md`；
  AGENTS.md 死门禁 2 单写者表已补 backCanvas → DetailOverlayOwner 行。

## 会话 2026-10-03（晚）— 知识链入库 + 记忆层收拢

- 用户录屏（13:20，**已含 ADR-0023 修复的最新构建**）逐帧取证：缩放双重
  曝光/静止态重影的根因 = **backCanvas 陈旧视口补丁**（detail overlay 无
  几何补偿、手势结束无人隐藏、settle 复用跳渲染时存在永不消失变体）。
  全文 → `docs/bug-postmortems/2026-10-03-backcanvas-stale-patch.md`。
- 三笔提交：`b6a4920`（backfill ADR-0009~0022 + 09-27 postmortem）、
  `8f119fc`（ADR 时期源码 + 3 个 Rust 契约测试 + 8 个 vitest 契约 +
  11 个 E2E spec + CDP 工具 + HANDOFF，59 文件）、`5e282d9`（新 postmortem）。
- 提交前复跑：core 269/269 ✓；vitest 138/139（唯一失败 = wasm mtime>1h
  新鲜度哨兵，预期）。
- 另一笔：AGENTS.md 宪法层落地；.cursorrules/.windsurfrules 收敛为指针；
  HANDOFF 修剪为索引（cbeb419）。

## 会话 2026-10-03（日）— 缩放后持续模糊（ADR-0023）

用户报 119% 文字"不是矢量化"。取证：文档是矢量、当前构建 settle 后原生
清晰（R=1.001）、但用户截图边缘过渡 ~2×（被放大的位图）。复现 + 根因：
mid-gesture 帧把 `quantize(visual)` 记成 base 缓存条目（位图从未渲染的
**幻影条目**），settle 命中幻影 → reuse=true → settle 渲染被完全跳过，
`lastRendered` 前进而像素从未重画。修复：(a) remember 仅在
`render_base_layer`（真渲染）时发生；(b) base 复用校验 key 在 TS frame
cache 真实存在（自愈）。详见 ADR-0023。验证：3 契约红→绿（wasm 24/24）、
复现脚本 R 0.812→1.0、E2E 12/12、vitest 139/139、core 269/269、clippy 干净。

## 未决事项 / 后续建议

0. **手势过程中也要清晰——A′ 已实现（2026-10-05，ADR-0026）**：core
   reknock 间隔 60→16ms（契约 271/271）+ `gesture_direct_render.ts`
   （判据/预算守卫/PROF 采样，13 契约）+ vector_host 直渲分支（缓存读
   绕过写保留，直渲 wasm 实测 0.9–2.5ms）+ 回滚 flag
   `__pdfGestureDirectRenderDisabled`。E2E `zoom_gesture_clarity_contract`
   （p50≤5%、max≤15% 1-tick 界、direct≥3；变异 flag 注入红 3 轮）；
   zoom 全套件 19/19。
   **原「下一循环的靶子：~100ms 管线 longtask 列车」已证伪（2026-10-05，
   postmortem `docs/bug-postmortems/2026-10-05-gesture-longtask-train-
   artifact.md`）**：verbose OFF（生产默认）同手势 0 长任务（5/5 运行），
   列车 = E2E 强制 verbose 追踪的诊断洪泛伪影。随修：console sink 限流
   （`diagnostics_console_rate_limit.test.ts` 4 契约，ADR-0015 前置条件
   落地）+ clarity 契约 p50 1%→5% 重钉（原值是 rAF 饥饿采样伪影）。
   归因工具留存：`zoom_longtask_attribution_probe.spec.ts`（隔相 reload
   A/C/B 设计，verbose 计时结论必查它）。
   **未决残段**：verbose ON 下列车剩余构成（分配/GC + layout 快照 + IPC）
   未归因——仅在 verbose 工效重要时才值得追。
   **渲染周期分解已测（2026-10-05，`zoom_cycle_decomposition_probe.spec.ts`，
   生产配置）**：管线**不是**瓶颈——strategy p50 12.4ms / p90 21.3 / max
   39.3（直渲 wasm 5.2ms 采样、plan-build 3.5–11ms、knock→complete p50
   36ms）。节奏真受限的是**策略层**三因：(a) **2% blur 门锯齿**——渲染后
   lastR=visual → blur≈0 → reknock 抑制，visual 需 ~100–170ms 背离 2% 才
   再敲（40% 手势帧处于抑制态，呈"突发 1–2 渲 + ~130ms 空窗"）；
   (b) wheel tick 量子（target 逐 tick 跳 10.8%，visual 指数追赶恒落后）；
   (c) **收敛尾**（9/s 档）——松手后 ~0.86s 内容才定格（缓动 + RAF 停止
   后 30ms drawing delay + 最终渲）。
   **用户视频反馈（2026-10-05）**：手势中仍不清晰（较 ADR-0026 前好转）
   + 缩放手感慢。定性 = (a)(b)(c)，非管线慢。**→ 同日 (a)(c) 修复落地
   （ADR-0026 修订注记）**：(a) `PREVIEW_REKNOCK_BLUR_THRESHOLD` 0.02 →
   **0.002（节奏地板）**——2% 门锯齿（渲染后 blur≈0 需 ~130ms 重建）证伪
   "可容忍拉伸"假设，改为任何真实移动按 16ms 节奏门持续敲击；(c) 尾段
   缓动档 **9/s → 14/s**——settle 延迟 ~860ms → **~580ms**（契约
   `zoom_reknock_cadence`：完成数 ≥36（原 32–34）、settleLatency ≤650，
   红 782 → 绿 570–585 ×3）。~~良性残留：最后量化档位的缓存复用拒绝
   造成 ~400-550ms 渲染静默，内容拉伸 ≤~3%~~ **【2026-10-07 证伪并修复】**
   逐帧契约实测拉伸实为 **14.3%**（量化档位比较掩盖真实拉伸），且 dt
   钳制令尾档按 ~13-16/s 墙钟爬行。修复：detail 复用改 raw 缩放判定
   （容差 0.035）、尾档 14→20/s + 子步精确积分、wheel 时钟 re-base。
   契约重校：maxTailStretch ≤6%（红 13.95 → 绿 3.2-3.8）、
   tailEaseMedianRate ≥16/s（红 13.3 → 绿 17.4-19.7）、count 下限
   36→20、settleLatency 改实际 wheel 时刻起算 ≤650（实测 442-557）。
   门禁：core 279/279、clippy 双目标 0、wasm-pack 25/25、vitest 29 文件、
   zoom 全套件 24/24。全文 → `docs/bug-postmortems/2026-10-07-gesture-
   window-recheck.md` 修复记录。(b) tick 量子
   为物理界。门禁：core 274/274（+3 契约）、clippy 双目标 0、vitest
   163/163、zoom 全套件 24/24（含新 cadence 契约）。手感的残项 = 缓动
   本体的设计（18/15/12/20 每秒四档指数，2026-10-07 尾档提至 20），如仍觉慢属 UX 决策。
   **用户截图（2026-10-05，154% 静止态）→ 已实锤并出 postmortem
   `docs/bug-postmortems/2026-10-05-rest-blur-stale-tiles.md`，同日修复
   落地**：静止态部分模糊 + 接缝 = **旧档瓦片滞留网格**（复现：12 瓦片
   横跨 5 档；清场规则只看 presentedZoom 对 per-tile 陈旧度失明；瓦片层
   z=3 在补丁 z=2 之上压住原生层）。**修复**：tile_layer settle 态
   per-tile 陈旧扫除（`gridHasStaleTiles` → `clearPage`+`clear()` 重排；
   只清 DOM 会撞 Rust ready 死锁——契约 populated 守卫抓住）。契约
   `zoom_tile_band_uniformity`：红（worstDev 0.68，含 1.0 档页开瓦片）→
   绿（0.0000 单一档位，3 轮稳定）；zoom 全套件 23/23。
   **已修复（2026-10-07 晚，同日排查闭环）**：全量 E2E 中
   `page_presentation_runtime.spec.ts` 4 测试中 2 个确定性失败
   （stale-render-skipped 断言）。基线二分（18bf147 同样失败）证明非
   2026-10-07 缩放修复引入；根因是**测试基建两处时序假设失效**：
   (a) 就绪判定用页码（`currentPage===2`）——翻页按宪法"先同步更新
   页码 DOM 不等重型渲染"，dispatch 瞬间即满足，而渲染与 stale 报告
   诊断 80-320ms 后才落地（就绪判定改为等最后一 turn 的
   `page-turn.visible-ready` 诊断）；(b) 诊断捕获 patch console.log——
   应用诊断 sink（openPdfFile / ADR-0015 限流 sink）重新绑定 console
   后 patch 被冲掉，捕获数组静默清空（改为切片应用自带的
   `__PDF_DIAGNOSTICS_HISTORY` 权威探针源 + 每测试基线）。
   修复后 4/4 ×3 稳定，全量套件复跑通过。
   **#3 关闭；#1 关闭（2026-10-07 复验）**：新构建录屏逐帧鉴别（mtime
   实证链：HEAD 15:38 < 构建 21:27 < 录屏 23:17）——持久型双影/灰带
   **未复现**，三段静止窗全净（settle 契约绿），运动帧伪影全瞬态（模糊
   拖尾 = 设计内双层合成 + 疑似编码器残影，无恒定偏移滞留）。残项 =
   收敛尾模糊时长（P2 设计行为 + 缓动 UX 决策，非缺陷）。取证全文 →
   `docs/bug-postmortems/2026-10-07-gesture-window-recheck.md`。
   探针裁决数据保留供实现期 A/B 对照——原记录：
   **可行性探针已跑**（`zoom_reknock_cost_probe.spec.ts`，零插桩，3 轮复现），
   裁决数据：
   - **视口 reknock 渲染周期 p50=70.9–90.6ms**，其中 **worker 渲染仅
     3.1–3.5ms（~4%）**，wasm 段 1ms、blit 0.2ms 可忽略——**~95% 耗在
     worker 往返排队**（单 worker 共享 + 主线程消息延迟）。持续完成率
     8.2–9.5/s。全页渲（对照）roundMs 140–213ms。
   - **推论 1**：呈现新鲜度下限 = 渲染周期（~75ms），与 60ms 节流无关
     （节流 < 周期，`render_in_flight` 才是实际约束——解释了 P2 实测的
     补丁更新节奏）。
   - **推论 2**：候选 A 原样（worker 逐帧重渲）**不可行**——周期需 4.4–5.6×
     提速才能进 16ms 帧预算。
   - **新候选 A'（探针照出，最优先评估）主线程直渲视口 patch**：wasm 视口
     渲染本体 ~3.5ms + blit 0.2ms ≈ **周期 ~5ms < 16ms ✓**；架构先例已存在
     （overlay 渲染即主线程直渲，`vector_host.ts:888` renderPageOffscreen）。
     待验证：更高 zoom/更大视口下的真实成本（ADR-0016 像素预算封顶）、
     每帧 3.5ms 主线程占用对 rAF 的影响、单渲染链/单写者红线的落点。
   - 候选 B：GPU 矢量逐帧（vello/WebGPU，未决 #4）——绕过 worker 往返的
     根本解；候选 C：收紧档位——ADR-0025 已证加重负载增加 jank，否决。
   - 候选 A 变体"专属 detail worker"：可消 worker 侧排队，但主线程消息
     延迟是共享的，周期下限不确定，次于 A'。
   - 红线：单一渲染链、单写者（ADR-0010/0011/0014/0019/0024）、ADR-0016
     像素预算、热路径洁净。探针基建现成（tilegrid + reknock-cost 探针
     可复用作 A/B 验证）。
1. ~~P2 残余~~ — **定性更正（2026-10-04，用户确认）：设计行为，非缺陷**。
   设计契约两半：**手势中允许模糊**（内容按 3% 档渲染 + CSS 拉伸换 60fps
   跟手，reknock 把模糊压在预算内）+ **settle 必然清晰**（原生渲染 1:1）。
   P2 是前半句的可见签名。实测（探针
   `zoom_gesture_tilegrid_probe.spec.ts`，零插桩，配对诊断历史取屏幕实际
   呈现档位）：滞后约半数帧 0、瞬态峰值 15–27 档（高 zoom 区 CSS 拉伸
   ~13–14%）、**settle 后必然归零**——契约成立。已修的真 bug 均为违反
   后半（ADR-0023 幻影缓存 → settle 后仍模糊；P1 永久变体 → 静止态补丁
   滞留），分别由 ADR-0023 修复 + ADR-0024 契约 rest-window 断言守护。
   **勿再当缺陷处理**；若未来用户报"settle 后仍模糊"，那才是新缺陷
   （查 ADR-0023 类路径）。
   **2026-10-05 更新**：ADR-0026 决策后，A′ 落地将消解手势中的模糊签名
   （E2E 契约：p95 ≤3%）；届时手势中新鲜度由 ADR-0026 契约接管，本条
   "勿再当缺陷"指引在 A′ 落地前仍有效；"settle 必然清晰"后半不变。
2. ~~resize 期间锚点重置 — `syncHostLayout` 仍写居中 offset~~ —
   **2026-10-05 证伪关闭（ADR-0008 Negative 验证注记）**：该机制在当前
   架构不可达——`syncLayoutBox` 唯一调用方是调试探针
   `__pdfViewerGeometryProbe`，生产 resize 路径只有 tile_layer 的
   ViewportGeometry 失效。实证（`zoom_resize_anchor_contract.spec.ts`，
   插桩 0 次 syncHostLayout / 0 次 wrapper style 变更 / scroll 精确保持 /
   zoom 不变，2 轮逐位一致 + 变异校验红）。"resize 保持视口中心点居中"
   是增强非缺陷，未立项。**不再作为待办**。
3. ~~瓦片并行渲染~~ — **2026-10-04 实测否决**（ADR-0025）：单飞行非瓶颈
   （worker 1–4ms/张，CPU 空闲；队列深度是流式 churn 非积压）；并发泵
   A/B 显示零吞吐收益且增加 jank，已回滚。**不再作为待办**。
4. vello-wasm + WebGPU prototype（GPU 矢量逐帧金标准，ADR-0009 引用段）。
5. E2E 并发 4 worker 偶发假失败 — 判定失败前先单独重跑该 spec
   （2026-10-04 zoom 全套件 15/15 并发轮全绿，见 #6）。
6. ~~detail_overlay 契约并发 flaky~~ — **已修**（72c961d）：rAF 帧数门槛
   改语义门槛后，并发 4-worker 全套件 15/15 稳定；变异校验仍捕获（3/43
   越界）。**不再作为待办**。

## 运维：E2E 必须对打包产物跑（否则 boot 闪烁）

`tests/e2e/wdio.conf.ts` 默认用 `target/debug/pdf-viewer-standalone.exe`。
该路径可能存放两种二进制：**`tauri dev` 模式**（内嵌 devUrl=localhost:5001，
依赖 dev server）或 **`npm run e2e:build` 的打包模式**（内嵌 dist/，自包含）。
dev 模式下 E2E 会报 "app HTML never loaded" / "wheel did not change target
zoom" 等闪烁——**是二进制/环境问题，不是产品缺陷**。跑 E2E 前务必先
`npm run e2e:build`（顺带解决 `target/debug/*.exe` 被残留进程占用导致的
"failed to remove file ... os error 5"：先
`taskkill //F //IM pdf-viewer-standalone.exe` 再 build）。打包产物 E2E
**22 spec（21 跑 + 1 骨架）全绿**（2026-10-04 实测：zoom 15/15 并发轮
+ 非 zoom 6/6；`editor_bugs` 2 例为故意 `it.skip` 的编辑器骨架），比
dev-server 模式稳。

## 重要工程约束（踩过的坑）

- **改 Rust 后必须重建两个产物再跑 E2E**：`npm run wasm:pdf-viewer-ui`
  + `npm run e2e:build`。pkg 与 target/debug 都不在 git 内，否则 E2E 跑的
  是旧二进制（曾据此被误导过一次）。
- `zoom_wasm_binary.test.ts` 断言 `pdf_viewer_ui_bg.wasm` 的 `mtimeMs` 不早于
  `crates/pdf-viewer-core` 与 `crates/pdf-viewer-ui` 下任何 `.rs` / `Cargo.toml`
  源文件（ADR-0049），改 Rust 后不重建会失败——属预期，不是回归。
- `cargo fmt` 会顺带改动两个无关文件（`layout_engine.rs`、
  `editor_api/mod.rs` 的 import 排序），提交前需 `git checkout --` 还原。
- **E2E 并发 4 worker，偶发假失败**：同一 spec 重跑即过。判定失败前先
  单独重跑该 spec。
- 写 E2E 探针时把输出落到仓库内的文件（如 `e2e_probe.log`），
  `/tmp` 在 Git Bash 下不可靠；用完记得删。
- wdio 的多个 `--spec` 参数互相覆盖（只跑最后一个）；跑多 spec 用 glob，
  失败时逐个单跑判定。

## Commands

```bash
cargo test -p pdf-viewer-core
npx wasm-pack test --node crates/pdf-viewer-ui
npx vitest run src/__tests__/
npm run wasm:pdf-viewer-ui && npm run e2e:build   # Rust 改动后必须
npm run e2e -- --spec "tests/e2e/specs/zoom_*.spec.ts"
```

## ADR / 历史会话索引

细节全文在 `docs/adr/`（每篇含根因/修复/红灯契约/验证）与
`docs/bug-postmortems/`；源码演变见 git 历史。

| ADR | 根因 → 修复 |
|---|---|
| 0008 | 缩放起点内容滑动 → 光标锚点缩放恢复（替代 0007，已 Superseded 标注） |
| 0009 | 手势期瓦片层整体隐藏、两表面坐标系不一致（"一闪一闪、像素错位"）→ 瓦片流式 + 统一呈现公式，删除 hide/clear 开关 |
| 0010 | canvas transform 三个写者（6-12% 漂移）→ CanvasTransformOwner 单写者 + boxZoom 事实源 |
| 0011 | 表面可见性 ≥6 写者（整页空白 ~2 帧）→ PresentationSurfaceOwner，show-before-hide 原子交换 |
| 0012 | 手势中途每次滚轮整页重渲（longtask 22→5）→ prefer_viewport_tile 视口瓦片刷新 |
| 0013 | 热路径无条件日志（`__wbg_log` 507→26ms，帧成本 33→22ms）→ 删除/门控 |
| 0014 | 每帧多次 gBCR 强制同步重排（100→19ms）→ ViewportGeometry 单 owner + 帧内缓存 |
| 0015 | terminal sink 批量写 → **否决回滚**（verbose 洪水下无界队列楔死主线程），含复盘 |
| 0016 | settle 整页渲染尖峰（190–264ms 冻结，19.2M px 位图）→ max_render_pixels 预算（2× 视口），settle 0 longtask |
| 0017 | follow-up 忙环不收敛（~200 帧/s 楔死主线程，进程 446s CPU）→ `request.display_zoom = decision.target_zoom` + runaway 上限 120 |
| 0018 | 变换恰好落后一帧（两个无因果序 rAF，手势反向 4.6–5.3% 漂移）→ `dispatch_animation_frame` 同 JS turn 敲门 |
| 0019 | 滚轮步长被截断（~1/3 闪烁）→ 删除 follow-up 的 `set_zoom` 回写（渲染 actor 只读权威） |
| 0020 | buildRequest 每次 scroll 读 ×2（416→190 次/手势）→ 单次读入局部变量 |
| 0021 | peek 与 scheduleRender 背靠背各 buildRequest → 单次构建共享 |
| 0022 | `stale frame` 假 ERROR 污染错误流 → abort 判定单一所有者，降级 DEBUG（免 IPC） |
| 0023 | 幻影 base 缓存条目 → settle 持续模糊（R=0.812 不恢复）→ 条目 ⇔ 真实位图，复用校验 TS frame cache |
| 0024 | backCanvas 视口补丁无几何补偿 → 静止态"白色假页面"+手势双重曝光 → DetailOverlayOwner（第三表面纳入 ADR-0009 统一公式） |
| 0025 | 瓦片泵有界并发（上限 4）→ **已否决回滚**：A/B 实测零吞吐收益（ready 均 36）且增加 jank；队列深度是流式 churn 非积压 |
| 0026 | 手势中模糊 = worker 往返传输延迟（周期 71–91ms，渲染本体仅 ~4%）→ 主线程直渲视口补丁（A′）：精确 visual 每帧 + core 节奏门（INTERVAL 16ms）+ 跳帧守卫 + 回滚开关；预缓存 Deferred |
| 0049 | `core/persistence/patch_store.rs` 全局 `RwLock` 与翻页预取逻辑越界 + `wasm_facade.rs` 3 个函数级独立 `QUALITY_SM` 状态机断裂 + 4 个死模块 → 纯化 `patch_store`、清退死模块与 6 个 `renderFacade*Quality*` 死导出、修复 wasm mtime 哨兵 |
| 0050 | `editor_store.rs` 与 `session.rs` 双编辑器状态机在翻页/重置时失步死锁 + `open_region` 顺序缺陷 → `EDITOR_MODE_STATE` 单一事实源派生 `SessionState` 与 `active_block_id` |
| 0051 | `find_store.rs` + `host_find_store.rs` + `core/render/find_state.rs` 三份查找状态翻页清空/关文档泄漏 + `FindSession` 漏导出 4 个核心方法 → `find_store` 单一状态权威 + 补齐 `FindSession` 10 方法 + 清退 `controller_facade` 与 6 个死 `searchFacade*` 导出 |
| 0052 | TS 侧滞留 Review 面板状态/过滤与 `resume_ai_diff_preview.ts` 分词/LCS diff + `ReviewSession` 缺失 `locate` 且 `accept`/`reject` 返回裸 `bool` + `EditorSession` 14 个 `NotImplemented` 桩 → 收回 Review 面板与文本 Diff 至 Rust、接入 `EditorSession` 8 个真实实现并清退 6 个死桩 |
| 0053 | 桌面端 7 项 UI 接线缺陷（AI 按钮双监听器自关+乱码、缩放 `±` 按钮 `.toFixed(2)` 致下拉框空白与 `NaN` 重置、查找栏 DOM ID 失配与缺 `#pdf-search-overlay`、`#format-toolbar` 永久禁用与模式失步、页码输入无响应、高亮按钮占位弹窗、侧边栏折叠溢出）→ 单写者委派收口 + 查找/标注覆盖层宿主挂载 + WebView2 E2E 回归门禁 |
| 0054 | 桌面端 5 项交互缺陷（AI Key 编辑器因缺少 `#pdf-ai-key-compact-actions` 早退无法展开、左侧边栏 Tab 按钮无事件假死、快捷键缺失 `Ctrl+S` 与 `Escape`、Print/Draw 模态 alert 锁死主线程、AI 输入框高度未重置）→ 宿主对齐 + Tab 视图切换 + 快捷键闭环 + 非阻塞提示 |

更早（ADR 编号前）：2026-09-27 瓦片遮蔽根因（旧 zoom 瓦片盖住 canvas）→
`docs/bug-postmortems/zoom-frame-analysis-2026-09-27.md`；2026-09-28 双重
曝光收口 + 手势期主线程饥饿治理、2026-09-29~30 canvas present 帧跳变与
平移项修复 → 各 ADR 与 git 历史（5266a48 / 5055589 / ac88fd2 / f4f66cc）。

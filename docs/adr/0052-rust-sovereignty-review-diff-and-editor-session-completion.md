# ADR-0052: 收回 TS 侧 Review 面板状态与文本 Diff 算子至 Rust 并补齐 `EditorSession` 门面

- **Status**: Accepted
- **Date**: 2026-10-29
- **Deciders**: Architecture Deepening Audit (Candidate 4 + TS → Rust Sovereignty)
- **Supersedes / Extends**: ADR-0029 (Unified Session Handle Pattern), ADR-0050 (Editor Single State Authority), ADR-0051 (Find Single State Authority)

## Context

在完成 ADR-0049~0051 收敛 Rust 侧状态权威后，对 TS 桥接层（`src/bridge/`）与 Rust WASM 边界（`crates/pdf-viewer-ui` / `crates/pdf-viewer-core`）复核发现三处违反 `docs/architecture-principles.md` §3 & §5（**TS 只做宿主 DOM 适配，不持有领域状态、不做文本切分与坐标计算**）的遗留分叉：

1. **Review 面板状态、查询过滤、摘要截断与定位逻辑滞留在 TS 侧（且单条 Accept/Reject 与 Locate 契约断裂）**：
   - `src/bridge/review/pdf_review_controller.ts` 在 JS 闭包中维护 `let state: ReviewUiState`（`panelOpen`、`scope`、`query`、`selectedPatchKey`），并在 TS 侧手写 `matchesReviewQuery`、`computeVisibleChanges` 与 `summarizeText`。
   - `src/bridge/review/review_wasm_facade.ts` 的 `locateChange(patchKey)` 调用了 `callRawWasm('locate_review_change', patchKey)`——而 Rust 侧根本不存在该 WASM 导出（`ReviewSession` 缺失 `locate` 方法），导致点击 Locate 按钮恒静默失效。
   - `crates/pdf-viewer-ui/src/review/review_api.rs` 的 `ReviewSession::accept` 与 `ReviewSession::reject` 直接序列化裸 `bool`，而 TS 侧（`review_wasm_facade.ts` 与 `editor_wasm_api.ts`）读取 `result?.changed`，导致单条变更的 Accept/Reject 返回值 `result?.changed` 恒为 `undefined`。
   - `viewer_controller.rs::reset_viewer_runtime` 在每次翻页（`set_page`）时无条件调用 `clear_comment_review_session()`，导致审阅面板在跨页跳转时被意外清空关闭。
2. **Resume AI 文本切分（Tokenizer）与 $O(N \times M)$ LCS Diff 算子写在 TS 侧**：
   - `src/bridge/ai/resume_ai_diff_preview.ts` 在 TS 侧实现了中日韩字素/ASCII 词元正则切分 `tokenizeForDiff`、二维动态规划表 `buildDiffTokens` 以及增删词统计 `countDiffStats`，直接触犯 `docs/architecture-principles.md` §5（"诊断信号：TS 在做坐标计算、字体判断、文本切分"）。
3. **`EditorSession` 残留 14 个 `EditorError::NotImplemented` 桩方法（Candidate 4）**：
   - `crates/pdf-viewer-ui/src/editor/editor_api/session.rs` 中有 14 个 `#[wasm_bindgen]` 方法返回 `EditorError::NotImplemented`。
   - 其中 8 个方法（`clientToPage`、`pageToClient`、`getTextContent`、`copy`、`cut`、`paste`、`exportPatch`、`importPatch`）在 `pdf-viewer-core` 与 `pdf-viewer-ui` 中已有现成底层实现却未接线；另外 6 个自由文本框增删改查桩方法（`addTextBlock`、`deleteTextBlock`、`resizeTextBlock`、`moveTextBlock`、`getTextLines`、`getCharRects`）无任何调用者且无底层 PDF 模型支撑。

## Decision

1. **收回 Review 面板状态、过滤、摘要与定位至 Rust（`ReviewSession`）**：
   - 在 `crates/pdf-viewer-core/src/persistence/review_types.rs` 中定义纯数据模型 `ReviewLocateResult`、`ReviewPanelScope`、`ReviewPanelState`、`ReviewCardView`、`ReviewPanelView`，并实现纯函数 `summarize_review_text`、`matches_review_query` 与 `build_review_panel_view`。
   - 在 `crates/pdf-viewer-ui/src/ui_state_store.rs` 中实现 `locate_review_change(patch_key)`，并将 `accept_review_change` / `reject_review_change` 的返回值修正为结构化 `AcceptReviewChangeResult` / `RejectReviewChangeResult`（含 `changed`、`revision`、`patch_key`）。
   - 在 `crates/pdf-viewer-ui/src/review/review_store.rs` 中维护 `CHANGE_REVIEW_PANEL_STATE`，仅在文档/会话重置（`options.clear_patches || options.reset_editor_mode`）或显式 `clearPanel` 时重置，翻页时保持面板与筛选状态。
   - 在 `crates/pdf-viewer-ui/src/review/review_api.rs` 的 `ReviewSession` 上补齐 `locate`、`readPanelView`、`togglePanel`、`setPanelOpen`、`setScope`、`setQuery`、`selectPatch`、`clearPanel`；移除 `src/bridge/review/pdf_review_controller.ts` 中的 TS 状态与过滤函数。
2. **收回文本切分与 LCS Diff 算子至 `pdf-viewer-core`**：
   - 新增 `crates/pdf-viewer-core/src/text/diff.rs`（导出 `tokenize_for_diff`、`build_diff_tokens`、`count_diff_stats`），并在 `crates/pdf-viewer-ui/src/document/free_api.rs` 暴露 `computeTextDiff` 与 `countTextDiffStats`。
   - `src/bridge/ai/resume_ai_diff_preview.ts` 删除 TS 侧正则分词与 LCS 动态规划表，仅保留基于 Rust WASM 返回结果的 DOM 节点渲染。
3. **补齐 `EditorSession` 真实 Rust 实现并清退全部 `NotImplemented` 桩**：
   - 在 `crates/pdf-viewer-ui/src/editor/editor_api/session.rs` 中接入 `clientToPage`、`pageToClient`、`getTextContent`、`copy`、`cut`、`paste`、`exportPatch`、`importPatch` 的真实 Rust 实现。
   - 从 `session.rs` 与 `src/bridge/editor/api.ts` 中清退 6 个无模型支撑的死桩（`addTextBlock`、`deleteTextBlock`、`resizeTextBlock`、`moveTextBlock`、`getTextLines`、`getCharRects`），并移除 `EditorError`、`DocumentError`、`AnnotationError` 中的 `NotImplemented` 枚举分支。

## Consequences

- **TS 桥接层退回纯 DOM 呈现**：`pdf_review_controller.ts` 与 `resume_ai_diff_preview.ts` 不再持有状态、分词或过滤规则。
- **修复 Review 单条审批与定位失效**：`ReviewSession::accept` / `reject` 返回含 `changed` 的结构化结果，`locate` 真正解析待审补丁所在页与区域。
- **零 `NotImplemented` 伪接口**：`EditorSession` 所有导出方法均为真实 Rust 实现，由 `src/__tests__/rust_sovereignty_and_editor_session_completion.test.ts`（4 项契约断言）与 `src/__tests__/resume_ai_diff_preview.test.ts`（连接真实 WASM 二进制的 8 项单测）持续守护。

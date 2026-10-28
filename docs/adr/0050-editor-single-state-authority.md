# ADR-0050: 收敛编辑器双状态机为单一事实源（`EDITOR_MODE_STATE` 派生 `SessionState`）

## Status

Accepted

## Context

2026-10-28 架构与模块边界深度体检（`D:\tmp\architecture-review-2026-10-28.html`
§Candidate 2）发现 `crates/pdf-viewer-ui/src/editor/` 存在两套重叠且未同步的
`thread_local!` 状态机，违反仓库宪法（`AGENTS.md` §〇.2 单写者铁律）与领域建模
原则（`domain-modeling` / `codebase-design`）：

1. **冗余状态存储引发翻页/重置状态撕裂（State Split-Brain）**：
   - `crates/pdf-viewer-ui/src/editor/session/session.rs` 持有权威状态
     `EDITOR_MODE_STATE: RefCell<EditorModeState>`（含 `text_edit_enabled: bool`、
     `active_paragraph_id: Option<String>`、`live_state: Option<LiveEditorParagraphState>`）。
   - `crates/pdf-viewer-ui/src/editor/editor_store.rs` 另行维护了独立的
     `SESSION_STATE: Cell<SessionState>` 与 `ACTIVE_BLOCK_ID: RefCell<Option<String>>`，
     并提供了 `set_state`、`set_active_block_id`、`transition_to_editing`、
     `transition_to_editing_block`、`transition_to_viewing`、`transition_switch_block`、
     `transition_to_saving`、`transition_save_complete` 等手工双写钩子。
   - **真实缺陷 1（翻页 / 文档重置遗漏同步）**：
     `viewer_controller.rs::reset_viewer_runtime` 在翻页（`set_page`）、切换文档
     （`set_document`）、重置会话（`reset_session`）或重置缩放视图（`reset_zoom_view`）
     时，调用了 `reset_editor_mode()` 或 `close_active_editor()` 更新
     `EDITOR_MODE_STATE`，但**从未更新 `editor_store::SESSION_STATE` 与
     `ACTIVE_BLOCK_ID`**。结果当用户在编辑段落时翻页或重置会话：
     - `EDITOR_MODE_STATE` 已被清空（`active_paragraph_id = None` 或
       `text_edit_enabled = false`）；
     - `editor_store::read_state()` 仍卡在 `SessionState::EditingBlock`，
       `read_active_block_id()` 仍返回上一页的旧段落 ID；
     - 若 `reset_editor_mode: true` 将 `text_edit_enabled` 置为 `false`，后续点击页面
       调用 `EditorSession::begin()` 会因 `SESSION_STATE != Viewing` 被拒绝，而继续调用
       `openBlock()` 又因 `text_edit_enabled == false` 被 `open_paragraph_editor`
       拒绝（`"rejected-text-edit-disabled"`），导致编辑器进入死锁。
   - **真实缺陷 2（`openRegion` 在 `Viewing` 态调用必败）**：
     `EditorSession::open_region` 宣称允许从 `Viewing | Editing | EditingBlock` 调用，
     却在调用 `open_region_editor_tx` **之后**才调用 `set_text_edit_mode(true)`，导致从
     `Viewing` 态进入时 `open_paragraph_editor` 因 `!mode.text_edit_enabled` 永远返回
     `false`（`EditorError::NotFound`）。
2. **与其他四个域状态枚举的设计不一致**：
   - `FindSessionState`（`find_store.rs`）、`ReviewSessionState`（`review_api.rs`）、
     `ViewerSessionState`（`viewer_store.rs`）、`ZoomSessionState`（`zoom_store.rs`）
     均采用**按需从单一事实源派生（`derive()`）**模式，`find_store.rs` 注释明确指出：
     *"Storing a redundant copy would invite drift, so we compute the enum on demand"*。
   - 唯独 `editor_store.rs` 额外存储了冗余副本（其中 `transition_to_saving` /
     `transition_save_complete` / `transition_switch_block` 全仓 0 调用），并在
     `session.rs` 留下了 0 调用的旁路写函数 `set_active_edit_paragraph`。

## Decision

1. **确立 `EDITOR_MODE_STATE` 为编辑器模式与活动段落的唯一事实源（Single Authority）**：
   - 在 `crates/pdf-viewer-ui/src/editor/session/session.rs` 中新增
     `EditorModeState::session_state(&self) -> SessionState` 与
     `pub fn derive_session_state() -> SessionState`：
     - `!text_edit_enabled` → `SessionState::Viewing`
     - `text_edit_enabled && active_paragraph_id.is_some()` → `SessionState::EditingBlock`
     - `text_edit_enabled && active_paragraph_id.is_none()` → `SessionState::Editing`
   - 移除 `session.rs` 中 0 调用的旁路写入口 `set_active_edit_paragraph`。
2. **移除 `editor_store.rs` 中的冗余状态槽与双写钩子**：
   - 删除 `static SESSION_STATE: Cell<SessionState>` 与
     `static ACTIVE_BLOCK_ID: RefCell<Option<String>>`。
   - 删除 `set_state`、`set_active_block_id`、`transition_to_editing`、
     `transition_to_editing_block`、`transition_to_viewing`、`transition_switch_block`、
     `transition_to_saving`、`transition_save_complete`。
   - `editor_store::read_state()` 直接委托 `session::derive_session_state()`；
     `editor_store::read_active_block_id()` 直接委托 `session::active_edit_paragraph_id()`。
3. **在 `EDITOR_MODE_STATE` 释放可变借用后自动触发事件通知**：
   - `reset_editor_mode`、`set_text_edit_enabled`、`open_paragraph_editor`、
     `close_active_editor` 在完成状态写入并释放 `RefMut` 借用后，统一调用
     `editor_store::notify_transition(prev_state, next_state, block_changed)`，确保
     JS 回调（`onStateChange` / `onChange`）内部重入调用 `readSnapshot()` 时绝不触发
     `RefCell` 借用 panic，且翻页/重置时同样准确派发状态变更事件。
4. **清理 `editor_api/session.rs` 的手工双写并修复 `open_region` 顺序缺陷**：
   - 移除 `begin`、`open_block`、`close_block`、`commit`、`end`、`discard`、
     `set_edit_mode`、`open_region` 中全部 `editor_store::transition_to_*` 与
     `editor_store::set_state` 调用。
   - 在 `open_region` 调用 `open_region_editor_tx` 前先确保 `set_text_edit_mode(true)`，
     若目标未命中且原为关闭态则回滚 `set_text_edit_mode(false)`。
5. **补红灯契约与单测**：
   - 新增 `src/__tests__/editor_single_state_authority.test.ts`（3 例，实现前 **3 红** →
     实现后 **3/3 绿**）。
   - 在 `crates/pdf-viewer-ui/src/editor/session/session.rs` 新增/扩展单测
     `starts_disabled_and_syncs_derived_session_state` 覆盖 `Viewing → Editing →
     EditingBlock → close_active_editor (翻页) → Editing → reset_editor_mode (重置) →
     Viewing` 全链路。

## Consequences

### Positive

- **彻底根除双状态机漂移与翻页/重置死锁**：无论通过 `EditorSession` API 还是通过
  `viewer_controller::reset_viewer_runtime`（翻页/切文档/重置缩放）修改编辑器状态，
  `read_state()` 与 `read_active_block_id()` 永远反映同一份事实源。
- **五大 Session 状态枚举全面统一为派生投影模式**：`ViewerSessionState`、
  `EditorSession` (`SessionState`)、`FindSessionState`、`ReviewSessionState`、
  `ZoomSessionState` 全部实现零冗余派生。

### Negative

- 无破坏性外部接口变更（`pkg/pdf_viewer_ui.d.ts` 导出签名完全不变）。

## 门禁与验证

- 红灯契约：`src/__tests__/editor_single_state_authority.test.ts` 实现前 **3 红** →
  实现后 **3/3 绿**。
- `cargo test -p pdf-viewer-core`：**285 passed**。
- `cargo clippy`（native 全 workspace + `wasm32-unknown-unknown` `pdf-viewer-ui`）：
  **0 warnings**。
- `npx wasm-pack test --node crates/pdf-viewer-ui`：**29 passed**。
- `npx vitest run src/__tests__/`：**49 passed (262 tests)**。
- `npm run build`（`tsc && vite build`）：**0 errors**。

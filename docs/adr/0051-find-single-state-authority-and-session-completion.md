# ADR-0051: Find 域单一状态权威与 `FindSession` 门面补齐

- **Status**: Accepted
- **Date**: 2026-10-29
- **Deciders**: Architecture Deepening Audit (Candidate 3)
- **Supersedes / Extends**: ADR-0029 (Unified Session Handle Pattern), ADR-0050 (Editor Single State Authority)

## Context

在架构深化审计（Candidate 3）中，查找/替换（Find）子系统暴露出三处严重的**分裂状态权威（Split-Brain State Authority）**与**边界契约失配**：

1. **三套全局查找状态并存，翻页与关闭文档双向失步**：
   - `crates/pdf-viewer-ui/src/find/find_store.rs` 持有 `thread_local! CONTROLLER: RefCell<FindControllerInner>`（记录 `is_open`、`current_page`、`page_count`、`path`、`last_result`）。
   - `crates/pdf-viewer-ui/src/find/host_find_store.rs` 持有另一份 `thread_local! FIND_SESSION: RefCell<HostFindSession>`（记录 `query`、`scope`、`match_pages`、`active_index`）。
   - `crates/pdf-viewer-core/src/render/find_state.rs` 持有与 `host_find_store.rs` 逐字拷贝的纯数据副本（零外部调用者）。
   - **翻页失步**：`viewer_controller.rs::set_page` 每次翻页都无条件调用 `reset_viewer_runtime` → `clear_find_session()`，将 `FIND_SESSION`（含 `scope = Document`、`active_index`、`match_pages`）彻底清空，而 `find_store::CONTROLLER` 仍保留 `last_result`，导致跨页搜索后一旦翻页即丢失当前匹配游标与范围。
   - **关闭文档失步**：`reset_viewer_runtime` 只清空 `FIND_SESSION` 而不重置 `find_store::CONTROLLER`，迫使 `application.rs` 专门编写 `fn reset_find_controller()` 补丁并写下 15 行注释解释该漏洞。
2. **`FindSession` WASM 门面缺失 4 个核心方法，TS 侧静默退化为 `null`**：
   - `src/bridge/find/pdf_find_controller.ts` 通过 `callSession(findSession(), ...)` 动态调用 `setResult`、`moveActive`、`getToolbarState`、`getReplaceRequests`。
   - 然而 `crates/pdf-viewer-ui/src/find/find_api.rs` 中的 `#[wasm_bindgen] pub struct FindSession` 仅实现了 6 个方法（`open`、`close`、`toggle`、`clear`、`setCurrentPage`、`readState`），漏掉了 `controller_facade.rs` 中的另外 4 个方法。由于 `callSession` 对不存在的方法静默返回 `null`，运行时查找栏状态读取、搜索结果写入、上下匹配跳转与替换请求构造全部静默失效。
3. **死门面残留**：
   - `crates/pdf-viewer-ui/src/find/controller_facade.rs`（7 个 `findController*` 顶层导出）与 `crates/pdf-viewer-ui/src/editor/search_facade.rs` 中的 6 个 `searchFacade*` 会话/查询桩函数（`searchFacadePage`、`searchFacadeDocument`、`searchFacadeSetSession`、`searchFacadeClearSession`、`searchFacadeMoveMatch`、`searchFacadeGetSession`，其中前两者硬编码返回 `total_matches: 0`）在生产与测试中均无任何调用者。

## Decision

1. **确立 `find_store.rs` (`CONTROLLER`) 为 Find 域唯一状态权威**：
   - 将 `scope: FindScope` 与 `active_index: usize` 直接内聚到 `crates/pdf-viewer-ui/src/find/find_store.rs` 的 `FindControllerInner` 中。
   - 退役并删除 `crates/pdf-viewer-ui/src/find/host_find_store.rs` 与 `crates/pdf-viewer-core/src/render/find_state.rs`。
2. **修复翻页与文档重置生命周期**：
   - 在 `crates/pdf-viewer-ui/src/viewer/viewer_controller.rs` 中：
     - `reset_viewer_runtime` 仅在 `options.clear_patches || options.reset_editor_mode`（即 `reset_session`、`set_document`、`reset_zoom_view`）时调用 `close_find()` 重置 Find 状态；
     - `set_page(page_index)` 调用 `set_find_current_page(page_index)` 同步当前页码，**不再清空活跃的跨页查找会话**。
   - 移除 `crates/pdf-viewer-ui/src/application.rs` 中的 `reset_find_controller()` 胶水补丁。
3. **补齐 `FindSession` 门面并退役死导出**：
   - 在 `crates/pdf-viewer-ui/src/find/find_api.rs` 的 `FindSession` 上补齐 `setResult`、`moveActive`、`readToolbarState`、`readReplaceRequests` 四个 `#[wasm_bindgen]` 方法，并将 `src/bridge/find/pdf_find_controller.ts` 对齐到 `readToolbarState` / `readReplaceRequests`。
   - 退役并删除 `crates/pdf-viewer-ui/src/find/controller_facade.rs` 以及 `crates/pdf-viewer-ui/src/editor/search_facade.rs` 中的 6 个死 `searchFacade*` 导出。

## Consequences

- **消除跨页搜索翻页丢失缺陷**：`find_store::tests::document_search_preserves_matches_and_active_index_across_page_turns` 单元测试直接验证跨页搜索后调用 `set_current_page` 与 `move_active` 保持全部匹配项与游标连续。
- **修复运行时 `FindSession` 调用链**：`FindSession` 完整覆盖 `pdf_find_controller.ts` 所需的全部 10 个方法，不再因方法缺失静默返回 `null`。
- **契约守护**：新增 `src/__tests__/find_single_state_authority.test.ts`（4 项契约断言），防止双份 Find store 或死门面回流。

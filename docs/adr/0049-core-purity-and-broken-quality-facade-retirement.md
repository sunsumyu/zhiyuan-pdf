# ADR-0049: 纯化 `pdf-viewer-core` 持久层并清退 `wasm_facade` 断裂质量状态机与死模块

## Status

Accepted

## Context

2026-10-28 架构与模块边界深度体检（`D:\tmp\architecture-review-2026-10-28.html`
§Candidate 1 & §Candidate 5）揭示三项违反仓库宪法（`AGENTS.md` §二 三层边界 /
§〇.2 单写者铁律）与 Matt Pocock 深模块原则（`codebase-design` Delete Test）的
结构性缺陷：

1. **`pdf-viewer-core` 持有未接线全局可变状态，违反纯计算边界**：
   - `crates/pdf-viewer-core/src/persistence/patch_store.rs` 声明了
     `lazy_static! { pub static ref GLOBAL_PATCH_STATE: RwLock<GlobalPatchState> }`
     与全局入口 `pub fn apply_patch(...)`。然而真实运行时的补丁状态所有者位于
     `crates/pdf-viewer-ui/src/ui_state_store.rs`（`OnceLock<RwLock<GlobalPatchState>>`），
     `core` 内的 `GLOBAL_PATCH_STATE` 在全仓 **0 处外部调用**，形成影子全局态。
   - 同时，`GlobalPatchState` 上挂载了翻页预取与分页命令判断（`should_prefetch_page` /
     `build_pagination_commands`）及未读写的死字段（`paragraph_layout_snapshots` /
     `patched_run_texts` / `patched_texts`），违反 `AGENTS.md` §二「`pdf-viewer-core`
     严禁读取前端当前页/哪页过期等交互状态」。
2. **四个跨层死模块（533 行）被 `pub mod` 掩盖，逃逸 `dead_code` 静态检查**：
   - `crates/pdf-viewer-core/src/persistence/history_store.rs`（112 行）：含第 2 个
     `lazy_static! GLOBAL_HISTORY_STATE: RwLock<UndoRedoManager>`，全仓 0 引用（真实
     历史栈位于 `pdf-viewer-ui/src/editor/history.rs`）。
   - `crates/pdf-viewer-core/src/persistence/engine.rs`（234 行）：`PdfSaveEngine`，
     全仓 0 引用（真实保存引擎位于 `src-tauri/src/infrastructure/pdf/pdf_write/`）。
   - `crates/pdf-viewer-core/src/geometry/reflow_engine.rs`（66 行）：`ReflowEngine`，
     全仓 0 引用。
   - `crates/pdf-viewer-ui/src/projection_workflow.rs`（121 行）：`ProjectionWorkflow`，
     全仓 0 引用。
3. **`wasm_facade.rs` 内三个局部 `thread_local!` 互相割裂（State Split-Brain）**：
   - `crates/pdf-viewer-ui/src/render/wasm_facade.rs` 中 `facade_start_quality_animation`
     （原 line 205）、`facade_update_quality`（原 line 220）、`facade_get_quality`（原
     line 236）各自在函数体内部声明了独立的 `thread_local! { static QUALITY_SM:
     RefCell<QualityStateMachine> }`。
   - 在 Rust 中，函数级 `thread_local!` 拥有各自独立的静态存储——调用
     `renderFacadeStartQualityAnimation` 写入的是实例 #1，`renderFacadeUpdateQuality`
     推进的是实例 #2，`renderFacadeGetQuality` 读取的是永远处于初始态的实例 #3。
   - 取证全仓 TS/Rust 调用点：6 个 `renderFacade*Quality*` 导出（`start` / `update` /
     `get` / `get_dpi` / `get_budget` / `set`）在 `src/` 与 `crates/` 中 **0 处调用**，
     属于完全死掉且内部断裂的浅层直通包装。
4. **`zoom_wasm_binary.test.ts` 墙钟时间断言导致静止仓库 1 小时后必红**：
   - 原测试断言 `Date.now() - stat.mtimeMs < 3_600_000`，只要距离上次构建超过
     1 小时（即使未修改任何 Rust 源码），`npx vitest run` 即无故标红。

## Decision

1. **纯化 `crates/pdf-viewer-core/src/persistence/patch_store.rs`**：
   - 移除 `lazy_static! { pub static ref GLOBAL_PATCH_STATE ... }` 与全局函数
     `pub fn apply_patch(...)`。
   - 移除交互态/死方法与死字段（`should_prefetch_page`、`build_pagination_commands`、
     `find_paragraph_snapshot`、`paragraph_layout_snapshots`、`patched_run_texts`、
     `patched_texts`），仅保留纯值类型 `TextPatch` 与被 `ui_state_store.rs` 消费的
     `GlobalPatchState` 纯方法集（`new`、`apply`、`capture_original_text`、`remove`）。
   - 新增纯单元测试 `pure_patch_state_transitions_apply_capture_and_remove`。
2. **执行 Delete Test，物理清退 4 个零引用死模块（533 行）**：
   - `git rm` 删除 `crates/pdf-viewer-core/src/persistence/history_store.rs`、
     `crates/pdf-viewer-core/src/persistence/engine.rs`、
     `crates/pdf-viewer-core/src/geometry/reflow_engine.rs`、
     `crates/pdf-viewer-ui/src/projection_workflow.rs`，并同步清理对应 `mod.rs` /
     `lib.rs` 导出与 `geometry_api.rs` 文档注释。
3. **清退 `crates/pdf-viewer-ui/src/render/wasm_facade.rs` 6 个断裂 `renderFacade*Quality*` 导出**：
   - 删除 `facade_start_quality_animation`、`facade_update_quality`、`facade_get_quality`、
     `facade_get_quality_dpi`、`facade_get_quality_budget`、`facade_set_quality` 及其
     3 个函数局部 `thread_local!`，收敛 `pkg/pdf_viewer_ui.d.ts` 的公开 ABI 表面。
4. **修复 `src/__tests__/zoom_wasm_binary.test.ts` 的新鲜度哨兵**：
   - 将墙钟 1 小时硬编码断言替换为相对源码时间戳对比（`findNewestRustInput` +
     `isWasmFreshAgainstSources`）：遍历 `crates/pdf-viewer-core` 与
     `crates/pdf-viewer-ui` 下全部 `.rs` 与 `Cargo.toml`，断言
     `pdf_viewer_ui_bg.wasm.mtimeMs >= newestSource.mtimeMs`。
5. **补红灯契约 `src/__tests__/core_purity_and_dead_facade_retirement.test.ts`（4 例）**：
   - `patch_store.rs` 严禁含 `GLOBAL_PATCH_STATE` / `lazy_static` / `RwLock` / `Mutex`；
   - 4 个死模块物理文件不存在且从 `mod.rs` / `lib.rs` 摘除；
   - `wasm_facade.rs` 严禁含 `QUALITY_SM` 与 `renderFacade*Quality*`；
   - `pdf-viewer-core` 的 `persistence/` 与 `geometry/` 零全局同步原语。

## Consequences

### Positive

- **恢复 `pdf-viewer-core` 纯计算边界**：`core/src/persistence` 与 `core/src/geometry`
  彻底清零 `lazy_static!` / `RwLock` 全局可变状态，单一状态写者收口至
  `pdf-viewer-ui/src/ui_state_store.rs`。
- **消除断裂的局部 `thread_local!` 陷阱与 6 个死 WASM 导出**：避免调用方误调永不生效的
  `renderFacade*Quality*` 接口，WASM 导出表面更深、更窄。
- **净删 ~640 行死代码**，且 `zoom_wasm_binary.test.ts` 不再随墙钟时间腐烂，同时在修改
  Rust 未重建 WASM 时精准标红（本轮实测：改 Rust 后未 build 时 `1 failed`，运行
  `npm run wasm:pdf-viewer-ui` 后恢复 `9/9 passed`）。

### Negative

- `pkg/pdf_viewer_ui.d.ts` 移除了 6 个未使用的 `renderFacade*Quality*` 函数签名（全仓
  0 消费者，无破坏性影响）。

## 门禁与验证

- 红灯契约：`src/__tests__/core_purity_and_dead_facade_retirement.test.ts` 实现前
  **3 红 1 绿** → 实现后 **4/4 绿**。
- `cargo test -p pdf-viewer-core`：**285 passed**（284 + 1 新增纯单测）。
- `cargo clippy`（native 全 workspace + `wasm32-unknown-unknown` `pdf-viewer-ui`）：
  **0 warnings**。
- `npx wasm-pack test --node crates/pdf-viewer-ui`：**29 passed**。
- `npx vitest run src/__tests__/`：**48 passed (259 tests)**。
- `npm run build`（`tsc && vite build`）：**0 errors**。

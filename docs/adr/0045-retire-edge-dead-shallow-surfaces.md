# ADR-0045: 清退边缘死/浅面——editor::mode 转发层 + commands.rs 孤立文件 + facade_types.rs 零引用 DTO

## Status

Accepted

## Context

`docs/architecture-review-2026-10-18.md`（Matt 深模块原则 · 删除测试）§A 记录
三处**删除测试通过**（删掉复杂度不重现）的边缘面。它们都是迁移/改名后未清退的
脚手架，与 ADR-0028~0041 的"死代码清退"同主题，但此前未被发现：

| # | 位置 | 性质 | 取证 |
|---|---|---|---|
| A1 | `pdf-viewer-ui/src/commands.rs` | **孤立文件** | 文件存在但**未被任何 `mod` 声明**（`lib.rs` 无 `mod commands`）；`PdfEditCommand` 全仓零引用（仅自引用）。从未参与编译。 |
| A2 | `core/src/render/facade_types.rs` | **零引用 DTO** | `ViewportLayoutRequest` / `ViewportTileRequest` 全仓零引用（唯一命中是 `render/mod.rs:3` 的 `pub mod` 声明 + docs 清单）。 |
| A3 | `pdf-viewer-ui/src/editor/mode.rs` | **纯改名转发层** | 8 个 `pub fn` 全是 `editor::session::*` 的同义改名转发，**接口 = 实现**（每函数一行转发），depth ≈ 0。12 个文件经 `crate::editor::mode::` 导入，~60 调用点。其中 `read_active_edit_paragraph` / `read_active_editor_target` **零调用方**（被 `pub` 藏住）。 |

### 删除测试裁决

- **A1/A2**：删掉 → 零复杂度重现（本就不参与编译 / 无调用方）。纯死代码。
- **A3**：删掉 → 复杂度**不重现，而是消除一层命名重复**。`editor::session` 已是
  唯一真相源（`session/mod.rs` 已 `pub use session::*`，8 个符号全部可达），
  `mode` 只是把 `active_editor_state` 改名为 `read_active_editor_state` 等——
  这不是赚钱的抽象，是历史改名的残留（`codebase-design`：浅模块该内联）。
  删后 `dead_code` lint 立即暴露两个零调用方函数。

## Decision

1. **A3**：删 `editor/mode.rs`；12 个调用方改走 canonical
   `crate::editor::session::*`（同义符号去前缀：`read_active_editor_state` →
   `active_editor_state`、`is_text_edit_mode_enabled` → `is_text_edit_enabled`、
   `set_text_edit_mode_enabled` → `set_text_edit_enabled`）。
2. **A1**：`git rm commands.rs`（孤立文件，无 `mod` 声明）。
3. **A2**：`git rm facade_types.rs` + 删 `render/mod.rs` 的 `pub mod facade_types;`。
4. 补源码哨兵 `src/__tests__/editor_mode_shim_retirement.test.ts`（5 例）：
   - A1 文件不存在 / `PdfEditCommand` 无引用 / 无 `pub mod commands`
   - A2 文件不存在 / 两 DTO 无引用 / 无 `pub mod facade_types`
   - A3 `mode.rs` 不存在 / 无 `crate::editor::mode` 引用 / `editor/mod.rs` 无
     `pub mod mode` / canonical session 符号仍在且被使用 / 两个零调用方改名函数
     不再出现

### 行为等价性（关键）

- **`close_active_editor` 返回值语义**：旧 `mode::close_active_editor() -> bool`
  体 = `active_edit_paragraph_id().is_some()` 然后转发 close。canonical
  `session::close_active_editor()` 返回 `()`。三个消费 bool 的调用点
  （`orchestrator/commit.rs` ×2、`orchestrator/render_transaction.rs` ×1）改为
  **先** `active_editor_state().is_some()` 取值、**再** `close_active_editor()`——
  与旧实现"关之前读 active 状态"**逐值等价**（旧体第一句就是读
  `active_edit_paragraph_id`，而 `active_editor_state` 与
  `active_edit_paragraph_id` 同时被置空/存在，二者 is_some 同真同假）。
- **其余 7 个函数**是逐字同义转发（`set_active_edit_paragraph` / `reset_editor_mode`
  与 session 同名同体），改调用点后**零行为变化**。
- **无 wasm 导出、无 JS 面**：`mode.rs` 全部函数仅 Rust 内部 `crate::` 引用，
  `commands.rs` 不参与编译，`facade_types.rs` 无引用——三者均无
  `#[wasm_bindgen]` 边界暴露。**wasm 产物哈希变化为预期**（删代码，非行为）。

## Consequences

### Positive

- 删除一个接口=实现的转发层（depth≈0），`editor` 子系统从"两个入口
  （mode / session）"收敛为"一个入口（session）"——单写者/单入口精神。
- 清掉一个从未编译的孤立文件 + 一个零引用 DTO 文件。
- 哨兵把"无 `editor::mode` 引用"钉死，防未来重新引入改名层。

### Negative

- 无。纯删除 + 调用点改名，无行为变化。

## 门禁

- core **284** / wasm 契约 **29** / vitest **241**（236+5 哨兵）/ clippy 双目标
  （workspace excl ui native + ui wasm32）**0 warning** / tsc 0 / TS 构建 0 /
  **E2E zoom glob 12/12**（首轮 1 例并发假失败，重跑全绿）。
- 改 Rust → 先 `wasm:pdf-viewer-ui && e2e:build`（§六）。

## 关联

- 立项：`docs/architecture-review-2026-10-18.md` §A（删除测试）。
- 同主题前序：ADR-0028（deprecated 双 API）、ADR-0033/0039（re-export shim）、
  ADR-0041（根目录残留）。
- 词汇：`codebase-design`（deletion test / shallow module / depth）。

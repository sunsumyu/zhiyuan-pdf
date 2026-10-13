# ADR-0039: 清退残余纯 re-export shim（viewport_culling / render::layer_cache）

## Status

Accepted

## Context

复核（`docs/refactoring-review-2026-10-06.md` §二 死代码）的收尾条目：

> **仍存活**：约 17 个纯 re-export shim（`dom_projection`/`style_mapper`/
> `render::tile_cache` 等，约 60 调用点）——清退前需先补「旧路径无调用方」哨兵。

ADR-0032（tile 命名整肃）与 ADR-0033（18 个 UI 侧 shim 清退）已删除绝大多数，
但**两个 glob 再导出文件**在 ADR-0033 的清单之外幸存——它们不是「单一 `pub use
<module>::*`」以外的任何东西，属同一坏味道：

| 文件 | 内容 | 迁移目标 |
|---|---|---|
| `crates/pdf-viewer-ui/src/viewport_culling.rs` | `pub use pdf_viewer_core::render::viewport_culling::*;` + 一条**未被消费**的 `pub use pdf_viewer_core::geometry::bbox_ops::bbox_intersects;` | `pdf_viewer_core::render::viewport_culling` |
| `crates/pdf-viewer-ui/src/render/layer_cache.rs` | `pub use pdf_viewer_core::render::layer_cache::*;` | `pdf_viewer_core::render::layer_cache` |

取证（2026-10-13）：两者均无逻辑，仅保留一条 UI 本地死路径 + 一次跳转。

- `viewport_culling`：UI 内 3 处消费（`render/progressive_workflow.rs` 的
  `resolve_page_viewport_bbox`；`render/canvas/vector.rs` 的 `path_object_bbox`；
  `render/canvas/page.rs` 的 `glyph_run_intersects_viewport` /
  `resolve_page_viewport_bbox`）。再导出的 `bbox_intersects` **零调用方**——
  `render/canvas/page.rs:209` 直接走 canonical core 路径。
- `layer_cache`：UI 内 6 处消费（`present/{plan_builder,present_store,plan_tests}.rs`、
  `render/{workflow,workflow_tests}.rs`）。该 shim 是 ADR-0032 改名
  （`tile_cache.rs`→`layer_cache.rs`）的产物；ADR-0032 哨兵仅「验证改名」而钉其
  存在，非「必须保留」。
- 全仓库（core/UI 之外）无任何模块引用这两个 UI 路径。

## Decision

1. 迁移 `viewport_culling` 的 3 处 UI 消费到
   `pdf_viewer_core::render::viewport_culling`；删除 `viewport_culling.rs` 与
   `lib.rs` 的 `pub mod viewport_culling;`。
2. 迁移 `layer_cache` 的 6 处 UI 消费到
   `pdf_viewer_core::render::layer_cache`；删除 `render/layer_cache.rs` 与
   `render/mod.rs` 的 `pub mod layer_cache;`。
3. 补源码哨兵 `src/__tests__/residual_shim_retirement.test.ts`（4 例）：shim 文件
   不存在 / 无 UI 源引用旧模块路径（「旧路径无调用方」）/ 模块声明不存在 / 调用方
   走 canonical core 路径。
4. 同步订正 ADR-0032 哨兵 `src/__tests__/tile_module_naming.test.ts`：该例原断言
   「UI `layer_cache.rs` shim 存在」——本循环已将其清退，改为断言不存在，并注明
   由 ADR-0039 清退。

### 行为等价性

- 纯路径改写 + 删纯再导出：不改变任何类型/函数定义或可见性。
- **wasm 产物哈希不变**：`dist/assets/pdf_viewer_ui_bg-*.wasm` 与本循环前一致
  （`-D_lB7z4G`），直接证明零运行时代码变更。
- 全量 E2E **19/19** 通过。

## Consequences

### Positive

- 复核 §二「仍存活：约 17 个纯 re-export shim」条目**归零**：UI 侧再无纯再导出
  shim（`api.rs` 为显式文档化的「umbrella 发现点」，非 shim）。
- 少两条 UI 本地死路径与两次跳转；`render::layer_cache` 与
  `pdf_viewer_core::render::layer_cache` 的「一物两名」消除。

### Negative

- 无。纯死路径删除。

## 门禁与判读

- core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest **231**
  （227+4 哨兵）/ tsc 0 / TS 构建 0 / **全量 E2E 19/19**。
- 改 Rust → 按 AGENTS.md §6 先 `npm run wasm:pdf-viewer-ui && npm run e2e:build`
  再跑 E2E。

## 关联

- 复核条目：`docs/refactoring-review-2026-10-06.md` §二 死代码、§六 第三批。
- 前序：ADR-0032（tile 改名，本循环订正其哨兵）、ADR-0033（18 个 shim 清退，
  本循环补齐其遗漏的两个 glob 再导出）。
- AGENTS.md 最高风险区（缩放渲染管线）。

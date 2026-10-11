# ADR-0033: 纯 re-export shim 模块清退

## Status

Accepted

## Context

重构复核（`docs/refactoring-review-2026-10-06.md` §二 死代码 / §六 第三批）点名：

> **仍存活**：约 17 个纯 re-export shim（`dom_projection`/`style_mapper`/
> `render::tile_cache` 等，约 60 调用点）——清退前需先补「旧路径无调用方」哨兵。

这些模块是逻辑**搬迁到 core** 时留下的空壳：每个文件只有一行
`pub use pdf_viewer_core::…::*;`（或 `pub use crate::<canonical>::*;`），自身
不拥有任何逻辑、类型或函数定义。它们让一个**已死的 UI 本地模块路径**继续存活，
读者被迫多走一跳才能到达真正的实现，并持续制造「同名模块多处存在」的困惑
（复核 §二 神秘命名里的「4 个同名 plan_builder.rs」即此类残留的邻居）。

ADR-0032 已按同一范式清退 tile 的两个 shim（core `tile_cache.rs`、UI
`render/tile_cache.rs`）；本轮清退其余全部。

### 取证（2026-10-11）

枚举 `pdf-viewer-ui/src` 下「行数少、以 `pub use` 为主」的文件，逐一核对内容与
引用面：

| 退役文件（UI 本地） | 内容 | 迁往 canonical |
|---|---|---|
| `dom_projection.rs` | `pub use core::geometry::dom_projection::*` | `pdf_viewer_core::geometry::dom_projection` |
| `style_mapper.rs` | `pub use core::text::style_mapper::*` | `pdf_viewer_core::text::style_mapper` |
| `viewport_refresh.rs` | `pub use core::render::viewport_refresh::*` | `pdf_viewer_core::render::viewport_refresh` |
| `models.rs` | `pub use core::persistence::models::PersistableRegionPatch` | `pdf_viewer_core::persistence::models` |
| `runtime.rs` | `pub use crate::app_controller::*` | `crate::app_controller` |
| `render/frame_cache.rs` | `pub use core::render::frame_cache::*` | `pdf_viewer_core::render::frame_cache` |
| `render/layer.rs` | `pub use core::render::layer::*` | `pdf_viewer_core::render::layer` |
| `render/effective_page_plan.rs` | `pub use core::render::effective_page_plan::*` | `pdf_viewer_core::render::effective_page_plan` |
| `render/prepared_scene.rs` | `pub use core::render::prepared_scene::*` | `pdf_viewer_core::render::prepared_scene` |
| `render/progressive.rs` | `pub use core::render::progressive::*` | `pdf_viewer_core::render::progressive` |
| `present/plan.rs` | `pub use core::render::present_plan::*` | `pdf_viewer_core::render::present_plan` |
| `editor/debug_trace.rs` | `pub use core::edit::debug_trace::*` | `pdf_viewer_core::edit::debug_trace` |
| `editor/engine_state.rs` | `pub use core::edit::engine_state::*` | `pdf_viewer_core::edit::engine_state` |
| `editor/replacement_region.rs` | `pub use core::edit::replacement_region::*` | `pdf_viewer_core::edit::replacement_region` |
| `editor/replacement_snapshot.rs` | `pub use core::edit::replacement_snapshot::*` | `pdf_viewer_core::edit::replacement_snapshot` |
| `common/bbox.rs` | `pub use core::geometry::bbox_ops::{…}` | `pdf_viewer_core::geometry::bbox_ops` |
| `common/debug.rs` | `pub use core::common::debug::truncate_debug_text` | `pdf_viewer_core::common::debug` |
| `common/sanitize.rs` | `pub use core::common::sanitize::{…}` | `pdf_viewer_core::common::sanitize` |

**共 18 个文件、69 处 UI 调用点**（`crate::…` 路径引用）。判定依据：

1. 每个文件去掉注释后仅剩 `pub use`（纯再导出，零逻辑）。
2. 目标 core 模块均为 `pub`（逐一核对 `core/src/**/mod.rs`）。
3. `pdf-viewer-ui` 无任何 Rust crate 消费者（全仓 `Cargo.toml` 仅自身声明；
   `src-tauri` 通过 wasm，不 `use pdf_viewer_ui`）。
4. 无 `pub use crate::<shim>` 再导出、无分组 `use crate::{…}`、无 `super::<shim>`
   相对引用——即无「转发链」。
5. 无 `$crate::<shim>` 宏引用。

`present/plan.rs` 是「半 shim」：它 re-export core `present_plan`，唯一消费者
`present/plan_builder.rs` 迁到 `pdf_viewer_core::render::present_plan`。

### 未纳入本轮的「看似同类」

- `common/chain_trace.rs`（宏 + 定义）、`viewport_culling.rs`（2 pub-use 但含
  逻辑）、`render/canvas/mod.rs`（40 行，含类型定义 + 子模块）——**非纯 shim**，
  保留。
- `editor/session/mod.rs`（含 `#[allow(clippy::module_inception)]` 的真实嵌套
  session 模块）——**非 shim**，保留。
- `editor/editor_api/mod.rs`、`api.rs`、`zoom/mod.rs`——**有意为之的聚合入口**
  （umbrella / 有意再导出，文档明示），保留。

## Decision

删除全部 18 个纯 re-export shim 文件，移除对应 `pub mod` 声明，把 69 处调用点
迁移到 canonical core 路径：

- `lib.rs`：删 `runtime`/`style_mapper`/`viewport_refresh`/`dom_projection`/
  `models` 5 个顶层 `pub mod`。
- `render/mod.rs`：删 `frame_cache`/`layer`/`effective_page_plan`/`prepared_scene`/
  `progressive`。
- `editor/mod.rs`：删 `debug_trace`/`engine_state`/`replacement_region`/
  `replacement_snapshot`。
- `common/mod.rs`：删 `bbox`/`debug`/`sanitize`。
- `present/mod.rs`：删 `plan`。
- 调用点迁移：`crate::<old>` → `pdf_viewer_core::<canonical>`（`runtime` →
  `crate::app_controller`）。

补源码哨兵 `src/__tests__/shim_module_retirement.test.ts`（4 例）：退役文件不
存在 / 无 UI 源引用旧路径（`crate::models`、`crate::runtime` 用词边界；
`crate::render::layer` 要求尾随 `::` 以免误伤存活的 `render::layer_cache`）/
`lib.rs` 无退役顶层声明 / 各子 `mod.rs` 无退役声明。

### 行为等价性

纯再导出 + 删声明——不改变任何类型、函数定义或可见性，零运行时代码变更。
**证据**：TS 构建产物哈希与 ADR-0032 逐字节相同
（`pdf_viewer_ui_bg-B1-rjpdl.wasm`、`index-ChMAr9Kp.js`），wasm 体积不变
（1,677.11 kB）。

## Consequences

- **好处**：消灭 18 个「已死 UI 路径」；core canonical 路径成为唯一入口，读者
  少一跳；「同名模块多处」噪声减少；复核 §六 第三批的 shim 清退项收口。
- **代价**：无（编译期验证全部引用已迁移；`cargo check --target wasm32` + clippy
  双目标 + wasm 契约 + 全量 E2E 全绿）。
- **范围**：仅 UI 侧纯再导出 shim；core 侧同名的 `crate::models`（core 自有模块）
  不受影响。

## 门禁与判读

- core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest 207（203+4 哨兵）/
  tsc 0 / TS 构建 0 / **全量 E2E 19/19**。
- 改了 Rust → 按宪法 §6 先 `npm run wasm:pdf-viewer-ui && npm run e2e:build` 再跑
  E2E。

## 关联

- 复核条目：`docs/refactoring-review-2026-10-06.md` §二 死代码 / §六 第三批
  「其余 shim/别名清退」。
- 同范式前序：ADR-0032（tile 模块 shim）、ADR-0031（zoom 别名 + decision hub）。
- 命名规范：`docs/naming-and-architecture-refactor-plan.md`。

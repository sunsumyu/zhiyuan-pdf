# ADR-0031: zoom 模块别名与 decision.rs 再导出 hub 清退——旧路径无调用方哨兵

## Status

Accepted

## Context

`crates/pdf-viewer-core/src/render/mod.rs` 底部曾挂三个模块别名，注释自述
「compatibility aliases so consumers can keep addressing symbols through the
pre-consolidation module paths」：

```rust
pub use zoom as zoom_host;                    // == render::zoom
pub use zoom::animation as zoom_interaction;  // == render::zoom::animation
pub use zoom::state as zoom_state;            // == render::zoom::state
```

同时 `render/zoom/decision.rs` 是一个**纯再导出 hub**，把四个兄弟模块全量转发，
注释自述「re-exports everything so existing import paths
(`pdf_viewer_core::render::zoom::decision::*`) continue to work」：

```rust
pub use super::zoom_decide::*;
pub use super::zoom_layout::*;
pub use super::zoom_render::*;
pub use super::zoom_tick::*;
```

重构复核（`docs/refactoring-review-2026-10-06.md` §二 死代码 / 夸夸其谈通用性）
把两者列为「仍存活：约 12 个纯 re-export shim、zoom 三别名、decision.rs hub
——清退前需先补「旧路径无调用方」哨兵」。复核 §六 第三批列
「其余 shim/别名清退（先补哨兵）」。

### 取证（2026-10-08）

`render::zoom` 是**唯一权威入口**：`zoom.rs` facade 已
`pub use animation::* / state::* / zoom_decide::* / zoom_layout::* /
zoom_render::* / zoom_tick::*`——别名与 hub 能到达的每个符号，canonical 路径
`render::zoom::` 都能到达。全仓枚举别名/hub 调用点：

| 旧路径 | 调用点 |
|---|---|
| `zoom_host` | `ui/render/free_api.rs` ×2、`ui/zoom/free_api.rs` ×1、`ui/zoom/zoom_controller.rs` ×4 |
| `zoom_interaction` | `core/render/zoom/zoom_tick.rs` ×1、`ui/zoom/zoom_controller.rs` ×1 |
| `render::zoom_state` | `core/render/zoom/animation.rs` ×1、`core/render/zoom/zoom_tick.rs` ×2、`ui/zoom/zoom_store.rs` ×1 |
| `zoom::decision` | `ui/zoom/raf_loop.rs` ×1 |

符号归属全部可解析：`resolve_*`/`is_immediate_mutation_frame`/`MAX_ZOOM` 等在
`zoom_decide`/`zoom_layout`/`zoom_render`/`zoom_tick`，`HostZoomState` 等在
`state`，`advance_zoom_animation_state`/`resolve_wheel_zoom_request` 在
`animation`——均经 facade 可达。

## Decision

1. **删三别名**（`render/mod.rs`）：`zoom_host` / `zoom_interaction` /
   `zoom_state`。
2. **删 `decision.rs` hub**：连同 `zoom.rs` 的 `pub mod decision;` 声明与文档
   列表条目一并删除（文件物理删除）。
3. **迁移全部调用点到 canonical `render::zoom::` facade**：core 内部 3 处、
   UI 侧 8 处，共 11 处。
4. 补源码哨兵 `src/__tests__/zoom_alias_retirement.test.ts`（5 例）：无别名
   声明、`decision.rs` 不存在、`zoom.rs` 无 `pub mod decision`、无任何 Rust
   源引用旧路径、facade 仍导出全部子模块。

### 行为等价性

别名/hub 是**纯再导出**，不改变任何类型或函数定义——迁移只改 import 路径，
零运行时代码变更。

## Consequences

- **好处**：消除「同一符号两条 import 路径」的通用性幻觉；`render::zoom::`
  成为缩放子系统的唯一入口，命名分歧（`zoom_host` 到底是 host 还是 zoom？）
  消失。清退后剩余 shim 清退可复用同一哨兵范式。
- **代价**：无（全部调用点已迁移，编译期即验证）。
- **范围**：本轮只清退 zoom 别名 + `decision.rs` hub（复核点名项）；其余纯
  re-export shim（`dom_projection`/`style_mapper`/`render::tile_cache` 等约
  17 个、约 60 调用点）留待后续循环。

## 门禁与判读

- core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest 198（193+5 哨兵）
  / tsc 0 / TS 构建 0 / **全量 E2E 19/19**。
- 改了 Rust → 按宪法 §6 先 `npm run wasm:pdf-viewer-ui && npm run e2e:build`
  再跑 E2E；vitest 的 wasm mtime 哨兵（`zoom_wasm_binary.test.ts`）在重建前
  必红，属预期。

## 关联

- 复核条目：`docs/refactoring-review-2026-10-06.md` §二 死代码 / §六 第三批
  「其余 shim/别名清退（先补哨兵）」。
- 同批前序：ADR-0028（wasm 双 API 面）、ADR-0029（ZOOM_STATE 可见性）、
  ADR-0030（window.__getCurrentPage）。

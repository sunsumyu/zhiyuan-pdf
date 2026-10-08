# ADR-0032: tile 模块去版本号命名整肃——tile_v2→tile、tile_cache_legacy→layer_cache

## Status

Accepted

## Context

`crates/pdf-viewer-core/src/render/` 下三个 tile 相关模块用**版本号/年代标签**
当语义名，重构复核（`docs/refactoring-review-2026-10-06.md` §二 神秘命名）点名：

> tile_v2 / tile_cache_legacy 用版本号当语义。

复核 §五.1（审查误报更正）进一步澄清：`tile_cache_legacy` **不是死代码**——初判
「469 行仅被 shim 引用」是误读，实际它是**活实现**，`HostPresentState` /
`FrameCacheStoreResult` / `BaseLayerCacheEntry` 等经 `tile_cache.rs` shim 被
frame_cache / plan_builder / present_store / workflow（+2 测试）消费：

> 坏味道是「名字撒谎 + shim」非死代码，处置改为 tile_v2/legacy 命名整肃。

仓库命名计划（`docs/naming-and-architecture-refactor-plan.md`）明确「公开 API 不应
泄漏历史标签、版本标签」；复核 §六 第三批列「tile_v2/legacy 改名」。

### 取证（2026-10-08）

三个模块的真实内容与版本号无关：

| 现名 | 内容 | 问题 |
|---|---|---|
| `tile_v2.rs`（499 行） | 瓦片基元 + LRU 缓存（`Tile`/`TileKey`/`TileCache`/`TileState`/`TileRect`） | 「v2」无信息量 |
| `tile_cache_legacy.rs`（579 行） | base+detail **层**缓存条目 + frame-key 保留（`HostPresentState`/`BaseLayerCacheEntry`/`DetailTileCacheEntry`） | 「legacy」名字撒谎：它是活实现 |
| `tile_cache.rs`（9 行，core） | `pub use super::tile_cache_legacy::*;` | 说谎 shim |
| `tile_cache.rs`（14 行，UI） | 桥接 core 三模块 | 说谎 shim |

消费面：`tile_v2`/`tile_manager` 经 `renderFacade*` wasm 导出被 TS
`tile_bridge.ts` 生产消费（活）；`tile_cache` 层缓存符号被 core `frame_cache.rs`
与 UI 4 文件 + 2 测试消费（活）。**无任何 JS 面暴露模块名**（`pkg/*.d.ts` 0 命中
`tile_v2`/`tile_cache_legacy`），故纯内部改名。

## Decision

去版本号、按内容诚实命名：

| 旧 | 新 | 依据 |
|---|---|---|
| `core/render/tile_v2.rs` | `core/render/tile.rs` | 瓦片基元 + LRU，就是「tile」 |
| `core/render/tile_cache_legacy.rs` | `core/render/layer_cache.rs` | 内容是 base+detail **层**缓存，非 tile |
| `core/render/tile_cache.rs`（shim） | **删除** | 消费者直接引用 `layer_cache` |
| `ui/render/tile_cache.rs`（shim） | `ui/render/layer_cache.rs` | 只桥接层缓存；原 shim 多导出的 tile_manager/tile 无 UI 消费者 |

- `render/mod.rs`：删 `tile_cache`/`tile_cache_legacy`/`tile_v2` 声明，加 `tile`/
  `layer_cache`。
- 引用迁移：core 内部（`frame_cache.rs`、`tile_manager.rs` ×2、`tile_scheduler.rs`）
  + UI（`present/{plan_tests,present_store,plan_builder}.rs`、`render/{workflow,
  workflow_tests}.rs`、`wasm_facade.rs` ×4）。
- 顺带订正 `tile.rs` 模块头（去掉「system v2」措辞）、给 `layer_cache.rs` 补
  缺失的模块头。
- 补源码哨兵 `src/__tests__/tile_module_naming.test.ts`（5 例）：版本号模块名不
  存在 / 诚实名存在 / 无 Rust 源引用 `tile_v2`/`tile_cache_legacy` / 无 `::tile_cache`
  模块路径 / `render/mod.rs` 声明诚实名。

### 行为等价性

纯改名 + 删纯再导出 shim——不改变任何类型、函数定义或可见性，零运行时代码变更。

## Consequences

- **好处**：模块名重新描述内容（`tile` = 瓦片，`layer_cache` = 层缓存），
  「legacy」谎言消除；少一个说谎 shim（core）与一个过度导出的 shim（UI）。
- **代价**：无（编译期验证全部引用已迁移）。
- **范围**：本轮只整肃复核点名的 tile 三模块；其余纯 re-export shim（`dom_projection`/
  `style_mapper`/`effective_page_plan` 等约 15 个）留待后续循环。

## 门禁与判读

- core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest 203（198+5 哨兵）/
  tsc 0 / TS 构建 0 / **全量 E2E 19/19**。
- 改了 Rust → 按宪法 §6 先 `npm run wasm:pdf-viewer-ui && npm run e2e:build` 再跑
  E2E。

## 关联

- 复核条目：`docs/refactoring-review-2026-10-06.md` §二 神秘命名 / §五.1（误报更正）
  / §六 第三批「tile_v2/legacy 改名」。
- 命名规范：`docs/naming-and-architecture-refactor-plan.md`（禁版本标签）。
- 同批前序：ADR-0028~0031。

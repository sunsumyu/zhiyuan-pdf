# ADR-0047: 清退逐字重复的 bbox 助手（改走 canonical bbox_ops）

## Status

Accepted

## Context

架构体检（`docs/architecture-review-2026-10-18.md` §C2）记录（Fowler:
**Duplicated Code**）：

> canonical 在 `geometry/bbox_ops.rs`（有 `bbox_intersects`，多调用方）；但
> `edit/document_plan/geometry.rs:63/67` 与 `geometry/source_geometry.rs:127/142`
> 各自**私有重写**了同名函数。

取证（2026-10-18）：

| 位置 | 函数 | 与 canonical 的关系 |
|---|---|---|
| `edit/document_plan/geometry.rs:63` | `fn bbox_width(&BoundingBox)->f32` | **逐字相同**（`(right-left).max(0.0)`） |
| `edit/document_plan/geometry.rs:67` | `fn bbox_height(&BoundingBox)->f32` | **逐字相同**（`(bottom-top).max(0.0)`） |
| `geometry/source_geometry.rs:142` | `fn union_bbox(BoundingBox,BoundingBox)` | **同体**，仅按值传参（`BoundingBox` 是 `Copy`） |
| `geometry/source_geometry.rs:127` | `fn bbox_width(BoundingBox)->Option<f32>` | **不同语义**：不 clamp，只在 finite 时返回 `Some` |
| `geometry/source_geometry.rs:132` | `fn bbox_height(BoundingBox)->Option<f32>` | 同上 |

`bbox_ops` 的三个 helper 已被 6 个模块使用（`source_runs` / `replacement_region` /
`path_suppression` / `prepared_scene` / `source_suppression` / `viewport_culling`
等），是既成 canonical seam。

## Decision

1. `edit/document_plan/geometry.rs`：删两个私有 `bbox_width` / `bbox_height`，
   改 `use crate::geometry::bbox_ops::{bbox_height, bbox_width};`。
2. `geometry/source_geometry.rs`：删私有 `union_bbox`，改
   `use crate::geometry::bbox_ops::union_bbox;`；两处调用点
   `union_bbox(current, run_bbox)` → `union_bbox(&current, &run_bbox)`。
3. **保留** `source_geometry.rs` 的两个 `Option<f32>` 变体——它们**不是**重复。
4. 补红灯契约 `src/__tests__/bbox_ops_dedup.test.ts`（4 例）：canonical 四 helper
   存活 / document_plan 不再定义 width·height 且从 canonical 导入 /
   source_geometry 不再定义 union_bbox 且从 canonical 导入 / Option 变体**保留**。

### 行为等价性

- **`document_plan` 两函数**：删掉的函数体与 `bbox_ops` 逐字节相同（同样的
  `max(0.0)` 下界钳制），调用点签名 `&BoundingBox` 完全一致 → 逐值等价。
- **`source_geometry::union_bbox`**：删除体与 `bbox_ops::union_bbox` 的四字段
  `min/max` 组合完全相同；唯一差异是 `bbox_ops` 收 `&BoundingBox`。因
  `BoundingBox: Copy`，改为 `union_bbox(&current, &run_bbox)` 与原按值传参
  **逐值等价**（无借用生命周期变化、无克隆开销）。
- **为什么保留 Option 变体（关键判定）**：`source_geometry` 的
  `bbox_width/height -> Option<f32>` **不 clamp**（`bbox_ops` 用 `.max(0.0)`），
  且以 `is_finite()` 过滤 NaN/Inf。合并会**改变语义**：负宽高在
  `bbox_has_area` 里应判 `false`（`width > 0.0`），而 clamp 后负值变 `0.0`
  虽仍 `> 0.0 == false`，但 NaN 情形会分叉（clamp 保留 NaN，`is_finite` 过滤掉）。
  故**不合并**——这是删除测试"复杂度不会重现、但语义不等价"的正确处置：
  只清逐字重复，不强行统一。

## Consequences

### Positive

- `bbox_width/height/union_bbox` 从 3 份降到 1 份（canonical `bbox_ops`）。
- 未来修改 bbox 语义（如钳制策略）只有一个落点，消除"改一份漏两份"的漂移。
- 哨兵把"不得私有重写"和"Option 变体是有意保留"两件事同时钉死。

### Negative

- 无行为变化。保留的两个 Option 变体仍与 canonical 同名（但签名/语义不同），
  哨兵以显式断言承认这一差异，避免将来被误当重复删掉。

## 门禁与判读

- core **284** / clippy 双目标（core native+wasm32、ui wasm32、standalone native）
  **0 warning** / wasm 契约 **29** / vitest **249**（245+4 哨兵）/ tsc 0 /
  TS 构建 0 / **E2E zoom glob 12/12**。
- 改 Rust → 先 `wasm:pdf-viewer-ui && e2e:build`（§六）。

### E2E 波动判读（AGENTS.md §六 / §四）

- 首轮 zoom glob **9 passed / 3 failed**，次轮 **8 passed / 4 failed**，失败集合
  每次不同（`zoom_tile_band_uniformity` / `zoom_tile_layer_gesture` /
  `zoom_wheel_raf_behavior` / `zoom_wheel_sudden_jump` 交替）。
- 按 §四 踩坑速查检查：`$TEMP` 达 **13G**、`scoped_dir*` **396 个**——命中
  "TEMP 盘满（scoped_dir* 写不进）→ E2E 全灭" 的已知坑。
- 清理 `scoped_dir*`（13G → 7.3G）后：单跑 `zoom_tile_band_uniformity` **通过**；
  复跑 zoom glob **12/12 全绿**。
- 判定：环境性假失败（临时盘满 + 4 worker 并发），非本次改动引入。

## 关联

- 立项：`docs/architecture-review-2026-10-18.md` §C2。
- 同族：ADR-0040（Rust 包装体去重）、ADR-0046（TS 别名去重）。
- 词汇：Fowler《重构》Duplicated Code；`codebase-design`（canonical seam）。

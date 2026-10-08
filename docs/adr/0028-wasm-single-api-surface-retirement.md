# ADR-0028: wasm 边缘单一 API 面——旧 `get*` 导出清退 + 源码哨兵

## Status

Accepted

## Context

`crates/pdf-viewer-ui` 的 wasm 边缘曾对每个读操作同时导出**两个名字**：
旧式 `get*`（`getState` / `getViewerSession` / `getSnapshot` /
`getTextBlocks` / `getFormatState` / `getZoomState`）与其替代 `read*`。旧
名一律挂在 `#[deprecated(since = "0.2.0")]` + `#[allow(deprecated)]` 之下，
靠属性维持「编译不炸」而非「无人调用」。

这正是重构复核（`docs/refactoring-review-2026-10-06.md` §一.5）标记的
「双 API 面症状」：9 处 `#[allow(deprecated)]` 抑制，与约 12 个纯 re-export
shim、zoom 三别名同属「兼容层化石」。复核给清退设定的前置条件是**先补
「旧路径无调用方」哨兵**——没有哨兵就删导出，等于把「谁还在调」这个问题
交给下一次构建事故回答。

### 调用方盘点（2026-10-08 取证）

逐个导出全仓扫描（Rust 内部 + TS bridge + E2E spec）：

| 旧导出 | Rust 内部调用 | TS bridge | E2E spec |
|---|---|---|---|
| `getState`（app/find/review/viewer 四处） | 无 | 无 | 无 |
| `getViewerSession` | 无 | 无（TS 里的 `getViewerSession` 全是注入 deps 的**本地**读名） | 无 |
| `getSnapshot` | 无 | `editor/api.ts` 1 处 | 无 |
| `getTextBlocks` | 无 | `editor/api.ts` 1 处 | 无 |
| `getFormatState` | 无 | `editor/api.ts` 1 处 | 无 |
| `getZoomState` | 无 | `pdf_runtime.ts` 1 处 | 5 个 spec |

结论：**9 个导出里 5 个零调用方，4 个仅剩 wasm 边界自身的调用**——迁移这
4 处后即可整面删除，无需保留兼容窗口。

## Decision

1. **删除全部 9 个旧 `get*` 导出及其 `#[deprecated]` / `#[allow(deprecated)]`
   抑制**，wasm 边缘每个读操作只保留 `read*` 一个名字。
2. **迁移 4 处真实调用**到 `read*`：
   - `src/bridge/editor/api.ts`：`getSnapshot` / `getTextBlocks` /
     `getFormatState` 改为调 `readSnapshot` / `readTextBlocks` /
     `readFormatState`（TS 侧导出名保持不变，仅内部转发换名）。
   - `src/bridge/viewer/pdf_runtime.ts`：`wasm.getZoomState?.()` →
     `wasm.readZoomState?.()`。
   - 5 个 E2E spec：`wasmv3?.getZoomState?.()` → `wasmv3?.readZoomState?.()`。
3. **补源码哨兵**（`src/__tests__/wasm_deprecated_surface.test.ts`），断言：
   - `pdf-viewer-ui/src` 下无 `#[deprecated]`、无 `allow(deprecated)`；
   - 无 `#[wasm_bindgen(js_name = "get*")]` 旧导出；
   - bridge 源码不通过 wasm 句柄（`wasm.` / `wasmv3?.` / `api.` /
     `getSession()?.`）调旧名——**本地注入 deps 读名（`deps.getViewerSession()`）
     不算 wasm 调用，不误报**；
   - E2E spec 不读旧名；
   - 替代 `read*` 导出仍存在（防止「清退」误伤为「删除」）。

哨兵遵循仓库既有源码契约风格（`hot_path_logging` / `zoom_raf_contract`）：
断言源码形状而非运行路径，故守护对单测覆盖不到的路径同样生效。

## Consequences

- **好处**：wasm 公共面每个读操作单名；`#[allow(deprecated)]` 抑制归零；
  双 API 面的「测试围绕兼容层写」风险消失；哨兵把「旧路径无调用方」从一次
  性取证固化为持续不变式。
- **代价**：若外部消费者（仓库外）仍在调旧名，会 `undefined` 崩。本仓库为
  单体桌面应用，wasm 包不对外发布（`pkg/` git-ignored，仅 `npm run wasm:*`
  本地构建），故无外部消费者。
- **不做的**：未触及 `#[deprecated]` 之外的其他 shim（12 个纯 re-export）、
  zoom 三别名、`decision.rs` hub——它们是第三批的其余条目，各自需要自己的
  调用方盘点与哨兵。

## 关联

- 复核条目：`docs/refactoring-review-2026-10-06.md` §一.5「双 API 面症状」、
  §六 第三批「shim/别名/deprecated 清退（先补哨兵）」。
- 同批前序：ADR-0014 修订（ViewportGeometry 补 offset 读口）。
- 门禁：core 279 / wasm 契约 25 / vitest 184（含本哨兵 6）/ clippy 双目标 0
  warning / E2E 19 spec 全绿。

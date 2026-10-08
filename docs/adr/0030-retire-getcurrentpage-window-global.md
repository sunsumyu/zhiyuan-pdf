# ADR-0030: 收拢 `window.__getCurrentPage` 隐藏耦合——内部读取走注入 deps

## Status

Accepted

## Context

重构复核（`docs/refactoring-review-2026-10-06.md` §二 隐藏耦合）点名一处具体
违例：

> window 全局 30+ 个、三套命名并存（`__pdf*` / `__PDF_*` / 无前缀）；
> **vector_host 绕过注入 deps 直读 `window.__getCurrentPage` 判 stale**。

`registerPdfViewerAPI`（`src/bridge/viewer/pdf_viewer_api.ts`）把当前页读口
挂到 `window.__getCurrentPage`，随后三个内部模块直接读该全局，绕过各自本应
依赖的注入面：

| 读取点 | 用途 | 本应使用的注入面 |
|---|---|---|
| `render/vector_host.ts:385`（`renderVectorPageWithPlan`） | 判 pipeline stale → abort | 新增 `configureVectorHostRuntime` |
| `render/vector_host.ts:855`（渐进渲染路径） | 判 pipeline stale → abort | 同上 |
| `render/vector_page_bundle.ts:68` | 解析资产角色 current/prefetch | 已有 `viewerSession.read().currentPage` |
| `viewer/pdf_viewer_api.ts:372/385/408`（`runPageTurnBench`） | 记录翻页基准 | 已有 `deps.readCurrentPage` |

### 取证（2026-10-08）

全仓检索 `__getCurrentPage`：**无任何外部消费者**——`tests/e2e/specs/*.ts`
无引用、`index.html` 无引用、Rust 侧无 `get_current_page` / `js_name` 绑定
（`grep -rn "getCurrentPage" crates/` 为空）。该全局是**纯内部耦合通道**：
唯一写入点 `pdf_viewer_api.ts:458` 的值就是 `deps.readCurrentPage()`，而
`deps.readCurrentPage` 本身即 `viewerSession.read().currentPage`
（`src/bridge/index.ts:48`）。换言之，读取方与写入方读的是**同一个值**，
全局只是把一个注入依赖绕了一圈暴露到 `window`。

复核 §六 第三批处置 = **Encapsulate Global Reference**。

## Decision

删除 `window.__getCurrentPage` 全局，三处内部读取全部改走注入面：

1. **`vector_page_bundle.ts`**：`getCurrentPageIndex()` 改为
   `viewerSession.read().currentPage`（该模块早已持有 `viewerSession`）。
2. **`vector_host.ts`**：新增 `configureVectorHostRuntime({ readCurrentPage })`
   注入 seam，模块级 `readCurrentPage()` helper 读取注入值；两个 staleness
   判定改调该 helper。`pdf_runtime.ts` 在 `configureVectorPageBundleRuntime`
   旁一并 `configureVectorHostRuntime`。
3. **`pdf_viewer_api.ts`**：`runPageTurnBench` 增加 `readCurrentPage` 形参，
   由 `registerPdfViewerAPI` 传入 `deps.readCurrentPage`；同时把返回类型
   `startPage/endPage` 由 `number` 订正为 `number | null`（原声明与实现不符，
   实现一直可能返回 null）。

补源码哨兵 `src/__tests__/window_global_coupling.test.ts`（4 例）：无源码
引用、无 E2E 引用、`vector_host` 走 `configureVectorHostRuntime` 且无全局、
`vector_page_bundle` 走 `viewerSession.read().currentPage`。

### 行为等价性

注入 reader 返回值与旧全局**完全同源**（均为 `viewerSession.read().currentPage`）：

- `vector_page_bundle`：旧 `getCurrentPageIndex()` 在全局缺失时返回 `null`，
  新实现 `try { viewerSession.read().currentPage } catch { null }`——正常路径
  返回同一 `currentPage`，异常路径同样返回 `null`。
- `vector_host`：旧逻辑「全局非函数 → 不 stale」，新逻辑「注入 reader 返回
  `null` → 不 stale」；且 runtime 在 `pdf_runtime` 构造期即注入，运行期恒有值。
- `runPageTurnBench`：仅基准测量，读取点语义不变。

## Consequences

- **好处**：消除复核点名的隐藏耦合；staleness 判定重新走注入面，可被单测
  注入假 reader 覆盖；`window` 全局面收窄一项（该全局此前无外部消费者，
  属纯负债）。
- **代价**：`vector_host` 新增一个模块级注入 seam（与
  `configureVectorPageBundleRuntime` 同构，沿用仓库既有 idiom）。
- **范围**：本轮**只**处理复核点名的 `__getCurrentPage` 具体违例；`window`
  上其余 30+ 个 `pdf*` 兼容绑定属**对外兼容面**（HTML/菜单/键盘调用），
  不属「内部绕过注入 deps」，不在本轮范围。

## 门禁与判读

- core 279（未触 core）/ wasm 契约 25 / vitest 193（189+4 哨兵）/ clippy
  双目标 0 warning / tsc 0 / TS 构建 0 / **全量 E2E 19/19**。
- 纯 TS 改动（无 Rust 变更），E2E 前按宪法 §6 `npm run e2e:build` 重建。

## 关联

- 复核条目：`docs/refactoring-review-2026-10-06.md` §二 隐藏耦合 / §六 第三批
  「window 全局收拢」。
- 同批前序：ADR-0028（wasm 双 API 面清退）、ADR-0029（ZOOM_STATE 写入口
  crate-private 化）。

# 重构审查报告（Fowler 坏味道目录视角）— 2026-10-06

> 本报告是 `refactor/debt-cleanup` 分支的立项依据。方法：以《重构：改善既有
> 代码的设计》（Fowler, 2nd ed）第 3 章坏味道目录为显式框架，三路并行审查
> （Rust crates / TS bridge / 测试基建与文档治理），关键指控逐条人工复核。
> 已按宪法流程落地或更正的项，在【处置】中标注。

## 总评

工程纪律显著高于平均水平：契约先行、变异校验、ADR/postmortem 与源码同批
入库。坏味道不在「烂设计」，而在两类系统性问题：① 迁移完成后脚手架未清退
（兼容 shim、双 API 面、死亡抽象）；② 一批宪法违例在热路径上存活，因守护
契约存在扫描盲区。

## 一、死门禁违例（第一批已处置）

| # | 位置 | 违例 | 处置 |
|---|---|---|---|
| 1 | `crates/pdf-viewer-ui/src/render/canvas/page.rs:269` | paint 路径无条件 `[CANVAS-DBG]` 日志（含 format! 分配） | ✅ 已删（连带三计数器），契约补扫 |
| 2 | `src/bridge/render/vector_host.ts:411` | stale 预中止无条件 console.log | ✅ 转 emitPdfDiagnostic DEBUG（ADR-0022） |
| 3 | `src/bridge/render/vector_page_bundle.ts:323` | bundle 加载 stale 中止无条件 console.log | ✅ 同上 |
| 4 | `src/main.ts:8` | dev 探针 verify_editor_bugs 无条件打进生产 bundle | ✅ 改 import.meta.env.DEV 条件动态导入，实测生产 bundle 不含 |
| 5 | `tile_layer.ts:302/708`、`zoom_controller.ts:110` | getBoundingClientRect 旁路 ViewportGeometry（热路径 4 处） | ✅ Owner 扩 `readViewportRect()` / `readPageViewportOffset()`（2026-10-07，ADR-0014 修订注记），3 处改走 owner；契约补源扫描 |
| 6 | `vector_canvas_host.ts:118-119` | backCanvas left/top 与 DetailOverlayOwner 双写者（ADR-0024 批准的时序契约） | ✅ 已合一（2026-10-12，ADR-0034）：presenter 的 detail 盒写 gated 于 `!useViewportTile`（只写主 canvas）+ 删 `applyViewportCanvasFrame` 死分支的 backCanvas raw 写；DetailOverlayOwner 成唯一写者，哨兵固化 |

## 二、主要坏味道（按书中目录）

### 重复代码 —— 最重要发现（✅ 2026-10-06 第二批已收拢）
ADR-0009/0010/0024 声称三表面「共享同一呈现公式」，实测**共享的是注释不是
代码**：`s = visual/zoom; left = rect.left × s; scale(s)` 有 **4 份内联拷贝**
（canvas_transform_owner.ts、detail_overlay_owner.ts、tile_layer.ts ×2），
两个 Owner 的 lastWritten memo 样板亦各一份。初判的 text_layer 第 5 份
**系误报**：它是构建时直接乘 displayZoom 的不同公式形状（无基矩形重缩放），
不强行收拢。**已处置**：`src/bridge/render/present_math.ts` 收拢为唯一实现
（presentScale / visualOffset / visualTransform / createMemoizedStyle），4 处
全部改走共享模块，契约 `present_math.test.ts` 钉住不变量；Owner 契约测试
零改动全过 = 行为逐字节保持。
其他：✅ Rust resolveFramePlan/takeFramePlan 函数体逐字相同 → **收敛**（2026-10-13，
ADR-0040）：私有 helper `frame_plan_response` 承载唯一包装体，两个 wasm 导出
（js_name 冻结、TS `frame_plan.ts` 两处调用）委托之，哨兵
`src/__tests__/frame_plan_wrapper_dedup.test.ts` 固化。
render_flow.ts stale-guard 块 ×5 **经取证判定不提取**（2026-10-13）：5 处
`logRenderFlow('stale.*')` 块的日志 label、staleness 条件
（`!isRenderFrameCurrent` / `!isPageProgress`）、控制流（`return` vs
`continue`）各不相同，且 `render_flow.ts` 属 §三「盲区宿主」，提取会把逐处
不同的守卫意图藏进带参数的 helper，属**设计变更而非安全重构**——判定不做。

### 过长函数 / 过大模块
TS：✅ renderVectorPageWithPlan 508 行（vector_host.ts:338-845，含 233 行内嵌
闭包）→ **拆毕**（2026-10-12，ADR-0035）：233 行 `renderLayer` 闭包 Extract
Function 为模块级 `renderVectorLayer` + Introduce Parameter Object
（`VectorLayerRenderContext`），主函数降至 283 行；其余未动——createTileLayer
644、createPdfViewerRuntime 594；
✅ renderViewportProgressiveIfNeeded 18 参（15 个可选位置参数）→ **收敛为
参数对象**（2026-10-12，ADR-0036）：`ViewportProgressiveRenderParams`，签名单
`params`、顶部同名解构，函数体逐字节不动。**余项判定**（2026-10-12 取证）：
`createTileLayer` 644 与 `createPdfViewerRuntime` 594 均为**闭包工厂 / 组合根**
——内嵌 ~19 个方法共享 ~16 项可变状态（`createTileLayer`）或大量晚绑定的
`createXxx({…})` 互引（`createPdfViewerRuntime`）。Extract Function 无密封
边界（每个内嵌方法读写多项共享状态），强行提取须把整套可变状态穿参传入，
属**设计变更而非安全重构**，且在最高风险区（tile 呈现路径）。**判定：暂不动**
（收益/风险比不成立），非「待办」而是「经取证判定不做」。Rust 仅 3 个
超 300 行：parse_content_stream 603、build_vector_page_model_from_display_list
379、build_frame_plan_result 312（混 render_reason/gesture/DPR 预算/缓存键
四职责）。**处置：第二批 Extract Function + Introduce Parameter Object。**
✅ build_vector_page_model_from_display_list **拆毕**（2026-10-14，ADR-0042）：
纯函数（入参仅 `&PageDisplayList`，无 doc/全局态/IO），按 Phase 缝 Extract
Function 为 `aggregate_text_runs` / `infer_layout_blocks` / `compress_palette`，
主函数 433 → 55 行；4 例 `#[cfg(test)]` 行为契约钉住聚合/分块/调色板语义。
✅ build_frame_plan_result **拆毕**（2026-10-15，ADR-0044）：取证确认是**纯规划器**
（`grep 'zoom_state\.\w* ='` 空——只读不回写 `target_zoom`，ADR-0019），头/尾两簇
Extract Function + Introduce Parameter Object——`resolve_render_inputs`
（`RenderInputs`：reason 归一化 / stable 帧判定 / DPR 预算 / 渲染缩放）与
`resolve_cache_keys`（`CacheKeyInputs`：base/detail 键选择）；主函数 322 → 263 行
（中段几何/present 编排不属点名职责，保留内联）；4 例 wasm-bindgen 行为契约。
**余项判定**（2026-10-15 取证）：`parse_content_stream` 是巨型 `match op_str`
状态机（唯一大块 `Do` arm 含 XObject/图像/Form **递归**，需穿 7 个可变参数），
属**最高风险区**，需专门取证（热路径洁净受 ADR-0013/0022 约束），**判定不做**
（收益/风险比不成立）。复核所提「Introduce Parameter Object」对已拆各块：
`build_frame_plan_result` 适用（头/尾各收敛为参数对象）；`build_vector_page_model`
不适用（三块各自闭合，强行引入属过度设计）。
过大模块仅 vector_host.ts 1142 行（三职责）。

### 神秘命名
zoom 子系统 4 名并存（zoom_host/zoom_interaction/zoom_state 别名已成事实主
名）；decision.rs 与 zoom_decide.rs 一字之差；tile_v2/tile_cache_legacy 用
版本号当语义；4 个同名 plan_builder.rs；getLastDisplayZoom 实为 231 行状态
机。**处置：第三批。** **部分已清退**（2026-10-08）：zoom 别名 + decision
一字之差（ADR-0031）；tile 版本号命名（ADR-0032）。

### 死代码 / 夸夸其谈通用性
**已删**（本分支）：core render/renderer.rs 的 PdfRenderer trait +
DrawCommand（trait impl 不触发 dead_code lint，故 0-warning 下存活）、
canvas/renderer.rs 的孤儿 trait impl 与 3 个私有 helper、TS 的
renderVectorPage / resetMainCanvasTransformOwner / hasVectorPageBundle /
isPageBundleCached / tileFacade.isReady / renderApi.renderPage /
stepProgressiveRender（onscreen）、verify_editor_bugs 生产导入。
**已清退**（2026-10-12，ADR-0038）：onscreen 渐进渲染面的 **Rust 侧** 整条
清退——`renderPage` / `stepProgressiveRender` wasm 导出 +
`renderFacadeRenderPage` / `renderFacadeStepProgressive` 包装 +
`progressive_workflow` 的 onscreen 实现 + `CanvasRenderer::new_hijacked`
（孤儿构造器）。第一批（fc03940）只删了 TS 适配器半边；哨兵
`src/__tests__/onscreen_progressive_retirement.test.ts` 固化，offscreen +
lifecycle 面全保留（§五 #3）。
**已清退**（2026-10-13，ADR-0039）：残余两个 glob 再导出 shim 清退——
`viewport_culling.rs`（+ 一条零调用方的 `bbox_intersects` 再导出）与
`render/layer_cache.rs`（ADR-0032 改名产物）。9 处 UI 调用点迁移 canonical
core 路径，删模块声明，哨兵 `src/__tests__/residual_shim_retirement.test.ts`
固化；ADR-0032 哨兵同步订正。**至此 §二「纯 re-export shim」条目归零**
（`api.rs` 为文档化的 umbrella 发现点，非 shim）。
**已清退**（2026-10-11，ADR-0033）：18 个 UI 侧纯再导出 shim 文件全部删除
（`dom_projection`/`style_mapper`/`viewport_refresh`/`models`/`runtime` +
`render/{frame_cache,layer,effective_page_plan,prepared_scene,progressive}` +
`present/plan` + `editor/{debug_trace,engine_state,replacement_region,
replacement_snapshot}` + `common/{bbox,debug,sanitize}`），69 处调用点迁移
canonical core 路径，哨兵 `src/__tests__/shim_module_retirement.test.ts` 固化。
（tile 两个 shim 已于 ADR-0032 先行清退。）
**已清退**（2026-10-08，ADR-0028）：9 处
`#[allow(deprecated)]`（双 API 面症状）连同 9 个旧 `get*` 导出一并删除，
4 处真实调用迁移到 `read*`，哨兵
`src/__tests__/wasm_deprecated_surface.test.ts` 固化「旧路径无调用方」。
**已清退**（2026-10-08，ADR-0031）：zoom 三别名（`zoom_host`/
`zoom_interaction`/`zoom_state`）+ `decision.rs` 再导出 hub——11 处调用迁移
canonical `render::zoom::` facade，`decision.rs` 物理删除，哨兵
`src/__tests__/zoom_alias_retirement.test.ts` 固化。

### 隐藏耦合
window 全局 30+ 个、三套命名并存（__pdf* / __PDF_* / 无前缀）；vector_host
绕过注入 deps 直读 window.__getCurrentPage 判 stale。Rust 约 15 处
thread_local 藏在非 *_store.rs 文件。**处置：第三批（Encapsulate Global
Reference + thread_local 归位）。** **已清退**（2026-10-08，ADR-0030）：
点名违例 `window.__getCurrentPage` 已删——该全局无任何外部消费者，纯内部
耦合通道；3 处内部直读（vector_host ×2 staleness、vector_page_bundle 资产
角色、runPageTurnBench ×3 基准）全部改走注入面。window 上其余 `pdf*` 兼容
绑定属对外兼容面（HTML/菜单/键盘调用），不在本轮范围。

## 三、测试基建

四层实测：core 274 / wasm-pack 24 / vitest 28 文件 165 用例 / E2E 31 spec
（zoom_* 24）。结构性问题：
1. **探针与契约 1:1 混跑**：14 个零断言测量探针被宪法门禁 zoom_*.spec.ts
   glob 一并当验收跑。建议搬 tests/e2e/probes/ 退出门禁。
2. **wasm 层最薄（24）且 CI 完全不跑**——五条宪法门禁 CI 只守 3 条。
3. **源码 grep 契约是重构阻力点**：readFileSync 断言实现形状的测试（如
   render_entry_single_request）使提取函数级别的重构也会打碎它们，应逐步
   换行为契约。
4. 盲区：tile_layer / vector_host / render_flow 三宿主零直测，全靠 E2E 兜底。

## 四、文档与仓库卫生

- docs/ 顶层 33 篇约 44% 是 5-6 月已完成时代的化石，docs/archive/ 未收编。
- 三处活矛盾：ZOOM_ARCHITECTURE_SPEC 仍以被 ADR-0008 取代的 ADR-0007 为前提；
  AGENTS.md 指向被 guide/README 宣布取代的 development-guide.md；根 CONTEXT.md
  与 docs/CONTEXT.md 双词汇表。
- 数字漂移：宪法 271 → 实际 274；HANDOFF「22 spec」→ 实际 31。
- 跟踪残留：tools/msedgedriver/ 80MB（含 .bak147）——2026-10-07 处置为 git
  untrack + .gitignore（exe 留盘供本地 E2E）；**icon.jpg / test.pdf / ocr*.ps1
  零引用已删**（2026-10-13，ADR-0041）：四文件 git tracked 且全仓库零引用，
  哨兵 `src/__tests__/root_residue_cleanup.test.ts` 固化。
- 根目录 29 份陈旧 log + 2 张 tmp_repro_*.png 已按宪法§四清理（本分支）。

## 五、审查误报更正（复核的价值）

1. **tile_cache_legacy 不是死代码**：初判「469 行仅被 shim 引用」——实际它
   是活实现，HostPresentState / FrameCacheStoreResult / BaseLayerCacheEntry
   等经 tile_cache.rs shim 被 frame_cache / plan_builder / present_store /
   workflow（+2 测试）消费。坏味道是「名字撒谎 + shim」非死代码，处置改为
   tile_v2/legacy 命名整肃。**已完成**（2026-10-08，ADR-0032）：`tile_v2.rs`
   →`tile.rs`、`tile_cache_legacy.rs`→`layer_cache.rs`，删 core 说谎 shim 与
   UI 过度导出 shim，消费者直引 canonical。
2. **stageViewportCanvasFromSource 不是死代码**：vector_host.ts:634/719 在
   用；它是与 presentViewportCanvasFromSource 同签名的纯转发别名，属改名合并
   候选（第二批）。**已合并**（2026-10-12，ADR-0037）：删除别名声明，2 处调用
   点（现位于提取后的 `renderVectorLayer` 内）改调 canonical
   `presentViewportCanvasFromSource`，哨兵固化。
3. **stepProgressiveRenderOffscreen 在 vector_worker.ts:111 在用**：只能删
   onscreen 版。**已清退**（2026-10-12，ADR-0038）：第一批（fc03940）只删了
   TS 适配器半边，Rust 侧 onscreen 面（`renderPage` / `stepProgressiveRender`
   wasm 导出 + `renderFacadeRenderPage` / `renderFacadeStepProgressive` 包装 +
   `progressive_workflow` 的 onscreen 实现 + `CanvasRenderer::new_hijacked`）
   整条清退，哨兵 `src/__tests__/onscreen_progressive_retirement.test.ts` 固化；
   offscreen + lifecycle 面全保留。

4. **msedgedriver 非零引用（2026-10-07 治理项更正）**：初判
   「tools/msedgedriver/ 零引用」——实际 `wdio.conf.ts` 硬依赖它
   （链路 wdio → tauri-driver → msedgedriver → WebView2，缺失即
   throw）。「出库」落地为 git untrack + .gitignore + `.bak147` 删除
   + 报错信息带恢复指引；exe 本体留盘，本地 E2E 不受影响。
5. **探针名单口径（2026-10-07 治理项更正）**：§三.1 的「14 个零断言
   探针」按仓库命名惯例（`*_probe.spec.ts`）实证为 **12 个**（10 个
   完全零断言 + 2 个仅采样 sanity 守卫 throw、无验收牙），已搬
   `tests/e2e/probes/`；另 `expect(` 计数不可作探针判据——契约
   （`zoom_wheel_raf_behavior` 等）同样零 `expect`、以 throw 断言。
   「14」应为 2026-10-06 时点含已更名/删除文件的口径。

## 六、批次规划

- **第一批（本分支已落地）**：热路径违例清除 + 契约补盲 + 死代码清退 + 根
  目录卫生 + 宪法数字修正。
- **第二批（结构）**：✅ 呈现公式收拢 present_math（2026-10-06）；✅ backCanvas
  left/top 双写者合一——presenter 的 detail 盒写让位 DetailOverlayOwner 单写者，
  哨兵固化（2026-10-12，ADR-0034）；✅ 拆 renderVectorPageWithPlan——233 行
  `renderLayer` 闭包 Extract Function 为模块级 `renderVectorLayer` +
  `VectorLayerRenderContext` 参数对象，主函数 508→283 行，哨兵固化（2026-10-12，
  ADR-0035）；✅ renderViewportProgressiveIfNeeded 位置参收敛为
  `ViewportProgressiveRenderParams` 参数对象，哨兵固化（2026-10-12，ADR-0036）；
  ✅ 清退 `stageViewportCanvasFromSource` 纯转发别名——2 处调用点改调 canonical
  `presentViewportCanvasFromSource`，哨兵固化（2026-10-12，ADR-0037）；
  ✅ 清退 onscreen 渐进渲染面的 Rust 侧——第一批只删了 TS 适配器半边，
  `renderPage` / `stepProgressiveRender` wasm 导出 + facade 包装 +
  `progressive_workflow` 实现 + `new_hijacked` 孤儿构造器整条删除，哨兵固化
  （2026-10-12，ADR-0038）；
  ✅ RENDER_STATE<serde_json::Value> 类型化——`RENDER_STATE:
  RefCell<HostRenderState<FramePlanResult>>`，消灭热路径 JSON 中转（实已完成：
  commit `18bf147`；本条目 2026-10-12 复核确认，清理「陈旧」标注）。
- **第三批（抽象补全）**：✅ ViewportGeometry 补 `readViewportRect()` /
  `readPageViewportOffset()`（2026-10-07，消 §一.5 的 4 处热路径旁路）；
  ✅ deprecated 双 API 面清退——9 旧 `get*` 导出 + 9 处 `#[allow(deprecated)]`
  删除，4 处调用迁移 `read*`，哨兵固化（2026-10-08，ADR-0028）；✅ ZOOM_STATE
  写入口 pub(crate) 化——zoom_store 全项收 crate 内 + 删暴露出的死方法 as_str
  （2026-10-08，ADR-0029，code section 与基线逐字节同一证零运行时影响）；
  ✅ window 全局收拢（具体违例）——删 `window.__getCurrentPage`，3 处内部直读
  改走注入面（vector_page_bundle 走 viewerSession、vector_host 新增
  configureVectorHostRuntime、runPageTurnBench 走 deps.readCurrentPage），
  哨兵固化（2026-10-08，ADR-0030；注：window 上其余 pdf* 兼容绑定属对外
  兼容面，不在本轮范围）；✅ zoom 三别名（zoom_host/zoom_interaction/
  zoom_state）+ decision.rs 再导出 hub 清退——11 处调用迁移 canonical
  `render::zoom::` facade，文件物理删除，哨兵固化（2026-10-08，ADR-0031）；
  ✅ tile 版本号命名整肃——`tile_v2.rs`→`tile.rs`、`tile_cache_legacy.rs`
  →`layer_cache.rs`，删 core/UI 两个说谎 shim，core+UI 共 9 处引用迁移
  canonical，哨兵固化（2026-10-08，ADR-0032）；
  ✅ 其余 shim/别名清退——18 个 UI 侧纯再导出 shim 文件删除、69 处调用点迁移
  canonical core 路径，哨兵固化（2026-10-11，ADR-0033）；
  ✅ 残余 glob 再导出 shim 清退——`viewport_culling.rs` 与
  `render/layer_cache.rs` 删除、9 处调用迁移 canonical core 路径，哨兵固化
  （2026-10-13，ADR-0039）。

# ADR-0055: Viewport Geometry Invalidation and Responsive Centering

## 状态
已接受 (Accepted)

## 背景
在桌面端全屏/大窗口环境下，打开 PDF 文件后页面向左偏斜，左侧离侧栏仅约 180px，右侧留下近 1000px 巨大空白。排查发现多项几何与生命周期联动断裂：
1. `ViewportGeometry` 单例内永久缓存旧尺寸，打开文件时未调用 `invalidateViewportGeometry()`。
2. 窗口 resize 和侧栏 300ms CSS 过渡缺乏自动检测，未调度重排。
3. `render_flow.ts` 在位图无需重新光栅化（`!scheduled`）时，漏掉了非 zoom 场景下的几何提交（`commitRenderedFrame`）。
4. Rust 端 `plan_builder.rs` 的光标锚定 `anchored` 误作用于非 zoom 场景，导致旧偏移 182.5px 永久覆盖实时居中计算。

## 决策
1. **统一视口响应式绑定（`src/bridge/viewer/viewport_resize.ts`）**：
   - 监听 window `resize` 与滚动容器的 `ResizeObserver`，捕获任何视口尺寸变化及 CSS 过渡动画结束。
   - 变化发生时立即失效 `ViewportGeometry` 缓存，并在下一动画帧防抖触发渲染调度器。
2. **打开流程失效视口**：
   - 在 `openTextPdfFlow` 与 `main.ts` 入口显式调用 `invalidateViewportGeometry()`，确保按当前窗口测量视口可用宽度。
3. **几何提交全覆盖**：
   - 在 `render_flow.ts` 中，当 `!scheduled && plan` 且 `renderReason === 'default'` 时，统一调用 `deps.commitRenderedFrame(plan)`，将计算出的居中偏移量实时写入 DOM。
4. **Rust 端 `anchored` 权限界定**：
   - 在 `crates/pdf-viewer-ui/src/present/plan_builder.rs` 中，明确将 `anchored` 限制在 `render_reason == "zoom"` 的滚轮手势阶段；非 zoom 渲染始终以 `compute_viewport_layout_result` 实时水平居中。

## 结果
- 无论以何种窗口尺寸启动应用、何时最大化/缩放窗口、何时折叠/展开侧栏、何时点击打开 PDF，页面均在可用视口内保持精确水平居中（实机 WebView2 测量 delta 为 0px）。
- 全量 TS 契约测试、Rust 核心单测、WASM 构建与 E2E 居中规格全部通过。

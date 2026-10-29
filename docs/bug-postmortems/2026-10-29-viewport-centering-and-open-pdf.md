# 2026-10-29 复盘：大窗口全屏下 PDF 偏左不居中缺陷

## 现象
用户在桌面端（如 2048x1089.60 分辨率窗口）启动应用并打开 PDF 时，页面偏向左侧（左侧留白约 180px，右侧留下近 1000px 巨大空白），未能如预期在视口正中居中显示；且在窗口放大/调整尺寸或侧栏折叠时，页面依然固定在旧的左偏位置。

## 根因定位与证据链
1. **`ViewportGeometry` 闭包缓存锁死**：
   - 启动时窗口默认 1200x800，减去侧栏 240px，初次 `ViewportGeometry.read()` 测量得到 960x696，并缓存入 `cached`。
   - 打开文件（`openTextPdfFlow`）时，未调用 `invalidateViewportGeometry()`，导致新打开文件仍沿用旧视口 960px 计算布局。
2. **非手势渲染（Non-Zoom Renders）缺少几何提交**：
   - 在 `render_flow.ts` 中，当位图不需要重新光栅化（`!scheduled`）时，原逻辑仅在 `renderReason === 'zoom'` 时才执行 `deps.commitRenderedFrame(plan)`。
   - 当视口 resize 或发生非 zoom 刷新时，虽然 `plan` 计算出了新的 `hostWidth` 和 `contentLeft`，但完全没有提交到 DOM，导致 DOM `container.style.left` 保持旧值。
3. **Rust 端 `visual_layout` 覆盖居中计算**：
   - 在 `crates/pdf-viewer-ui/src/present/plan_builder.rs` 中，`anchored` 仅检查了 `(visual.display_zoom - render.display_zoom).abs() < 0.001`，未限制在 `render_reason == "zoom"` 滚轮手势阶段。
   - 首帧保存了 182.5px 偏移后，后续只要 zoom 仍为 1.0，无论视口多宽，`anchored` 均强行覆盖居中计算，恒定返回 182.5px。
4. **缺乏全局视口响应式监听**：
   - 窗口 resize、侧栏折叠过渡动画（300ms）缺乏全局尺寸监听与重排联动机制。

## 修复措施
1. **响应式视口监听与重排（`src/bridge/viewer/viewport_resize.ts`）**：
   - 注册 `window.addEventListener('resize')` 与针对滚动容器的 `ResizeObserver`，捕获窗口调整和侧栏 300ms 过渡动画，防抖触发 `invalidateViewportGeometry()` 并请求布局渲染。
   - 在侧栏折叠按钮及 `transitionend` 处联动触发重排。
2. **打开流程强制失效视口缓存**：
   - 在 `src/main.ts`、`src/bridge/document/pdf_document_runtime.ts` 及 `src/bridge/viewer/pdf_runtime.ts` 的打开 PDF 流程入口调用 `invalidateViewportGeometry()`。
3. **非光栅化几何更新提交**：
   - 在 `render_flow.ts` 中，当 `!scheduled && plan` 且 `renderReason === 'default'` 时，同样提交 `commitRenderedFrame(plan)`，使 DOM `style.left` 立即更新为居中值。
4. **Rust 端 `anchored` 仅限 zoom 手势**：
   - 在 `plan_builder.rs` 中明确只有 `render_reason == "zoom"` 时才读取 wheel 锚定偏移；非 zoom 渲染始终以 `compute_viewport_layout_result` 实时计算水平居中，并更新 `visual_layout`。

## 验证结论
- **TS 契约测试**：`src/__tests__/viewport_centering_contract.test.ts` 飘红后转绿。
- **全量门禁**：54 个测试套件，282 个单测全绿；`cargo test -p pdf-viewer-core` 289 个单测全绿。
- **WebView2 实机 E2E 测试**（`tests/e2e/specs/desktop_open_and_centering.spec.ts`）：
  - 打开 PDF 首帧：`expectedCenterLeft = 415`, `canvasLeft = 415`, `delta = 0`。
  - 折叠侧栏后：`expectedCenter = 295`, `canvasLeft = 295`, `delta = 0`。
  - 动态改变窗口尺寸至 1500x900：`expectedCenter = 565`, `canvasLeft = 565`, `delta = 0`。
  - 居中误差在全场景下严格收敛为 0px。

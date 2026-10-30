# ADR-0057: 文本格式化工具栏单写者状态同步与首帧滚动条几何居中补偿

## 状态
已接受 (Accepted)

## 背景
在桌面端实机（WebView2 环境）排查和真实简历 PDF 加载验证中，发现了两项关键的交互与几何一致性缺陷：
1. **格式化工具栏状态失步与调色板冲掉**：
   - 顶部/次级工具栏中的 Bold (`B`)、Italic (`I`)、Underline (`U`)、Color 等格式按钮在切换编辑模式或点击已有文本段落时，原本硬编码为 `false`，未从 WASM 内核 `readFormatState()` 读取当前段落的真实排版样式。
   - 当用户在编辑模式下但尚未聚焦段落（`activeTarget` 为 null）时，`syncFormatButtons()` 强行将调色板颜色设为 `#111827`，导致用户预选的画笔颜色被暴力冲掉。
2. **文档首帧垂直滚动条引入的 7.5px 居中偏差**：
   - 当打开一个高度大于视口的 PDF 页面时，初态 `pdf-scroll-container` 内部无滚动条（clientWidth = 960px），页面计算出的水平居中 left = 182.5px。
   - 页面渲染撑出 Windows 默认 15px 垂直滚动条后，视口宽度缩小至 945px，正确的水平居中 left 应为 175px。
   - 之前 `pdf_document_runtime.ts` 的 `measuredVp` 读取位于 `renderCurrentPage()` 之后，导致两端测量的宽度相同，未能捕获由垂直滚动条撑出引入的 7.5px（即 15px 差额的一半）偏右几何偏差。

## 决策
1. **格式化工具栏单写者状态闭环**：
   - 在 `src/bridge/editor/api.ts` 导出并规范化 `readFormatState(): ActiveEditorFormatState | null`，统一底层契约（摒弃废弃的 `getFormatState` 前缀）。
   - 在 `src/bridge/editor/index.ts` 改造 `syncFormatButtons()`，优先从 WASM 状态读取粗体、斜体、下划线及对齐方式；fallback 分支不再强制覆写调色板颜色，尊重用户的画笔选择。
   - 在 `syncTargets()` 的编辑激活分支实时调用 `syncFormatButtons()`，保证光标点击段落时工具栏即时高亮回显。
2. **首帧滚动条几何失效与自适应重对齐**：
   - 在 `src/bridge/document/pdf_document_runtime.ts` 的 `openTextPdfFlow` 中，在首帧渲染前记录 `initialWidth = scroller.clientWidth`。
   - 首帧渲染后检测 `Math.abs(initialWidth - scroller.clientWidth) > 1.5`，若检测到垂直滚动条出现导致容器净宽改变，立即触发 `invalidateViewportGeometry()` 并进行二次微重排，使页面精准落在居中轴线（delta <= 1.5px）。

## 结果
- 无论进入编辑模式还是点击带有样式的文本段落，Bold、Italic、Underline 及调色板颜色均与内核编辑状态严格双向同步。
- 打开长文档首帧垂直滚动条出现后，自适应居中算法自动完成微补偿，实机居中误差收敛至 0px。
- 全量门禁（Vitest 57 files / 294 passed、WASM 29 passed、Core 289 passed、Clippy 0 warning、E2E 4/4 组测试）全量绿灯。

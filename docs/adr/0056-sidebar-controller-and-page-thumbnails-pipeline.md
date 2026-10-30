# ADR-0056: 侧边栏单写者架构、页面缩略图导航与交互补齐

## 状态
已接受 (Accepted)

## 背景
此前桌面端左侧导航栏（Thumbnails、Outline、Bookmarks）处于占位与散乱事件监听状态：
1. **缩略图缺失**：打开 PDF 文档后，侧边栏缩略图容器为空占位，用户无法直观预览文档所有页面，亦无法点击跳转。
2. **缺乏单写者（Single Writer）**：`main.ts` 直接以内联 HTML 字符串重写 `pdf-thumbnails-container`，违反架构宪法（ADR-0010/0011 铁律），Tab 切换会彻底丢失原有状态。
3. **折叠展开割裂**：顶部缺少直观的侧边栏切换按钮，仅底部有一个小箭头；底部点击折叠后，页面未能即时重新居中排版。
4. **书签功能缺失**：点击书签 Tab 仅显示静态占位文本，无法为当前阅读页面添加快速书签。
5. **快捷键与打印支持**：`Ctrl+P` 快捷键未接入，且打印应严格遵守 ADR-0054 的非阻塞交互规范。

## 决策
1. **建立侧边栏单写者控制器（`src/bridge/viewer/pdf_sidebar.ts`）**：
   - 统管侧边栏状态（Tab 模式、缩略图列表、页面高亮、书签数据与折叠几何）。
   - 严禁外部直接以 innerHTML 散落操作容器。
2. **缩略图流水线与渲染提交联动**：
   - 在 `render_flow.ts` 渲染提交并更新页码指示器时，同步通知 `sidebarController.syncDocumentPages(session.pageCount, targetPageIndex)`。
   - 切换页面时仅更新当前缩略图项目的 `.active` 状态与可视区滚动，不销毁重整 DOM 树。
   - 点击缩略图即时触发 `goToPage(pageIndex)` 快速跳转。
3. **书签管理功能**：
   - 提供快速一键书签功能（添加当前页），并在书签列表中展示页面标题与跳转按钮，支持随时删除。
4. **顶部与底部双向侧边栏折叠**：
   - 在主导航栏左侧新增 `#pdf-sidebar-toggle-top-btn`，与底部的 `#pdf-sidebar-toggle-btn` 一同委托至 `sidebarController.toggleSidebar()`。
   - 切换折叠状态时立即调用 `invalidateViewportGeometry()` 并触发重排，确保主内容区平滑自适应居中。
5. **非阻塞打印与快捷键**：
   - 在 `pdf_keyboard.ts` 补充 `Ctrl+P` 快捷键，触发 ADR-0054 规范的非阻塞打印反馈，不挂起 WebView2 会话。

## 结果
- 无论打开单页或多页 PDF 文档，侧边栏自动生成完整的页面缩略图网格，高亮当前所在页面；点击任意缩略图精准跳转。
- 书签管理、侧栏双向折叠顺畅无卡顿。
- 全量单元契约测试（56 files, 292 passed）、WASM 测试（29 passed）、Rust 核心测试（289 passed）与 E2E 规格（4/4 passed）全部通过。

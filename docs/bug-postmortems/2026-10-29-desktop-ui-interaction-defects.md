# 桌面端界面交互与快捷键接线缺陷复盘（2026-10-29）

## 1. 缺陷概述

在通过 WebView2 对桌面端（`pdf-viewer-standalone`）主导航栏、副工具栏、左侧边栏、快捷键系统及 AI 助手配置面板进行全量交互探测时，发现 5 处严重影响使用体验的交互与状态同步缺陷：

1. **AI 助手 API Key 编辑器永久无法呼出**：点击 `#pdf-ai-key-edit-btn` 无任何响应，输入框始终隐藏，阻断用户配置 Gemini API Key。
2. **左侧边栏选项卡（Thumbnails / Outline / Bookmarks）无交互响应**：点击后激活类名不切换，内容区域永久停留在默认缩略图空白占位符。
3. **全局快捷键缺失 `Ctrl+S`（保存）与 `Escape`（退出编辑 / 关闭查找）**：按下 `Ctrl+S` 无法保存文档编辑，按下 `Escape` 无法退出段落编辑态或关闭查找栏。
4. **Draw 与 Print 按钮调用同步 `window.alert` 挂起渲染进程**：在 WebView2 桌面环境中触发系统级模态对话框，挂起事件循环与 IPC。
5. **AI 助手输入框在发送/清空后内联高度未复位**：多行输入后高度未重置回默认单行高度。

## 2. 根因分析

### 2.1 AI Key 编辑器早退
在 `src/bridge/ai/resume_ai_panel_state_view.ts` 中：
```ts
const keyCompactActions = getElement<HTMLElement>('pdf-ai-key-compact-actions');
if (!apiKeyInput || !keyEditor || !keyCompactActions || !keySummary || !cancelKeyEditButton) {
  return;
}
```
`index.html` 中的结构为：
```html
<div id="pdf-ai-key-summary">
    <span id="pdf-ai-key-summary-inline">...</span>
    <button id="pdf-ai-key-edit-btn" class="link-btn">Edit</button>
</div>
```
DOM 中根本不存在 `#pdf-ai-key-compact-actions`，导致 `keyCompactActions` 恒为 `null`，守卫恒成立提前退出，`keyEditor.style.display` 永远无法变更为 `'flex'`。

### 2.2 侧边栏选项卡未监听
`index.html` 中定义了 3 个具有 `.sidebar-tab` 类的按钮，但 `src/main.ts` 中完全没有查询 `.sidebar-tab` 或绑定任何点击事件。

### 2.3 快捷键分发器遗漏核心按键
`src/bridge/viewer/pdf_keyboard.ts` 的 `createPdfKeyboardShortcutHandler` 中：
- `key === 's'` 分支未拦截 `event.ctrlKey || event.metaKey`，未委派 `deps.save()`；
- `navKey === 'Escape'` 分支不存在，未委派 `deps.exitTextEditMode()` 或 `deps.closeFind()`。

### 2.4 同步 `alert` 挂起主线程
`src/main.ts` 直接对未就绪的 Draw 与 Print 绑定了 `alert('...')`，与现代无阻塞 UI 架构相悖。

## 3. 修复措施

1. **对齐 API Key 视图宿主**：在 `resume_ai_panel_state_view.ts` 中以 `#pdf-ai-key-summary`（或可选的 `#pdf-ai-key-compact-actions`）为切换目标，编辑态隐藏 summary、展示 keyEditor。
2. **接入侧边栏 Tab 切换**：在 `main.ts` 中为 `.sidebar-tab` 增加统一单写者事件监听，同步 `.active` 样式并按 tab 类型展示对应的内容容器或空状态提示。
3. **补齐 `Ctrl+S` 与 `Escape` 快捷键**：
   - `pdf_keyboard.ts` 的依赖中新增 `save?: () => void`、`closeFind?: () => void`、`exitTextEditMode?: () => void`；
   - 监听 `Ctrl+S` 并 `event.preventDefault()` 调用 `save()`；
   - 监听 `Escape` 优先关闭查找栏，若编辑激活则退出文本编辑。
4. **优雅降级未就绪功能**：移除同步 `alert`，改为在路径栏或状态区给出非阻塞提示。
5. **重置输入框高度**：在 `handleSendMessage` 与 `clearChat` 后将 `input.style.height = ''`。

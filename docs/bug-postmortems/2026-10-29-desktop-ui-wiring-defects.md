# 桌面端 UI 控件接线与交互状态失配取证报告（2026-10-29）

会话：ADR-0052 落地后的桌面端实机 WebView2 E2E 交互探针测试（ADR-0053）。

## 症状

通过 `tauri-driver + WebdriverIO + WebView2` 启动桌面端 `target/debug/pdf-viewer-standalone.exe` 并加载 `tests/e2e/fixtures/multipage.pdf`，对顶栏、副工具栏、查找栏、AI 面板、左侧边栏和编辑器进行逐项点击/键盘取证，发现 7 项桌面端 UI 失效：

1. **AI 助手按钮点击无反应，且面板状态栏乱码**：点击 `#pdf-ai-toggle-btn` 后 `#pdf-ai-panel` 的 `style.display` 仍为 `"none"`；面板内 `#pdf-ai-doc-meta` 文本为 `"范围: 当前页 · ? 1 / 4 页"`。
2. **放大/缩小按钮第 2 次点击下拉框变空，第 3 次点击缩放归位 100%（`NaN`）**：从 `100%` 连续点 `#pdf-zoom-in-btn`：第 1 次 `1.25`（正常）→ 第 2 次 `wasmZoom=1.5` 但 `zoomSelect.value=""`、`selectedIndex=-1` → 第 3 次 `wasmZoom=1.0`（回退到 100%），再点 `#pdf-zoom-out-btn` 仍卡在 `1.0`。
3. **查找栏（`#pdf-find-container`）全面瘫痪**：按 `Ctrl+F` 查找栏不弹出（`display: "none"`）；点击 `#pdf-search-btn` 弹出后输入 `"Page"`，计数保持 `"0 / 0"`，页面高亮框数量为 `0`；点击 `#pdf-find-next-btn` 无反应；点击 `#pdf-find-close-btn` 无法关闭查找栏。
4. **格式化工具栏（`#format-toolbar`）永久死锁 + 模式切换（Select / Hand / Add Text）状态分裂**：开启 `Add Text` 并进入段落编辑时，`#format-toolbar` 仍保持 `opacity: 0.5; pointer-events: none`；在 `Add Text` 开启时点击 `#pdf-select-mode-btn`，按钮切回 Select 高亮，但页面段落编辑热区未卸载（`targetBoxesStillVisible: 1`），点击页面仍进入编辑器；再次点击 `#pdf-add-text-btn` 则三个模式按钮全部熄灭。
5. **页码输入框（`#pdf-current-page-input`）输入回车不跳页**：输入 `"3"` 并触发 `change` / `Enter`，文档仍停留在第 1 页（`currentPage=0`）。
6. **高亮按钮（`#pdf-highlight-btn`）弹占位 `alert` 且缺挂载层**：点击弹 `alert('Highlight tool coming soon.')`，且 `#pdf-page-container` 中不存在 `#pdf-annotation-overlay` 与 `#pdf-annotation-target-overlay`。
7. **左侧边栏折叠（`#pdf-sidebar-toggle-btn`）溢出**：折叠后 `overflow: visible` 且残留右边框（`collapsedWidth: "0.8px"`）。

## 取证数据（WebView2 实时探针快照）

```json
{
  "aiToggleTest": {
    "beforeDisplay": "none",
    "afterFirstClickDisplay": "none",
    "metaText": "范围: 当前页 · ? 1 / 4 页"
  },
  "zoomButtonTest": [
    { "step": "reset-1.0", "selectValue": "1.0", "selectedIndex": 2, "wasmZoom": 1 },
    { "step": "zoom-in-1", "selectValue": "1.25", "selectedIndex": 3, "wasmZoom": 1.25 },
    { "step": "zoom-in-2", "selectValue": "", "selectedIndex": -1, "wasmZoom": 1.5 },
    { "step": "zoom-in-3", "selectValue": "", "selectedIndex": -1, "wasmZoom": 1 },
    { "step": "zoom-out-1", "selectValue": "", "selectedIndex": -1, "wasmZoom": 1 }
  ],
  "findBarTest": {
    "containerDisplayAfterCtrlF": "none",
    "containerDisplayAfterBtnClick": "flex",
    "resultsTextAfterInput": "0 / 0",
    "overlayMatchesCount": 0,
    "resultsTextAfterNextClick": "0 / 0",
    "containerDisplayAfterCloseBtnClick": "flex"
  },
  "toolbarModeTest": {
    "afterAddTextClick": {
      "addTextBtnActive": true,
      "formatToolbarOpacity": "0.5",
      "formatToolbarPointerEvents": "none",
      "targetBoxesCount": 1
    },
    "afterSelectClickFromAddText": {
      "addTextBtnActive": false,
      "selectBtnActive": true,
      "targetBoxesStillVisible": 1,
      "targetLayerDisplay": "block"
    },
    "afterSecondAddTextClick": {
      "addTextBtnActive": false,
      "handBtnActive": false,
      "selectBtnActive": false,
      "targetBoxesCount": 0
    }
  }
}
```

## 根因

所有 7 个问题均源于 **`src/main.ts` / `index.html` 宿主壳层与 `src/bridge/` 控制器之间的双写者冲突或 DOM ID 契约断裂**：

1. **AI 面板双写者抵消**：`src/main.ts` 对 `#pdf-ai-toggle-btn` 绑定了 `addEventListener('click', ...)` 直接反转 `aiPanel.style.display`；而 `resume_ai_controller.ts` 又在同一按钮上绑定了 `toggleButton.onclick = () => this.togglePanel()`。一次点击触发两次反转，状态归零。
2. **Zoom Select 双写者覆盖**：`api.setZoom()` 已通过 `syncZoomSelect()` 同步了 `<select>`（预设项 `"1.5"` 或动态项 `"1.750"`），但 `src/main.ts` 紧接着把 `zoomSelect.value` 写死为 `.toFixed(2)`（`"1.50"` / `"1.75"`），破坏了 `<select>` 选中态，导致后续从 `zoomSelect.value` 读出 `"" → NaN`。
3. **Find Bar DOM ID 失配与漏绑**：`index.html` 使用 `#pdf-find-container` / `#pdf-find-results` / `#pdf-search-btn`，而 `pdf_find_controller.ts` 查找 `#pdf-find-bar` / `#pdf-find-count` / `#pdf-find-toggle-btn`；且 `ensureVectorCanvasHost()` 未创建 `#pdf-search-overlay`，`pdf_find_controller.ts` 未绑定 `prev` / `next` / `close` 按钮的 `click` 事件。
4. **工具栏模式与格式化栏未受状态驱动**：`src/main.ts` 直接操作 `.tool-btn` 的 `.active` class 而不通知 `editorHost` 关闭文本编辑模式；`syncTextEditButton` 未联动更新 `#format-toolbar` 的可交互状态及 `#pdf-select-mode-btn` 的回退高亮。
5. **页码输入、高亮按钮、侧边栏折叠**：`#pdf-current-page-input` 缺少 `goToPage` 接线；`#pdf-highlight-btn` 被 `src/main.ts` 占位 `alert` 拦截且 `ensureVectorCanvasHost` 未创建 `#pdf-annotation-overlay` / `#pdf-annotation-target-overlay`；`.pdf-sidebar-left` 缺少 `overflow: hidden` 及折叠态边框处理。

## 修复（ADR-0053）

1. **`src/main.ts` 去业务化，消除双写者**：
   - `#pdf-ai-toggle-btn` 统一委派给 `api()?.toggleAiPanel()`（移除 `main.ts` 对 `#pdf-ai-panel` 的直接 DOM 写入，并在 `resume_ai_controller.ts` 移除重复的 `toggleButton.onclick` 或统一由单一入口驱动）；修复 `resume_ai_controller.ts` 中 `第` 字乱码。
   - `#pdf-zoom-in-btn` / `#pdf-zoom-out-btn` 基于 `api()?.readTargetZoom()` 计算下一档缩放并调用 `api()?.setZoom(...)`，不再在 `main.ts` 中反向覆盖 `zoomSelect.value`。
   - `#pdf-search-btn` 统一委派给 `api()?.toggleFind()`。
   - `#pdf-current-page-input` 绑定 `change` 与 `Enter` 事件，调用新增的 `api()?.goToPage(pageNumber - 1)`。
   - `#pdf-select-mode-btn`、`#pdf-hand-mode-btn`、`#pdf-add-text-btn`、`#pdf-highlight-btn` 统一通过 `api()` 协调互斥状态；`syncTextEditButton` 同步更新 `#format-toolbar` 的 `opacity` 与 `pointerEvents`。
2. **对齐 Find 与 Annotation 的 DOM 契约**：
   - `pdf_find_controller.ts` 兼容 `#pdf-find-bar` / `#pdf-find-container`、`#pdf-find-count` / `#pdf-find-results`、`#pdf-find-toggle-btn` / `#pdf-search-btn`，并在 `initialize()` 中绑定 `prev`、`next`、`close` 点击事件。
   - `ensureVectorCanvasHost()` 在 `#pdf-page-container` 中确保创建 `#pdf-search-overlay`、`#pdf-annotation-overlay`、`#pdf-annotation-target-overlay`。
3. **修复左侧边栏折叠样式**：`.pdf-sidebar-left` 增加 `overflow: hidden` 与 `.collapsed` 状态切换。

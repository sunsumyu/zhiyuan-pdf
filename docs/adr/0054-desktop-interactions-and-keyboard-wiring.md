# ADR-0054：桌面端交互完整性、API Key 配置宿主对齐与快捷键闭环

- **状态**：已采纳（Accepted）
- **日期**：2026-10-29
- **关联取证**：`docs/bug-postmortems/2026-10-29-desktop-ui-interaction-defects.md`
- **关联契约**：
  - `src/__tests__/desktop_ui_interactions_contract.test.ts`
  - `tests/e2e/specs/desktop_ui_controls.spec.ts`

## 背景与问题

在 ADR-0053 修复 7 项主要 UI 接线缺陷后，继续通过深度实机 E2E 探针探测桌面应用（`pdf-viewer-standalone`），发现以下 5 处破坏性交互与状态同步缺陷：

1. **AI 助手 API Key 编辑器永久无法呼出**：点击 `#pdf-ai-key-edit-btn` 毫无反应，输入框始终隐藏，阻断用户配置 Gemini API Key。原因是 `syncResumeAiApiKeySection` 门控依赖不存在的 `#pdf-ai-key-compact-actions`，导致恒提前退出。
2. **左侧边栏选项卡（Thumbnails / Outline / Bookmarks）无交互响应**：`main.ts` 从未绑定 `.sidebar-tab` 事件，点击后激活类名不切换，内容区永久停留在默认空白占位符。
3. **全局快捷键缺失 `Ctrl+S`（保存）与 `Escape`（退出编辑 / 关闭查找）**：`pdf_keyboard.ts` 遗漏了最核心的保存与取消快捷键，按键触发 WebView2 默认行为或丢失操作。
4. **Draw 与 Print 按钮调用同步 `window.alert` 挂起渲染进程**：在 WebView2 桌面环境下触发系统模态对话框，锁死事件循环与 IPC。
5. **AI 助手输入框内联高度未在发送/清空后复位**：多行输入后高度膨胀无法恢复默认高度。

## 决策

1. **API Key 视图宿主容错与单写者闭环**：
   - 调整 `syncResumeAiApiKeySection` 守卫条件：若不存在 `#pdf-ai-key-compact-actions`，回退至切换 `#pdf-ai-key-summary`（`display: none` / `flex`），保证编辑态 `#pdf-ai-key-editor` 正常切换为 `'flex'`。
2. **侧边栏选项卡联动**：
   - 在 `main.ts` 中接入 `.sidebar-tab` 统一事件监听，同步 `.active` 类名并根据选中的选项卡（Outline / Bookmarks / Thumbnails）切换对应的内容视图或空状态提示。
3. **补齐全局快捷键分发**：
   - 在 `pdf_keyboard.ts` 中拦截 `Ctrl+S`（`event.preventDefault()` 并委派 `deps.save?.()`）；
   - 拦截 `Escape`（`event.preventDefault()` 优先调用 `deps.closeFind?.()`，若编辑模式激活则调用 `deps.exitTextEditMode?.()`）；
   - 在 `pdf_runtime.ts` 中把 `save`、`closeFind`、`exitTextEditMode` 完整接通。
4. **消除阻断性 `window.alert`**：
   - 将 Print / Draw 占位改为在底部/路径栏状态区域提供非阻塞轻量反馈，并在 2.5 秒后自动复原，保障桌面端流畅运行。

## 验证

- **红灯契约先行**：`npx vitest run src/__tests__/desktop_ui_interactions_contract.test.ts`（修复前 3 项红灯，修复后 4/4 全绿）。
- **全量 TS 契约**：`npx vitest run src/__tests__/`（53 个测试套件、279 项测试全部通过）。
- **Tauri 桌面端 E2E 实机测试**：`npm run e2e:build` 后执行 `npm run e2e -- --spec "tests/e2e/specs/desktop_ui_controls.spec.ts"`（8 项全绿）。

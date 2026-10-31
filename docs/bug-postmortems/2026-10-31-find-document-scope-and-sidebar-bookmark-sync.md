# Bug Postmortem — 桌面端全局搜索断路与书签跨页同步缺陷

- **日期**：2026-10-31
- **影响范围**：全局查找控制器（`src/bridge/find/` 与 `crates/pdf-viewer-ui/src/find/`）、侧边栏书签管理（`src/bridge/viewer/pdf_sidebar.ts`）
- **严重级别**：P2（桌面端全局搜索无法跨页命中并导航、侧边栏书签界面状态脱节）

---

## 一、现象与问题背景

在对桌面端实机交互及 WebView2 E2E 测试用例进行全量排查时，发现以下两个核心交互缺陷：
1. **全局查找断路（Find in Document 断路）**：
   - 在桌面端轻量悬浮查找条（`#pdf-find-container`）中，用户输入查找词（如在第 1 页搜索第 3 页存在的独有内容）时，查找结果显示 `0 / 0`，无法命中任何文本，也无法自动导航跳转至匹配所在页；
2. **书签标签页翻页状态脱离（Bookmark Target Stale）**：
   - 当侧边栏处于“书签”（Bookmarks）标签页时，用户通过键盘快捷键、页面输入框或缩略图翻页（例如从 Page 1 翻至 Page 3），书签动作栏的添加按钮文案仍然锁死在 `+ Bookmark Page 1`；
   - 用户点击后产生歧义，且 `setCurrentPage` 未钳制上界，易引入越界索引。

---

## 二、深度根因分析（Root Cause Analysis）

### 根因 1：`readScope()` 在缺省 `#pdf-find-scope` 时硬编码回退 `'page'`
- 在 `src/bridge/find/pdf_find_controller.ts` 中，`readScope()` 实现为：
  ```typescript
  function readScope(): FindScope {
      return getNodes().scope?.value === 'document' ? 'document' : 'page';
  }
  ```
- 桌面端现代化悬浮查找条（`index.html`）中仅配置了输入框 `#pdf-find-input`（placeholder 明确提示 `"Find in document..."`），并不存在历史遗留的 `<select id="pdf-find-scope">` 控件；
- `getNodes().scope` 返回 `null`，导致该三元表达式永久回退至 `'page'`（单页搜索），用户在多页文档中搜其他页的内容时全部被拦截忽略。

### 根因 2：WASM `find_store.rs` 遗漏首次跨页匹配的 `navigate_to_page`
- 在 `crates/pdf-viewer-ui/src/find/find_store.rs` 中，`set_search_result` 负责在搜索完成时接收 `SearchResult` 并计算激活条目：
  ```rust
  let active_index = resolve_initial_active_index(&result.matches, Some(current_page));
  ctrl.active_index = active_index;
  ctrl.last_result = result;
  build_state_update(&ctrl)
  ```
- 虽然解析出了 `active_index`，但在构造 `FindStateUpdate` 时，并未检查所选中的目标页 `target_page` 是否不同于 `current_page`，导致 `update.navigate_to_page` 恒为 `None`；
- 前端控制器无法得知需要跳页，用户只能手动翻页去寻找高亮。

### 根因 3：`pdf_sidebar.ts` 的 `setCurrentPage` 忽视书签视图
- `pdf_sidebar.ts` 的 `setCurrentPage(currentPage: number)` 实现中：
  ```typescript
  setCurrentPage(currentPage: number): void {
      this.currentPage = Math.max(0, currentPage);
      if (this.currentTab === 'thumbnails') {
          this.updateActiveThumbnail();
      }
  }
  ```
- 当用户处于 `bookmarks` 标签时，页面切换事件到达该方法后被直接吞掉，未触发布局刷新；
- 同时没有依据 `this.pageCount` 做上界 `Math.min(maxPage, ...)` 钳制。

---

## 三、修复方案与契约先行

1. **WASM 跨页导航修复与契约先行**：
   - 在 `crates/pdf-viewer-ui/src/find/find_store.rs` 新增 `#[wasm_bindgen_test]` 契约 `document_search_navigates_to_first_match_page_when_current_page_has_no_hits`；在修复前严格报红（`None != Some(2)`）；
   - 在 `set_search_result` 中提取 `target_page = result.matches.get(active_index).map(|m| m.page_index)`，当 `target_page != current_page` 时赋予 `update.navigate_to_page = Some(target_page)`；
2. **TS 查找控制器默认全局范围与容错**：
   - 改造 `src/bridge/find/pdf_find_controller.ts` 的 `readScope()`：若存在 `scope` 节点则尊重其设置，若缺省则默认采用 `'document'`；
   - 在 `getNodes()` 增加 `typeof document === 'undefined'` 守卫以提升测试与无头环境健壮性；
   - 补齐 `src/__tests__/find_document_search_contract.test.ts` 契约，验证 `#pdf-find-scope` 缺失时自动走 `findInDocumentAsync`；
3. **书签当前页同步与边界保护**：
   - 编写红灯契约 `updates bookmark add button target and clamps page bounds when page changes`，验证翻页时按钮文案同步更新；
   - 改造 `pdf_sidebar.ts` 的 `setCurrentPage`：
     ```typescript
     setCurrentPage(currentPage: number): void {
         const maxPage = this.pageCount > 0 ? this.pageCount - 1 : 0;
         this.currentPage = Math.max(0, Math.min(maxPage, currentPage));
         if (this.currentTab === 'thumbnails') {
             this.updateActiveThumbnail();
         } else if (this.currentTab === 'bookmarks') {
             this.renderBookmarksView();
         }
     }
     ```
4. **WebView2 实机 E2E 验证全覆盖**：
   - 在 `desktop_ui_controls.spec.ts` 中新增全局搜索测试，验证搜 "Page 3" 自动跳至第 3 页且支持 Next/Prev 循环切换；
   - 在 `desktop_sidebar_and_shortcuts.spec.ts` 中新增书签翻页文案动态刷新、点击书签条目跳回该页、删除书签全流程测试。

---

## 四、验证命令与结果

| 门禁项 | 命令 | 结果 |
|---|---|---|
| 核心单测 | `cargo test -p pdf-viewer-core` | 289 passed |
| WASM 契约 | `npx wasm-pack test --node crates/pdf-viewer-ui` | 31 passed |
| TS 契约 | `npx vitest run src/__tests__/` | 60 文件 / 306 passed (100%) |
| Lint 检查 | `cargo clippy` (native + wasm32 双目标) | 0 warnings |
| TS 构建 | `npm run build` (`tsc && vite build`) | 0 errors |
| 实机 E2E | `desktop_ui_controls.spec.ts` | 12 passed (含跨页搜索) |
| 实机 E2E | `desktop_sidebar_and_shortcuts.spec.ts` | 5 passed (含书签同步与跳转) |

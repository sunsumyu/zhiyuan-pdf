# Bug Postmortem — 高亮模式与其他工具模式互斥失效（视觉/行为脱节）

- **日期**：2026-10-31
- **影响范围**：`src/bridge/annotation/pdf_annotation_controller.ts`、`src/bridge/viewer/pdf_viewer_api.ts`、`src/main.ts`
- **严重级别**：P2（UI 显示为 Select/Hand 模式，但高亮目标层仍拦截点击，误加高亮）

## 一、现象

1. 开启高亮（Highlight）后点击 Select / Hand / Draw：工具栏上高亮按钮不再显示激活，但页面上的高亮目标层（`#pdf-annotation-target-overlay`）
   仍是 `pointer-events:auto`，用户点段落会**意外加上高亮**；
2. 此时再点 Highlight，控制器内部状态 `enabled` 从 true 翻转到 false，按钮显示与用户意图正好**相反**；
3. 开启高亮后点 Add Text：两种模式同时生效，高亮目标层盖在编辑目标上面。

## 二、根因

- 高亮模式状态的唯一持有者是控制器里的 `enabled`，但它只暴露了盲翻转的 `toggle()`，没有显式的写入接口；
- `main.ts` 里 Select/Hand/Draw 的点击处理通过 `querySelectorAll('.tool-btn').classList.remove('active')` **从外部清掉了按钮样式**，
  绕开了状态持有者，属于旁路写入；
- `toggleAnnotation()` 进入高亮时会退出文本编辑，但反方向（`toggleTextEditMode()` 开启编辑）没有关掉高亮。

## 三、修复（契约先行）

1. 红灯契约 `src/__tests__/tool_mode_exclusion_contract.test.ts`（修复前 3 failed）：
   - 控制器 `setEnabled(false)` 后目标层改为 `pointer-events:none`、按钮取消激活，且重复调用结果不变（幂等）；
   - `toggleTextEditMode()` 开启编辑时必须调用 `setEnabled(false)`；
   - `exitAnnotationMode()` 只能显式关闭，不能调用 `toggle()`。
2. 实现：
   - 控制器新增幂等的 `setEnabled(next)` 和 `isEnabled()`，`toggle()` 改为委派给 `setEnabled(!enabled)`；
   - `PdfViewerAPI` 新增 `exitAnnotationMode()`，`toggleTextEditMode()` 开启编辑时调用它；
   - `main.ts` 中 Select/Hand/Draw 三处处理函数在 `exitTextEditMode()` 之后补上 `exitAnnotationMode()`。
3. 实机 E2E：`editor_bugs.spec.ts` Bug 5 —— 依次验证「高亮 → Select」「高亮 → Add Text」后，高亮按钮未激活且目标层不再拦截点击。

## 四、验证

| 门禁 | 结果 |
|---|---|
| `npx vitest run src/__tests__/` | 63 files passed（新增 3 条契约） |
| `tsc --noEmit` | 0 errors |
| `npm run e2e:build` + `editor_bugs.spec.ts` | 5/5 passed |

## 五、遗留

- 开启高亮时 Select 按钮仍保持 `active`（控制器只同步自己的按钮）。工具按钮的激活状态目前分散在 `main.ts`、`syncTextEditButton`
  和各控制器里写入，尚无统一的 owner。是否收敛为单一的「ToolMode owner」，需要先写 ADR 再动手。

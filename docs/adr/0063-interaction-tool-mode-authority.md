# ADR-0063: 交互工具模式单写者权威与互斥状态机（Tool Mode Authority）

## Status

Accepted

## Context

在桌面端查看器次级工具栏中，支持 5 种核心用户交互工具：
- `select`（选择工具，默认）
- `hand`（抓手平移工具）
- `text-edit`（段落文本编辑/添加文字工具）
- `draw`（绘图工具）
- `highlight`（文本高亮标注工具）

在历史实现中，工具模式缺乏统一的状态权威与单写者约束，存在典型的多写者旁路修改（Multi-writer Bypass）：
1. **多写者与样式脱节**：`src/main.ts` 在点击 Select、Hand、Draw 时使用 `document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'))` 直接修改 DOM class；而 Add Text 和 Highlight 按钮点击时却分别委派给各自的控制器；
2. **高亮与选择双激活（Dual Active Bug）**：当用户点击 Highlight 进入高亮模式时，`pdf_annotation_controller.ts` 的 `syncButtonState` 仅把 `#pdf-highlight-btn` 标记为激活，未关闭 `#pdf-select-mode-btn`，导致界面上**同时有两个模式按钮处于激活高亮状态**；
3. **抓手与高亮双激活**：当用户在 Hand 模式下点击 Highlight 时，原代码仅执行了 `setHandToolActive(false)`（清除了平移事件），但没有移除 Hand 按钮的 `active` 样式，导致 Hand 和 Highlight 同时高亮；
4. **退出非选择模式时状态悬空**：当用户退出高亮模式时，界面没有统一的回退机制，未将工具模式恢复到默认的 `select` 模式，导致工具栏没有任何按钮激活。

这违反了 `AGENTS.md` 宪法死门禁 2【单写者铁律】。

## Decision

1. **定义交互工具模式一维类型**：
   在 `src/bridge/viewer/pdf_viewer_dom.ts` 中导出：
   ```typescript
   export type InteractionToolMode = 'select' | 'hand' | 'text-edit' | 'draw' | 'highlight';
   ```
2. **单一 UI 呈现写者（Single-Writer DOM Presentation）**：
   在 `src/bridge/viewer/pdf_viewer_dom.ts` 中实现：
   ```typescript
   export function syncInteractionToolModeButtons(activeMode: InteractionToolMode): void { ... }
   ```
   一次性原子化设置 5 个工具按钮的 `active` 状态（严格保证仅有 1 个按钮处于激活态），并统一同步 `#format-toolbar` 的可见性与事件响应（仅在 `text-edit` 下激活）。`syncTextEditButton` 降级为向其安全委派。
3. **单一状态与动作权威（Tool Mode Authority）**：
   在 `src/bridge/viewer/pdf_viewer_api.ts`（`PdfViewerAPI`）中维护 `private activeToolMode: InteractionToolMode = 'select'`，并暴露：
   - `getToolMode(): InteractionToolMode`
   - `setToolMode(mode: InteractionToolMode): Promise<void>`
   在 `setToolMode` 中集中协调退出当前模式与进入新模式的生命周期（退出文本编辑并提交、清理抓手平移、关闭高亮目标层拦截），并唯一调用 `syncInteractionToolModeButtons(mode)`。
4. **清退 `main.ts` 中的 DOM 旁路修改**：
   `src/main.ts` 中所有工具按钮点击事件统一改为调用 `api.setToolMode(...)` 或其语义化方法，彻底删除所有 `document.querySelectorAll('.tool-btn')` 旁路写路径。

## Consequences

### Positive
- 彻底消除了 Select 与 Highlight / Hand 同时亮起的多高亮 UI 缺陷；
- 退出任何非选择模式时，保证可靠、平滑地回退到默认的 `select` 模式；
- 工具模式的状态流转与 DOM 呈现严格收敛于单写者通道，杜绝了分散在各控制器中的互斥漏洞。

### Verification
- 契约测试：`src/__tests__/tool_mode_authority_contract.test.ts`
- 互斥契约：`src/__tests__/tool_mode_exclusion_contract.test.ts`
- 实机 E2E：`tests/e2e/specs/editor_bugs.spec.ts` Bug 5（全状态轮转互斥实机验证通过）

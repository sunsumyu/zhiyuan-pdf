# 架构体检报告（Matt 深模块原则 · 删除测试）— 2026-10-18

> 方法：以 `codebase-design` 的 **module / interface / depth / seam / adapter /
> leverage / locality** 词汇为框架，对 Rust core、pdf-viewer-ui（wasm 边缘）、
> TS bridge 三层逐一施加 **删除测试**——想象删掉该模块：复杂度消失 = 纯转发
> / 浅模块（该删或内联）；复杂度在 N 个调用方重现 = 它在赚钱（保留）。
> 同时按《重构》坏味道目录找 **发散式变化 / 过长参数 / 过宽变量作用域 /
> 夸夸其谈通用性 / 死代码**。每条附 file:line 证据与风险级（高 = 缩放渲染
> 热路径，受 ADR-0010/0011/0014/0019/0023/0026 约束）。
>
> 与 `refactoring-review-2026-10-06.md` 的关系：该报告已兑现 §一~§六 全部
> 条目（ADR-0028~0044）。本报告**只列仍存活的项**，不复报已清退的 shim。

## 总评

工程纪律仍在高位（契约先行、变异校验、ADR 同批入库）。本轮删除测试的结论：
**主干不浅，浅在边缘与收尾**——迁移到 Session API 后留下的旧自由函数面、
一个纯改名转发层、两个零引用 DTO 文件，是三类确定性可删项；热路径
（vector_host / tile_layer / render_flow / frame_plan）没有可安全删除的浅模块，
但有一处 **逐字重复的别名函数** 与 **发散式职责** 值得单独立项。

---

## A. 确定性浅模块（删除测试 = 复杂度消失，可安全删除）

### A1. `pdf-viewer-ui/src/commands.rs` — 零引用孤立文件
- **证据**：文件存在但 **未被任何 `mod` 声明**（`lib.rs` 无 `mod commands`）；
  全仓 `PdfEditCommand` 零调用方（仅本文件自引用）。删除后编译不受影响。
- **删除测试**：删掉 → 零复杂度重现（本就不参与编译）。**纯死文件**。
- **风险**：低。

### A2. `pdf-viewer-core/src/render/facade_types.rs` — 零引用 DTO
- **证据**：`ViewportLayoutRequest` / `ViewportTileRequest` 全仓零引用
  （唯一命中是 `render/mod.rs:3` 的 `pub mod` 声明与 docs 清单）。
- **删除测试**：删掉 → 无调用方受影响。**夸夸其谈通用性 / 死代码**。
- **风险**：低。

### A3. `pdf-viewer-ui/src/editor/mode.rs` — 纯改名转发层（12 文件、~60 调用点）
- **证据**：8 个 `pub fn` 全是 `session::*` 的**同义改名转发**，无逻辑：
  - `read_active_edit_paragraph` → `active_edit_paragraph_id`（**零调用方**）
  - `read_active_editor_target` → `active_editor_target`（**零调用方**）
  - `read_active_editor_state` → `active_editor_state`（21 调用点）
  - `is_text_edit_mode_enabled` → `is_text_edit_enabled`（6）
  - `set_text_edit_mode_enabled` → `set_text_edit_enabled`（4）
  - `close_active_editor` 体 = `active_edit_paragraph_id().is_some()` + 转发（15）
  - `set_active_edit_paragraph` / `reset_editor_mode` → 同名 session 函数（3 / 12）
  接口 = 实现（每个函数一行转发），**depth ≈ 0**。12 个文件经 `crate::editor::mode::`
  导入，调用方全部可改走 canonical `crate::editor::session::*`
  （`session/mod.rs` 已 `pub use session::*`，8 个符号全部可达）。
- **删除测试**：删掉 → 复杂度**不消失而是移走**（转发义务回到调用方，但
  canonical 名已是唯一真相源，等于**消除了一层命名重复**）。这正是"浅模块
  该内联"的教科书情形——它不是赚钱的抽象，是历史改名的残留。
- **附带收益**：删掉后 `dead_code` lint 立即暴露 `read_active_edit_paragraph` /
  `read_active_editor_target` 两个零调用方（当前被 `pub` 藏住）。
- **风险**：低-中（纯 Rust 内部改名，无 wasm 导出、无 JS 面、无行为变化）。

### A4. `frame_plan.ts:210` `buildRenderRequest` — 逐字重复别名
- **证据**：`function buildRenderRequest(displayZoom, renderReason='default'){
  return buildRequest(displayZoom, renderReason); }` —— 与 `buildRequest` **逐字同体**，
  唯一区别是 `buildRequest` 的 `renderReason` 有默认值。它作为 adapter 的公开
  成员被 `render_flow.ts` / `pdf_runtime.ts` / `document_edit_api.ts` 调用。
- **删除测试**：删掉别名 → 调用方改调 `buildRequest`，复杂度不重现。
- **风险**：中（在缩放渲染编排路径上，但改动是纯改名；`build_request_scroll_reads.test.ts`
  按文本锚定 `function buildRenderRequest`，需同步订正该哨兵——见 C3 注记）。

---

## B. 发散式变化 / 各司其职（需单独立项，非安全删除）

### B1. `TS editor/index.ts` `createEditorHost` ~671 行 / `ensureNodes` 226 行 — 三职责合一
- **证据**：单文件同时承担 ① **wasm 命令转发**（`api.begin/hitTest/applyCommand/
  openBlock/moveCaret`…）、② **DOM 视图与文本域几何**（`readTextareaCaret` /
  `writeTextareaCaret` / `ensureNodes` / `clearDomSelection`）、③ **交互抑制状态机**
  （`suppressNativeInputCount` / `lastRustCaretIndex` / `suppressBlurCommitForSave/
  Open/Render` / `cachedDisplayZoom` 六项可变状态）。
- **删除测试**：不可删（它是编辑宿主唯一组合根）。但 **Divergent Change**：一个
  文件因三类无关原因被修改。`editor_host_view.ts` 已抽出视图半边，说明作者已识别
  该裂缝；命令转发与抑制状态机仍与视图缠绕在闭包工厂里。
- **风险**：高（编辑态渲染，受单一渲染链铁律约束）。**建议**：不整体拆，只把
  "wasm 命令转发"一簇 Extract Function 成 `editor_command_bridge`（闭包工厂
  组合根身份保留）。属设计变更，需独立立项 + 行为契约。
- **2026-10-31 再取证**：文件现 **769 行**（ADR-0050/0052/0053/0057 均在此
  落笔——Divergent Change 判据持续成立且在加剧）；`ensureNodes` 现为 226 行
  的 13 回调对象工厂，`syncFormatButtons` 经 ADR-0057 扩至 ~100 行。
  **B1 提取仍未立项**（高风险，需独立行为契约 + 专项会话）。
- **副产品（2026-10-31，ADR-0058）**：取证中发现击键路径上有无条件
  `console.log('[CARET-DIAG]', …)`（源自 2026-05-18 `6281199` 光标修复的
  临时探针，违反 §〇.5 热路径洁净）→ 已按死门禁优先级**独立成环清退**
  （2 例哨兵 `editor_input_path_clean.test.ts`，红→绿），B1 结构项仍留候。

### B1 终审（2026-11-08，ADR-0065）——判定：组合根，不拆（同 B2 判例）

**发散源实证**：`git log -- index.ts` 全史 10 次提交，其中 **6 次集中在
2026-10-31~11-01 的 48 小时**，且各为互不相关原因——格式工具栏同步（50b675b）、
热路径诊断残留（51b76e3）、blank-click/指针管线（9cc58e7）、undo 优先级
（91eb047）、blur 补偿+底面重绘（67535e0）、编排去重（14fb2a0）。
**Divergent Change 实锤**。但其后每个原因的**持久部分均已外部化或收敛**：

| 原职责 | 现状 |
|---|---|
| 格式/工具按钮呈现 | → `pdf_viewer_dom.ts`（`syncEditorFormatButtons` / `syncInteractionToolModeButtons`，ADR-0057/0063 单写者） |
| 诊断探针 | → 已删除（ADR-0058，哨兵钉死） |
| 命令转发编排 | → 文件内单实现 helper（ADR-0062：`applyCommandWithCaretSync` / `renderCurrentPagePreservingEditorFocus`，`syncInput` 先于 `applyCommand` 顺序契约钉死） |
| DOM 视图/节点 | → `editor_host_view.ts`（既存） |
| 剩余 | **组合根本质**：6 项抑制/caret 状态机 × 13 回调 × 生命周期编排 |

**耦合矩阵取证**（6 状态变量 × 23 函数）：`suppressBlurCommitForSave` 仅
`saveEdits` 写；`suppressBlurCommitForRender` 已被 loop-6 helper 独占；
提交流（`commitEditor`/`commitForSave`/`closeEditor`/`saveEdits`）各仅 5-10 行
纯编排，共享面 8+ 能力（api/deps/ensureNodes/readTextareaCaret/
readLegacySnapshot/hideEditorShell/syncTargets/syncFormatButtons）——**提取
即把同样耦合搬进宽参数工厂**，重演 B2 记录的"晚绑定互引"反模式
（2026-10-06 复核与 2026-10-18 审计对 createPdfViewerRuntime 的判例）。

**判定：不拆**。剩余部分是编辑宿主的本质状态机（与 `ZOOM_STATE` 所有者同类），
非发散式变化的残留。

**重开条件（可证伪）**：满足任一即重新立项 `editor_command_bridge` 提取——
① 提交流出现第二个 `suppressBlurCommitForSave` 写者；
② `ensureNodes` 回调数 >16 或单回调 >80 行；
③ 命令转发编排出现第二份实现（哨兵 `editor_host_choreography_dedup` 变红）；
④ 该文件再次出现"48 小时 ≥3 个互不相关原因"的修改峰值。

---

## 2026-11-01 再审计（ADR-0059~0061 之后的删除测试复扫）

方法同 2026-10-18 首轮：对三层当前树重扫删除测试 + Fowler 坏味道。
此前遗留项现状：B1 **887 行**（仍在加剧）；B2 `isNewDocument` 判定不变（保留）；
B3 判定不变（观察）；D scheduler.rs/workflow.rs 仍 62/77 行待改名（低收益）。
新建控制器（find / annotation / sidebar）导出面收敛良好（单一类型 + 工厂），
page_turn.rs（813 行）为内聚纯状态机（小函数群，非发散），判定不立项。

### 新发现

| # | 坏味道 | 位置 | 裁决 |
|---|---|---|---|
| N1 | Duplicated Code ×2 | `editor/index.ts` "caret-sync → applyCommand → 回写 → render" 编排在 `onNavigationRequested` / `onBeforeInputRequested` 逐字同段 | 本轮提取 |
| N2 | Duplicated Code ×2 | "抑制 blur-commit + 焦点/选区恢复" 编排在 `onBeforeInputRequested` 尾部与 `applyFormatAction` 逐字同段（ADR-0057 复制粘贴所致） | 本轮提取 |
| N3 | 死探针 | `editor_host_view.ts` `snapshotHostOverlays` 零调用方（2026-05-06 起）+ 死 import | 本轮清退 |

### 已兑现（2026-11-01，ADR-0062 — B1 第一刀）

- N1+N2 → 闭包内私有 helper `applyCommandWithCaretSync` /
  `renderCurrentPagePreservingEditorFocus`（组合根身份保留）；N3 清退。
- 哨兵 `editor_host_choreography_dedup.test.ts`（5 例，红→绿），含
  "syncInput 先于 applyCommand"顺序契约（6281199 修复实质）。
- **门禁**：vitest 320 / tsc 0 / TS 构建 0 / E2E editor_bugs 5/5 +
  desktop_ui_controls 12/12。index.ts 887 → 872 行。
- **B1 剩余**：`ensureNodes` 13 回调工厂（~230 行）、`syncFormatButtons`
  ~100 行、`syncTargets`/`handleOutsidePointerDown` 与抑制状态机的缠绕
  ——仍需独立行为契约 + 专项会话整体提取。

### B2. `TS pdf_runtime.ts` `createPdfViewerRuntime` ~597 行 — 组合根（判定不拆）
- **证据**：`isNewDocument` 单标志（`let` 在 85，用在 339/627/637）是全文件唯一的
  模块级可变状态；其余是大量 `createXxx({…})` 晚绑定互引。与 `createTileLayer`
  同类，属**组合根**。
- **删除测试**：不可删。**判定：不拆**（同 2026-10-06 复核对 createTileLayer/
  createPdfViewerRuntime 的结论）。列此仅为闭环：本轮再次取证确认无密封提取边界。
- **风险**：高。**不做**。

### B3. `TS vector_host.ts` `renderVectorLayer` 251 行 / `renderViewportProgressiveIfNeeded` 219 行
- **证据**：ADR-0035/0036 已把主函数从 508→283 行并收敛参数对象；剩余两个模块级
  函数仍 >200 行，但 `layerCtx: VectorLayerRenderContext` 已是显式参数对象，
  职责单一（一层渲染 / 一次渐进刷新）。
- **删除测试**：不可删，且**无明显发散**。**判定：观察，不立项**。
- **风险**：高。

---

## C. 变量作用域 / 接口宽度

### C1. 宽接口：`canvas/renderer.rs:9` `draw_text_run` 12 个位置参 + `draw.rs:21/61` 各带 `#[allow(clippy::too_many_arguments)]`
- **证据**：`draw_text_run(&self, text, x, baseline_y, font_size, color, font_name,
  font_weight, font_style, is_underline, scale_x, render_mode, char_origins)` —
  **Data Clumps**：`font_name/font_weight/font_style` 恒同行（一个 `FontSpec`
  类型呼之欲出）；`x/baseline_y/font_size/scale_x` 是 `TextRunPlacement`。
  三处 `too_many_arguments` 是接口宽度自白。
- **删除测试**：不可删（编辑 overlay 文字绘制唯一入口）。**可深化**：把 clump
  收成 1-2 个小类型 → 接口从 12 参降到 3-4 参（leverage↑、locality↑）。
- **风险**：中（编辑层绘制，非缩放热路径；但触及渲染像素，需行为契约）。

### C2. 重复 helper：`bbox_width` / `bbox_height` / `union_bbox` 三份
- **证据**：canonical 在 `geometry/bbox_ops.rs`（有 `bbox_intersects`，多调用方）；
  但 `edit/document_plan/geometry.rs:63/67` 与 `geometry/source_geometry.rs:127/142`
  各自**私有重写**了同名函数（签名略异：一个 `&BoundingBox`、一个 `BoundingBox`
  值 + `Option`）。**Duplicated Code**。
- **删除测试**：私有副本删掉 → 复杂度移向 canonical（需统一签名）。属安全重构，
  但收益小、易碰 `cargo fmt` 漂移文件。
- **风险**：低。

### C3. 过宽变量：`pdf_runtime.ts` 的 `isNewDocument`（`let` 在 85，跨 500 行使用）
- **证据**：唯一跨函数可变标志，被 `openTextPdfFlow`（置 true）/ 尺寸回调（消费并
  复位）/ `resetPdfViewerState`（置 false）读写。作用域确实宽，但**它必须跨这三个
  时机共享**——收窄到单函数会破坏语义。**判定：保留**（这是组合根状态，非坏味道）。
- **风险**：高。**不做**。

---

## D. 神秘命名（《重构》Mysterious Name）— 仅记录

- `core/render/scheduler.rs`：文件名叫 scheduler，实为**纯数据结构**
  （`HostRenderState` / `RenderFrameEnvelope` / `allocate_render_frame_token`），
  真正的调度器在 `tile_scheduler.rs`。按命名公约更像 `*_types.rs`。
- `core/render/workflow.rs`：无流程编排，只是 DTO 组装/转换。
- 两者是**改名**而非删除，风险中（core 内部多处引用），建议随其它 core 改动一并做。

### D 已闭环（2026-11-08，ADR-0064）

- `scheduler.rs` → **`frame_state.rs`**；`workflow.rs` → **`frame_outputs.rs`**；
  UI `workflow.rs`（实为 ADR-0022 settle 契约承载者，非纯 shim——取证纠正
  记录见 ADR）→ **`frame_settle.rs`**；`workflow_tests.rs` →
  **`frame_settle_tests.rs`**。9 个 UI 消费方改走 canonical core 路径。
- 哨兵 `frame_module_naming.test.ts`（5 例，红→绿）。
- **门禁**：core 289 / clippy 双目标 0 / wasm 契约 31 / vitest 330 / tsc 0 /
  TS 构建 0 / E2E zoom glob 11/12（`zoom_reknock_cadence` 墙钟假失败：并发
  会话 CPU 100% 负载下全机计时 ~2x，确定性契约全绿，判读见 ADR §门禁）。
- **本审计至此仅余 B1 主体**（`createEditorHost` 深度提取，需独立行为契约 +
  专项会话）。

---

## 建议的本轮修复循环（AGENTS.md §五：单会话只吃一个）

**推荐：A3 —— 删除 `editor/mode.rs` 纯改名转发层。**
理由：删除测试最干净（复杂度不重现、纯消除命名重复）；零 wasm/JS 面变化；
顺手清出 2 个被 `pub` 藏住的死函数；可用"文件不存在 / 无 `editor::mode` 引用 /
canonical 符号仍在且被调用"三例哨兵固化，红→绿闭环清晰。风险低-中。

**次选（可与 A3 同批，同属"死/浅边缘面"主题）**：A1 `commands.rs`（孤立文件）+
A2 `facade_types.rs`（零引用 DTO）。三者都是"删掉复杂度不重现"，合为一个
"清退边缘死面"循环，门禁最省（core 284 / clippy / wasm 契约 / vitest / tsc）。

**不进本轮**：A4（在热路径，需单独行为契约）、B1（编辑宿主设计变更，高风险）、
B2/C3（判定不做）、C1（渲染像素，需独立契约）、C2/D（收益小或涉改名）。

---

## 本轮已兑现（2026-10-18，ADR-0045）

- **A1 / A2 / A3 全部清退**，合为一个"清退边缘死/浅面"循环：
  - `git rm crates/pdf-viewer-ui/src/commands.rs`（A1）
  - `git rm crates/pdf-viewer-core/src/render/facade_types.rs` + 删 `pub mod`（A2）
  - `git rm crates/pdf-viewer-ui/src/editor/mode.rs` + 删 `pub mod`；12 调用方
    改走 canonical `crate::editor::session::*`（A3，含 `close_active_editor`
    bool 语义的 3 处逐值等价改写）
  - 哨兵：`src/__tests__/editor_mode_shim_retirement.test.ts`（5 例，红→绿）
- **门禁**：core 284 / wasm 契约 29 / vitest 241 / clippy 双目标 0 / tsc 0 /
  TS 构建 0 / E2E zoom glob 12/12。
- **仍未处置（后续候选）**：B1（`createEditorHost` 671 行 divergent change）、
  B3（vector_host 双 observe）、C1（`draw_text_run` 12 参 Data Clumps）、
  C2（bbox 助手三处重复）。

### A4 已兑现（2026-10-18，ADR-0046）

- **A4 `frame_plan.ts` `buildRenderRequest` 逐字别名** → 删包装，公开键别名到
  `buildRequest`（`buildRenderRequest: buildRequest`）；四个外部消费者零改动。
  订正两个以 `function buildRenderRequest` 为切片锚点的旧哨兵
  （`build_request_scroll_reads` / `viewport_geometry`）→ 改锚 `function peek`。
  新哨兵 `frame_plan_build_request_alias.test.ts`（4 例，红→绿）。
- **门禁**：vitest 245 / tsc 0 / TS 构建 0 / E2E zoom glob 12/12（首轮 1 例
  reknock 假失败，复跑全绿）。
- **A 类（确定性浅模块）至此全部清退**；余下 B/C/D 为设计变更或收益小项。

### C2 已兑现（2026-10-18，ADR-0047）

- **C2 逐字重复 bbox 助手**：删 `document_plan/geometry.rs` 的私有
  `bbox_width`/`bbox_height` 与 `source_geometry.rs` 的私有 `union_bbox`，改走
  canonical `geometry::bbox_ops`（3 份 → 1 份）。
- **保留** `source_geometry.rs` 的两个 `bbox_width/height -> Option<f32>` 变体：
  它们**不 clamp** 且以 `is_finite` 过滤，与 canonical 的 `.max(0.0)` **语义不等价**
  ——删除测试"复杂度不重现但语义不同"，不强行合并。
- 哨兵 `bbox_ops_dedup.test.ts`（4 例，红→绿）。
- **门禁**：core 284 / clippy 双目标 0 / wasm 契约 29 / vitest 249 / tsc 0 /
  TS 构建 0 / E2E zoom glob 12/12（首两轮失败为 TEMP 13G·396 个 scoped_dir
  环境坑，清理后全绿，见 ADR-0047）。
- **仍未处置**：B1 `createEditorHost`（设计变更，需独立行为契约）、B3
  vector_host 双 observe（判定观察）、C1 `draw_text_run` 12 参 Data Clumps
  （触及渲染像素，需行为契约）、D scheduler/workflow 改名（涉 core 多处引用）。

### C1 已兑现（2026-10-18，ADR-0048）

- **C1 `draw_text_run` 12 参 Data Clumps**：新增 `TextRunDrawSpec` 参数对象，
  `draw_text_run_core` **15→4 参**、`CanvasRenderer::draw_text_run` **13→2 参**，
  两处 `#[allow(clippy::too_many_arguments)]` 删除；6 个调用点改结构体字面量。
- **wasm 边界冻结**：`render_run_standalone` 是 `#[wasm_bindgen]` 导出，
  wasm-bindgen 不支持结构体参数 → 签名保持 14 扁平参，内部组装 spec
  （`pkg/pdf_viewer_ui.d.ts` 逐字未变，构建后核对）。
- 哨兵 `text_run_params_object.test.ts`（5 例，红→绿）。
- **门禁**：core 284 / clippy 双目标 0 / wasm 契约 29 / vitest 254 / tsc 0 /
  TS 构建 0 / E2E editor_bugs 1/1 + zoom glob 12/12（reknock 墙钟假失败 +
  TEMP 累积，清理后全绿）。
- **仍未处置**：B1 `createEditorHost`（设计变更，需独立行为契约）、B3
  vector_host 双 observe（判定观察）、D scheduler/workflow 改名（涉 core 多处
  引用，收益小）。

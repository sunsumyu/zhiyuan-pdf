# ADR-0065: B1 终审——createEditorHost 判定组合根不拆（2026-10-18 审计全面闭环）

## Status

Accepted

## Context

`docs/architecture-review-2026-10-18.md` §B1 的处置悬置了三轮
（2026-10-31/11-01/11-08 再取证均"高风险、需专项会话"）。2026-11-08 编辑域
已静默 7 天（最后一次触碰是 ADR-0062 本轮），并发负载回落，立项前提首次
全部成立——本应执行 `editor_command_bridge` 提取，但耦合矩阵取证改变了结论。

**发散源实证**：`git log -- src/bridge/editor/index.ts` 全史 10 次提交中，
**6 次集中在 2026-10-31~11-01 的 48 小时**，各为互不相关原因（格式同步 /
诊断残留 / blank-click 管线 / undo 优先级 / blur 补偿 / 编排去重）。
Divergent Change 实锤——但每个原因的持久部分随后都已被处置：

| 原职责（2026-10-18 三职责 + 后续） | 处置去向 |
|---|---|
| 格式/工具按钮呈现 | `pdf_viewer_dom.ts` 单写者（ADR-0057/0063） |
| 诊断探针 | 删除 + 哨兵（ADR-0058） |
| 命令转发编排 | 文件内单实现 helper（ADR-0062，顺序契约钉死） |
| DOM 视图/节点 | `editor_host_view.ts`（既存） |
| 命令转发簇中的逐字重复 | ADR-0062 提取消除 |
| 剩余 | 6 项抑制/caret 状态机 × 13 回调 × 生命周期编排 |

**耦合矩阵**（6 状态变量 × 23 函数，逐变量逐函数字符串审计）：

- `suppressBlurCommitForSave`：唯一写者 `saveEdits`；
- `suppressBlurCommitForRender`：已被 loop-6 helper
  `renderCurrentPagePreservingEditorFocus` 独占（2026-10-31 时曾有 2 处逐字
  重复写点）；
- 提交流 4 函数（`commitEditor` / `commitForSave` / `closeEditor` /
  `saveEdits`）各仅 5-10 行**纯编排胶水**，共享面 8+ 能力（api、deps、
  `ensureNodes`、`readTextareaCaret`、`readLegacySnapshot`、
  `hideEditorShell`、`syncTargets`、`syncFormatButtons`）。

## Decision

**判定：不拆**——剩余部分是编辑宿主的本质状态机与组合根胶水，与 B2
（`createPdfViewerRuntime`，2026-10-06 复核与本审计双判例）同类：

1. 提交流提取的参数面（8+ 依赖）≈ 其耦合本身——复杂度只搬家不消失，
   删除测试不通过。
2. 跨工厂拆分会制造 B2 记录的"晚绑定互引"（`createXxx({…})` 循环晚绑定），
   换取的只是行数下降。
3. 发散式变化的三个原始来源已全部外部化或单实现化——判据已消失。

**重开条件（可证伪，满足任一即重新立项 `editor_command_bridge` 提取）**：

1. 提交流出现第二个 `suppressBlurCommitForSave` 写者；
2. `ensureNodes` 回调数 >16，或单回调 >80 行；
3. 命令转发编排出现第二份实现（哨兵
   `src/__tests__/editor_host_choreography_dedup.test.ts` 变红）；
4. 该文件再次出现"48 小时内 ≥3 个互不相关原因"的修改峰值。

无代码变更——本 ADR 是取证判定（同 `3a6e3ba` createTileLayer/
createPdfViewerRuntime 判定不做 的先例形态）。

## Consequences

### Positive

- 2026-10-18 审计**全部条目获得终局裁决**：A1-A4 清退（0045/0046）、
  B1 判组合根不拆（本 ADR）、B2/B3 判定不拆/观察、C1 收参数对象（0048）、
  C2 去重（0047）、C3 判定保留、D 诚实命名（0064）。
- 重开条件可证伪，避免"判定不做"沦为永久搁置。
- `createEditorHost` 872 行中可安全提取部分已提取；行为由既有契约
  （editor_blank_click / editor_format_blur_and_render / editor_in_block_undo）
  与哨兵（choreography_dedup / input_path_clean）守护。

### Negative

- 无。纯取证判定。

## 门禁与判读

- 纯文档循环：无源码变更。vitest 330 全绿（确认判定时点工作树健康）、
  实机 24 spec 全绿基线为 2026-11-01 功能测试（`14fb2a0` 时点）+ 本循环
  无代码变更，无新增门禁义务。

## 关联

- 立项：`docs/architecture-review-2026-10-18.md` §B1 终审段。
- 判例：B2 `createPdfViewerRuntime` 不拆（2026-10-06 复核 + 本审计）；
  `3a6e3ba`（判定不做的 commit 先例）。
- 前序切片：ADR-0062（第一刀）、ADR-0058（热路径 debris）。
- 守护契约：`editor_host_choreography_dedup` / `editor_input_path_clean`
  （重开条件 ③ 的自动化触发器）。

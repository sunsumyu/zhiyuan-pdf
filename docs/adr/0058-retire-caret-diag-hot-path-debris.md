# ADR-0058: 清退编辑输入路径诊断残留（CARET-DIAG · 死门禁 §〇.5）

## Status

Accepted

## Context

对审计遗留项 B1（`createEditorHost` divergent change）重新取证时，在
`src/bridge/editor/index.ts` 的**每次击键都会执行**的输入路径上撞见无条件
诊断日志——违反宪法 **§〇.5【热路径洁净】**（渲染/动画路径严禁无条件日志；
ADR-0013/0022 前例：error 流只留真故障，tracing 归 Rust 结构化日志）：

| 位置 | 内容 | 触发频率 |
|---|---|---|
| `index.ts` `onBeforeInputRequested` | `console.log('[CARET-DIAG]', command, { hostCaret, selStart, selEnd, valLen, lastRust })` | **每次击键**（并伴随对象分配） |
| `index.ts` `setupActiveEditor` | `console.log('[CARET-DIAG] setupActiveEditor', { caretIndex, draftLen, draftCharCount })` | 每次编辑器打开 |

取证：

1. **来源**：`git log -S CARET-DIAG` → 引入于 `6281199`（2026-05-18，
   "fix:光标错位，删除的不是光标位置的文字"）。是那次修复的临时取证探针，
   5 个多月未清退，也无任何 postmortem/HANDOFF 引用它（`grep -r CARET-DIAG
   docs/` 零命中）——纯 debris。
2. **违反文件自身声明**：同文件 `logNode` 回调（`:358`）注释明确写着
   "Diagnostics removed — **Rust structured logging handles this**"。这两条
   log 直接打脸该策略。
3. **信息冗余**：caret/命令状态 Rust 侧已有 `chain_trace!` 承载
   （`command.rs:125` `cmd.backspace` 等）；TS 侧如需再取证，有带闸门的
   `emitPdfDiagnostic`（`verboseOnly` + console sink 限流，ADR-0015）可用。
4. **热路径定级**：`onBeforeInputRequested` 每击键驱动 `renderActiveEditor`
   并在 `changed` 时触发 `renderCurrentPage('editorVisibility')`——它就在
   单一渲染链的入口上；无条件对象分配 + console I/O 每击键执行一次。
5. **范围摸排**：`grep console.* src/bridge/editor/` → 全目录**仅**这两处；
   其余 `console.warn`（`pdf_viewer_api`/`render_flow`/`vector_page_bundle`）
   均在真故障路径（§〇.5 明确保留），`wasm_loader`/`main.ts` 为一次性启动
   日志——**不进本轮**。

## Decision

1. 删除上述两处 `console.log('[CARET-DIAG]', …)` 块。
2. **caret 修复逻辑零改动**：`api.syncInput` 先于 `api.applyCommand` 的同步
   顺序（该修复的实质）原样保留。
3. 补红灯契约 `src/__tests__/editor_input_path_clean.test.ts`（2 例，源码
   扫描）：编辑桥目录零 `CARET-DIAG` 标记 / 编辑桥目录零无条件
   `console.log|debug|info`（error 流归 `emitPdfDiagnostic` 的 ERROR/WARN，
   不受限流与门禁约束的语义不变）。

### 行为等价性

- 纯删除两条日志语句及其字段对象分配；被日志引用的变量
  （`hostCaret`/`lastRustCaretIndex` 等）的**读取与传递路径不变**——
  `lastRustCaretIndex` 在同函数后续 `rememberRustCaret` 中照常使用。
- 纯 TS 改动，**未动 Rust/wasm**，wasm 产物与哈希不变。
- 编辑输入行为由既有契约守护：vitest 全量 + 实机 `editor_bugs`（击键保真）
  + `desktop_ui_controls`（含 ADR-0057 格式工具栏交互 9/9）。

## Consequences

### Positive

- 每击键省去一次 5 字段对象分配 + console I/O；输入路径回归该文件的
  "Rust structured logging" 单一诊断策略。
- 哨兵把"编辑桥零无条件日志"钉死，防止下一条诊断探针滞留热路径。

### Negative

- 无。若未来再查光标类缺陷，按 §五 工作流临时加探针、修复后随批删除即可
  （本次即是清退 5 个月前未删的旧探针）。

## 门禁与判读

- vitest **296**（294+2 哨兵，58 文件）/ tsc 0 / TS 构建 0 /
  **E2E editor_bugs 1/1 + desktop_ui_controls 9/9**。
- 本循环纯 TS：无 Rust 改动，无 wasm 重建；E2E 前按 §六 仅需 `e2e:build`
  （TS 变更进入二进制资源）。

## 关联

- 立项：B1 再取证（`docs/architecture-review-2026-10-18.md` §B1）的副产品，
  独立成环（宪法 §〇.5 死门禁，优先级高于 B1 结构项）。
- 前例：ADR-0013（渲染热路径日志纪律）、ADR-0022（abort/stale 归 DEBUG）、
  ADR-0015（console sink 限流）。
- 引入残留的提交：`6281199`（2026-05-18 光标错位修复）。

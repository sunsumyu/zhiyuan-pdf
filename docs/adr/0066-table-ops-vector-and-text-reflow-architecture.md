# ADR-0066: `tableOps` 表格编辑的矢量线与文字坐标重排架构

- **状态**：Proposed（待开工实现）
- **日期**：2026-12-15
- **关联计划**：[2026-12-15-jiguang-parity-implementation-plan.md](../plans/2026-12-15-jiguang-parity-implementation-plan.md)（Phase E / Ticket 05）
- **前置依赖**：Phase D（[table_detection.rs](../../crates/pdf-viewer-core/src/render/table_detection.rs)，已合入 `196f5b7`）

---

## 1. 背景与问题

Phase D 已在 `pdf-viewer-core` 实现基于横竖矢量线网格的只读表格识别（含 `>= 5000` 对象熔断）。要支持 `tableOps`（`insertRow` / `deleteRow` / `insertColumn` / `deleteColumn` + 单元格文本改写），必须明确：
1. **三层边界**：校验、坐标重排与 PDF 写回分别落在哪一层，避免 TS 侧伪造编辑语义。
2. **矢量线与文字联动**：增删行/列时，表格外框与内部网格线、单元格内文字及表格下方/右侧页面内容的坐标如何同步重排。
3. **原子性与 `validateOnly`**：如何在不污染 `PageState` 与 `ui_state_store` 的前提下完成预检与撤销。

---

## 2. 决策（Decisions）

### 2.1 三层职责划分（对齐 `AGENTS.md` §二）
- **`pdf-viewer-core`（纯计算）**：
  - 校验 `TableOp` 合法性：单数操作名（显式拒绝 `insertRows`/`deleteColumns` 等复数幻觉）、`count ∈ 1..=200`、单模式校验（禁止同请求混用 `textOps` 与 `tableOps`）。
  - 计算纯几何重排计划 `TableReflowPlan`：输入 `DetectedTable` + `TableOp`，输出：
    - 新的行列边界（`row_edges` / `col_edges`）
    - 新增/删除的水平与垂直矢量线段描述
    - 各单元格文本与下方内容块的位移增量 `dy` / `dx`（仅平移不改变字体/字号）。
- **`pdf-viewer-ui`（WASM 边缘）**：
  - `*_service.rs`：读取当前页 `DetectedTable`，调用 core 生成 `TableReflowPlan`；支持 `validateOnly: true`（仅返回预检结果与 `failureCode` / `retryable` / `nextAction`，零状态写入）。
  - `*_api.rs`：仅做薄反序列化与委派导出。
- **`src-tauri`（原生 PDF 写回）**：
  - 在 `pdf_write` 管线新增 `TableReflowPatch` 写回通道（原生 PDF Y-Up 空间）：按 `TableReflowPlan` 更新内容流中的表格网格线路径（`m`/`l`/`S`）与受影响文本 `Tm` 坐标，复用现有 `PdfModifications` 历史栈支持撤销与保存重开。
- **`src/bridge/ai`（TS 呈现桥）**：
  - 仅转发结构化 `tableOps` 与展示 `validateOnly` 回执，**严禁在 TS 侧计算行列坐标或校验规则**。

### 2.2 坐标重排规则（MVP 边界）
- **`insertRow(at, count)` / `deleteRow(at, count)`**：
  - 行高取目标行（或相邻行）高度 `row_h`，总垂直位移 `Δy = ±count * row_h`。
  - 表格内 `row >= at` 的横线与单元格文字整体平移 `Δy`；表格外垂直线（`x ∈ [left, right]`）底端延伸或收缩 `Δy`；表格下方同页段落应用 `Δy` 位移。
  - 若 `deleteRow` 导致 `row_count - count < 1`，拒绝并返回 `EDIT_DENIED`（`retryable: false`）。
- **`insertColumn(at, count)` / `deleteColumn(at, count)`**：
  - 列宽受页面可用宽度约束；若扩展后超出页面右边距，默认等比压缩受影响列宽或拒绝（`TABLE_WIDTH_OVERFLOW`）。
- **明确不做（留待后续 ADR）**：跨页自动分页拆表、`mergeCells` / `splitCell`、`layoutRotation != 0` 的旋转表格重排。

---

## 3. 后果与验收

- **收益**：复用现有 `table_detection.rs` 与 `PdfModifications` 撤销/保存链，不引入第二套状态存储。
- **验收**：需先落地红灯契约（复数操作名拒绝、`count` 越界、单模式冲突、`validateOnly` 零副作用、保存并重开后行列与文本持久化一致），再实现并通过全量 Rust/WASM/Vitest/`e2e:build`/`e2e:real` 门禁。

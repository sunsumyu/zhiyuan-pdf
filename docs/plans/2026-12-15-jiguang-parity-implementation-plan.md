# 纸鸢（pdf-viewer-standalone）极光 PDF 对照实现计划（v2）

- **日期**：2026-12-15（经 Matt 双轴 `code-review` 修订为 v2）
- **分支基线**：`refactor/debt-cleanup` @ `32d69c5`
- **参考来源**：[2026-12-13-jiguang-pdf-reverse-engineering.md](../archive/2026-12-13-jiguang-pdf-reverse-engineering.md)
- **约束宪法**：根目录 [AGENTS.md](../../AGENTS.md)（单一渲染链、单写者铁律、契约先行、热路径洁净、知识随码入库、E2E 前置）

---

## 一、已完成基线（不重复投入）

| 领域 | 已落地成果 | 提交 |
|---|---|---|
| 文本编辑与字体写回（9 项 P0/P1/P2） | 跨页碰撞修复、Y-Up 写回、空段落删除、去白底遮罩、GID TrueType 子集化与 `/FlateDecode`、`can_encode` 守卫、多样式逐 run 写回、`importPatch` 原子校验、批量替换与 `validateOnly` | `ab7b592` ~ `89b1fec` |
| PDF 显示准确性（Phase 1/2/4） | Bézier `c`/`v`/`y`、多子路径、线样式、`even-odd`、虚线 `d`、图片仿射矩阵（含 `img.f`）、`W`/`W*` 裁剪栈 | `300dd34` / `689beca` / `dc20517` / `d5ba749` |
| AI 编辑 PDF（Phase 3/5 + 审查修复） | `readEditableRegions`、`resume_ai_planner.ts`、`whole-document` 多页规划（上限 20 页）、`DEFERRED_PATCH_NOT_MATERIALIZED` 守卫、结构化错误码与 `retryable`/`nextAction`、富文本 `style` 规划/预览/一键应用、失败重试按钮 | `5037334` / `1849ac6` / `d5ba749` / `69cf432` / `58c68eb` / `b0cbb50` / `6ce8f28` |
| `[annot-ai]` 批注建议 MVP（Ticket 02） | `resume_ai_annotations.ts` 复用 `PdfPageAnnotationTarget` 与 `extractJsonObject<T>`，支持 `comment`/`highlight` 校验与状态流转 | `32d69c5` |

---

## 二、剩余实现阶段（明确三层归属、红灯契约与依赖）

> 并发冲突说明：**Phase B** 与 **Phase E** 均会修改 AI planner/controller 协议与单模式分发，必须串行执行（推荐顺序：B → C → F → D → E）。

### Phase A — 真机联调基线（Ticket `01`，无阻塞，随时并行）
- **样本与落盘**：使用真实多页中文简历 PDF + 真实 Gemini API Key；验收记录与可复现缺陷写入 `docs/bug-postmortems/`（修复时与源码、红灯契约、`docs/HANDOFF.md` 同批 commit，遵循 `AGENTS.md` §〇.4/§五）。
- **验证项**：
  1. 曲线、虚线、圆角裁剪图片、旋转图片及缩放过渡显示正确。
  2. 手动修改文字 + 加粗/颜色/字号，保存并重开无倒字/乱码/丢样式。
  3. AI「当前页」与「整份简历」生成文本/样式建议 → 应用 → 保存 → 重开。

### Phase B — `M6` 收口：`[annot-ai]` 接入 AI 面板与现有批注桥（Ticket `02` 收尾，无阻塞）
- **三层归属**：
  - 批注持久化与撤销唯一 owner：现有 `CommentManager`（通过 `pdf_comment_wasm_bridge.ts` 的 `addRegionCommentRequest` / `deletePageAnnotationRequest`）。**不新建第二套批注存储或撤销栈。**
  - TS 侧（`resume_ai_controller.ts` / `resume_ai_panel_view.ts`）：在规划请求中传入当前页 `PdfPageAnnotationTarget[]`，区分渲染正文改写卡片与批注建议卡片，失败时展示 `errorMessage` 与重试按钮。
- **红灯契约（先红后绿）**：
  - 目标列表注入 AI 请求、目标缺失返回 `ANNOT_TARGET_NOT_FOUND`。
  - 写入成功走 `addRegionCommentRequest` 且可撤销；写入失败进入 `failed` 并正确渲染失败态 UI。

### Phase C — `M1/M2` 收口：PDF 文字对象裁剪路径（Ticket `03`，无阻塞）
- **三层归属**：
  - `pdf-viewer-core`：`VectorTextObject` 新增 `clip_paths: Vec<VectorClipPath>` 并在 `VectorPageModel::flip_y` 复用 `flip_y_clip_paths`。
  - `src-tauri`（`models.rs` / `content_parser.rs`）：跟随 `GraphicsState.clip_paths` 随 `q`/`Q` 保存恢复，记录 `W`（nonzero）与 `W*`（even-odd）。
  - `pdf-viewer-ui`（`render/canvas/vector.rs`）：`draw_text_object` 在独立 `ctx.save()`/`ctx.restore()` 内复用 `apply_clip_paths`，**严禁在热路径添加无条件日志或 `JSON.stringify`（`AGENTS.md` §〇.5）**。
- **红灯契约（先红后绿）**：
  - 行为测试验证 `q ... W/W* n ... BT ... ET ... Q` 内文字携带对应 `clip_paths`、`Q` 后清空、`flip_y` 坐标一致、nonzero/even-odd 标志正确。
- **必跑门禁**：`npm run wasm:pdf-viewer-ui && npm run e2e:build` 后执行 `e2e:real` 与 `zoom_*.spec.ts` 回归。

### Phase F — `M3` 无 `/ToUnicode` 字体用户可读引导（Ticket `06`，**解除对 Phase A 的硬阻塞，可用合成 PDF 独立启动**）
- **三层归属**：
  - `pdf-viewer-core` / `src-tauri`：复用既有 `ParsedFont::can_encode` 守卫（**严禁在 TS 侧做字体编码推断**），输出规范错误码 `UNENCODABLE_FONT_MISSING_TOUNICODE`。
  - TS 侧（`resume_ai_planner.ts` / 面板提示）：遇到该错误码时将区域显式标记为“不可安全自动改写”并展示中文告警（严禁静默跳过或生成乱码补丁）。
- **红灯契约（先红后绿）**：
  - 合成缺失 `/ToUnicode` 的 Type0/符号字体 PDF 触发 `UNENCODABLE_FONT_MISSING_TOUNICODE` 与 AI 告警。
  - 正常可编码字体不受影响。

### Phase D — `M4` 表格只读识别与 5000 对象熔断（Ticket `04`，无阻塞）
- **三层归属（修正 v1 倒置写法，对齐 `AGENTS.md` §二）**：
  - `pdf-viewer-core`（纯计算）：基于页面矢量横竖线网格 + 文本对齐实现表格检测，并内置 `MAX_TABLE_RECOGNITION_OBJECTS = 5000`（`0x1388`）熔断逻辑（计数口径：当页解析出的 `VectorRenderObject` 总数，含路径/图片/文本）。**热路径零日志。**
  - `pdf-viewer-ui`：`*_service.rs` 封装读取当前页计划并调用 core；**`*_api.rs` 仅做薄反序列化与委派导出**。
- **导出字段契约**：
  - 常规返回：`tables: [{ tableId, rowCount, columnCount, cells: [{ row, col, bbox, text }] }]`、`pageObjectCount`、`recognitionSkipped: false`。
  - 熔断返回：`tables: []`、`pageObjectCount`、`recognitionSkipped: true`、`skipReason`。
- **红灯契约（先红后绿）**：常规网格表格提取正确；对象数 `>= 5000` 时立即熔断且不阻塞主渲染。

### Phase E — `M4/M5` AI 表格基础编辑 `tableOps` MVP（Ticket `05`，**阻塞于 Phase D，且开工前须经 `/grill-with-docs` 确认 PDF 表格写回方案**）
- **三层归属**：
  - `pdf-viewer-core` / `src-tauri`：承载 `insertRow` / `deleteRow` / `insertColumn` / `deleteColumn`（`count ∈ 1..=200`）单数校验、复数操作名拒绝（`insertRows`/`deleteColumns` 等）、单模式校验（禁止同请求混用 textOps 与 tableOps）、`validateOnly` 事务试跑与结构化失败回执（`failureCode`、`retryable`、`nextAction`）。**TS 不得自行实现编辑语义。**
- **待拍板设计点**（用 `/grill-with-docs` 决议后开工）：行列增删写回 PDF 时如何重排下方/右侧矢量线与文字坐标。
- **红灯契约与门禁**：覆盖单模式拒绝、复数幻觉拒绝、`count` 越界拒绝、`validateOnly` 零副作用、保存并重开持久化验证；改动 Rust 后必跑 WASM 重建 + `e2e:build` + `e2e:real`。

---

## 三、明确排除（Out of Scope，含 v1 漏列项）

- `pdfact.dll` 商业会员/权限/活动壳。
- `kpdfcore.exe` 的 Word/Excel/PPT/OFD/CAD 互转与批处理子进程。
- `font_recognize.dll` 离线 NCNN 6,623 类字形识别模型。
- `pdfaihelper.exe`（本地 `MyFreeType` 字体样本渲染独立进程）。
- `chatai.exe` 独立 Qt 进程（纸鸢已在主应用内建 AI 面板）。
- 逆向报告中暂不纳入本轮 MVP 的高阶项：`[annot-ai]` 其余 9 类批注（`callout`/`imageStamp`/`ink`/`arrows` 等）、`pageContent` 图像/矢量/移动/层级 ops（`insertImage`/`replaceImage`/`insertVector`/`vectorStyle`/`move`/`zorder`/`remove`）、`tableOps` 高阶操作（`insertTable`/`mergeCells`/`splitCell`/`resize*`/`moveTable`/`setCellStyle`）、`validateOnly` 物理回滚验证（`rolled_back`/`rollback_failed`）与 `line_start_punctuation` 检查、双层 OCR `quads` 映射与 `GetTextRangeInfoJson`。

---

## 四、统一验收门禁（每阶段必跑）

- **纯 TS 阶段**：`npx vitest run src/__tests__/` + `npm run build`（`tsc && vite build`）
- **涉及 Rust / WASM 阶段**（严格按顺序）：
  1. `cargo test -p pdf-viewer-core` + `cargo test -p pdf-viewer-standalone`
  2. native + wasm32 双目标 `cargo clippy -- -D warnings`（0 warning）
  3. `npm run wasm:pdf-viewer-ui && npx wasm-pack test --node crates/pdf-viewer-ui`（先重建 WASM，再跑含 mtime 哨兵的 `vitest`）
  4. `npm run e2e:build && npm run e2e:real`（渲染/裁剪改动加跑 `npm run e2e -- --spec "tests/e2e/specs/zoom_*.spec.ts"`；里程碑收口加跑全量 `24/24` E2E）
- **入库要求**：postmortem / ADR / `docs/HANDOFF.md` 与对应源码及测试同批 commit（`AGENTS.md` §〇.4）。

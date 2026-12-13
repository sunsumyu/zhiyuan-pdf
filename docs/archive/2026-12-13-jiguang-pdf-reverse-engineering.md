# 极光 PDF (`qHome_1_2.exe` / `fastpdf.exe`) 深度逆向与纸鸢改造归档报告

## 1. 目标二进制与模块架构

从 `qHome_1_2.exe` 解包出的核心模块分工如下：

| 模块 | 大小 | 职责（来自 RTTI、PDB 路径与字符串实证） |
|---|---|---|
| `fastpdf.exe` | 38.37 MB | 主进程 + 定制 Pdfium 引擎（`EnginePdfium` / `CPDF_TypesetEditor` / `CPDF_ElementTypeset`）、`sfntly` 字体子集化、Agent 事务 JSON 协议 |
| `node.dll` | — | 内嵌 Node 运行时，驱动上层业务与 JSON 协议交互 |
| `font_recognize.dll` | 104 KB | 基于 `ncnn.dll` + `fontrecognize.kmod` + `font\ikeymap.json` 的本地神经网络字形识别（`AVKFontRecognize`） |
| `pdfaihelper.exe` | 1.97 MB | `pdfreader_fastocr` 进程（内置 FreeType/FontMetrics，承担 OCR 与 AI 辅助） |
| `chatai.exe` | 1.17 MB | Qt 文档 AI 对话界面（`ChatPdfAiWidget`、`docchat/ask_question`、`chatHistoryRecord.db`） |
| `pdfact.dll` | 753 KB | 会员权限/活动与字体池适配层（`AVBkFontPool`、`vip_sdk_pdf`） |

---

## 2. 文本编辑与字体子集化核心（`fastpdf.exe`）

1. **排版编辑体系**：
   - 以 `CPDF_TypesetEditor` + `CPDF_ElementTypeset` + `CPDF_FreetextTypeset` 为核心，通过 17 个 `CPDF_EditCommandReceiver` 子类（如 `CPDF_EditCommandReceiverReplaceText`、`CPDF_SetPageObjectMatrixReceiver`、`CPDF_SetPageObjectColorReceiver`、`CPDF_EraseContentReceiver` 等）落地可撤销命令。
2. **字体二进制子集化**：
   - 内嵌 Google `sfntly`（`SubsetFont`）做 TrueType 字体子集化，避免把整颗 10–20 MB 中文字体裸塞进 PDF。
3. **无 `/ToUnicode` 时的本地 OCR 回退**：
   - 当 PDF 缺少或损坏 `/ToUnicode` CMap 时，`FontRecognizeWrapper` 调用 `font_recognize.dll` + `fontrecognize.kmod` 识别字形渲染位图，防止直接写回乱码。

---

## 3. Agent / AI 事务型 JSON 编辑协议（`0x17ab000–0x17b1000`）

`fastpdf.exe` 在引擎层暴露了面向自动化与 AI 的 **页面内容读写与批注协议**（`EnginePdfiumGetPageContent` / `EnginePdfiumSetPageContentJson` / `EnginePdfiumApplyPageContent`）：

### 3.1 `pageContent` 主入口与单模式约束
- 入口操作：`op = "get" | "apply"`，`params.pageNo` 为正整数。
- 支持的 `editMode` / `ops`：
  - **文本**：`setText`、`insertText`、`style`（`<range>...</range>` 或 `styleId` + 根 `style` 映射，强制 `plain text` 与 `get` 原文严格一致）、`clearTextStyle`、`paragraph`（`paragraphPatch`）
  - **图像与矢量**：`insertImage`、`replaceImage`（带 `sourceFileBytesSha256` / `imageSha256` 指纹）、`insertVector`（`shapeType`、`pathCmd`、`bbox`、`points`）、`vectorStyle`
  - **布局与表格**：`move`（`targetBbox` 或 `delta [dx, dy]`）、`zorder`、`remove`、`table`（`tableOps`）
- **单模式铁律**：单次调用内所有 `ops` 必须映射到同一 `editMode`（`"all ops in one call must map to the same editMode"`）。

### 3.2 `tableOps` 表格编辑子协议
- 支持 `insertTable`（`bbox`、`rowCount`、`columnCount`、`rowHeights`、`columnWidths`、`layoutRotation` 为 90° 整数倍、`cells`）、`insertRow` / `deleteRow`（`count` ∈ `[1, 200]`）、`insertColumn` / `deleteColumn`、`resizeRow`、`resizeColumn`、`resizeTable`、`moveTable`、`mergeCells`、`splitCell`、`setCellStyle`。
- 显式拦截 LLM 常见复数幻觉：`"unsupported plural table operation; use singular insertRow/deleteRow/insertColumn/deleteColumn with count"`。

### 3.3 `validateOnly` 事务试跑与自愈诊断
- `params.validateOnly = true` 在真实事务中执行并回滚（`rolled_back` / `rollbackVerified`），输出文本前后一致性指标（`afterLiveText`、`afterPlainText`、`afterPlainNewLines`）。
- 失败返回结构化字段：`failureCode`（`EDIT_DENIED`、`TARGET_NOT_FOUND`、`text_integrity_mismatch`、`line_start_punctuation`）、`retryable`、`textValidation`、`changedAreas` 及 `nextAction`：
  > `"Run the same edit with validateOnly=true, inspect textValidation, then retry with fresh objectRef values."`

### 3.4 `[annot-ai]` AI 批注协议
- 覆盖 `areaHighlight`、`regionHighlight`、`ellipse`、`callout`（`calloutLine.knee`）、`freeText`、`typewriter`、`stickyNote`、`imageStamp`、`ink`、`link`（`goTo`/`openfile`/`launch` + `zoomMode`）、`arrows`，全部经 `CPDF_AnnotCommandReceiverModify` 提交以支持撤销。

---

## 4. 已在纸鸢（`pdf-viewer-standalone`）落地的 9 项改造

基于上述逆向审计，已在 `refactor/debt-cleanup` 分支完成全部 P0/P1/P2 修复闭环（每项均含 postmortem、红灯契约、实现与全门禁验收）：

- **P0-1**（`ab7b592`）：跨页编辑碰撞与保存丢数据修复（页级作用域 `scoped_region_key` + 分页写回）
- **P0-2**（`4eb2d8f`）：PDF 写回 Y 轴倒字与多行向上堆叠修复（全链路回归原生 PDF Y-Up）
- **P0-3A**（`eb1e52d`）：空段落删除保存静默丢失修复 & 读写 `obj_counter`/`'`/`"` 状态对齐
- **P0-3B**（`2aa2431`）：移除 `canvas_overlay.rs` `#ffffff` 白底遮罩违宪残留
- **P1-1**（`f770664`）：嵌入替代字体保留 GID 的 TrueType 二进制子集化 + `/FlateDecode` 压缩
- **P1-2A**（`25658f4`）：缺失 `/ToUnicode` 的 `Type0`/符号字体 `can_encode` 守卫
- **P1-2B**（`ac5c1dc`）：同行多样式 `new_runs` 逐 run 写回（保留各自颜色、字号与局部下划线）
- **P2-1**（`51382c7`）：`importPatch` `originalText` 与目标区域存在性原子校验
- **P2-2**（`89b1fec`）：`searchFacadeBatchReplace` 落地与 `validateOnly` / `validatePatch` 无副作用预检

---

## 5. `font_recognize.dll`（NCNN 本地字形识别）反汇编实证（`0x1000198c–0x10001bc9`）

`font_recognize.dll` 是一个轻量级 COM In-Proc Server（仅导出 `DllCanUnloadNow` 与 `DllGetClassObject`），核心推理函数 `KFontRecognize` 流程如下：

1. **尺寸上限守卫（`0x1000198c–0x1000199d`）**：校验输入字形位图宽高均 `<= 0x258`（`600` 像素），超限直接拒绝。
2. **紧致前景裁剪（`0x100019ca` → `0x10001c60`）**：计算非背景像素的紧致外接框，面积 `< 1` 时返回 `E_FAIL`（`0x80004005`）。
3. **等比缩放至长边 `128` px（`0x10001a01–0x10001a2d`）**：若 `h >= w` 则缩放为 `h = 128, w = (w * 128) / h`；反之 `w = 128, h = (h * 128) / w`。
4. **NCNN 推理与 Argmax（`0x10001b31–0x10001bc9`）**：向 `ncnn.dll` Extractor 喂入 `"input"` 张量并提取 `"output"`（`float32` 向量），做线性 `argmax`（`movss xmm0, [ecx + 4*eax]; comiss xmm0, xmm1`）得到类别下标，由上层查 `font\ikeymap.json`（实测含 **6,623** 个 Unicode 字符映射）还原字符。

---

## 6. `EnginePdfiumGetPageContent` 表格识别熔断阈值实证（`0x1015df4–0x1016530`）

1. `0x1015df4` 获取当前页 PDF 对象总数 `pageObjectCount`（存 `[ebp - 0xa8]`）。
2. `0x1015e43` 与 `0x1015f7e` 两处执行无符号阈值比较：
   ```text
   cmp dword ptr [ebp - 0xa8], 0x1388   ; 0x1388 = 5000
   jb  <run_table_recognition>
   ```
3. 当 `pageObjectCount >= 5000` 时，引擎自动熔断跳过开销高昂的表格结构识别，并在返回 JSON 中写入 `pageObjectCount`、`recognitionSkipped: true` 及提示 `"table recognition skipped because the page contains too many objects"`，保证普通文本/图像/矢量提取不卡死。

---

## 7. `pageContent` RPC 分发与 AI 翻译通道实证（`0x102bc66–0x102bd49`）

1. **`pageContent` 分发入口（`0x102bc66–0x102bd49`）**：
   - 将入参 `op` 与 `"get"`（`0x1baf2a0`）、`"apply"`（`0x1baf2a4`）比对；
   - 不匹配时构造错误码 `"UNSUPPORTED_OP"`（`0x1baf2c4`）与提示 `"op must be get or apply"`（`0x1baf2ac`），经统一响应构造函数 `0x1023000` 返回结构化 JSON。
2. **变更区域追踪与 AI 翻译链路（RTTI 实证）**：
   - 内部通过 `BuildPageContentJson` / `BuildChangedAreasJson`（`PageContentChangedArea`）序列化增量变更框；
   - 上层 AI 翻译模块通过 `AiTranslateApi::applyUploadPageContent(QString, int, QString, QString, bool)` 与 `uploadPageContent` 信号槽驱动页面内容上传与回写。

---

## 8. `textValidation` 分类与 `validateOnly` 回滚验证实证（`0x1022875–0x102a3d9`）

1. **`textValidation` 错误归类（`0x102a355–0x102a3d9`）**：
   - 引擎对排版后文本校验串做分类映射，将底层的文本一致性与中文避头尾标点检查归并为机器可读码 `"text_integrity_mismatch"`（`0x1baf3f0`）与 `"line_start_punctuation"`（`0x1baf408`）。
2. **`validateOnly` 回滚校验（`0x1022875–0x10228ee`）**：
   - 试跑完成后检查回滚状态位 `[ebp - 0x8b7]`：成功标记 `"rolled_back"`（`0x1bac240`）；失败标记 `"rollback_failed"`（`0x1bac230`）并显式报错 `"validation completed but rollback could not be verified"`（`0x1baec20`），避免静默残留脏状态。

---

## 9. `pdfaihelper.exe` 实际职责澄清（导入表与 RTTI 实证）

- 导入表仅依赖系统基础 DLL（`KERNEL32`、`USER32`、`SHELL32`、`ADVAPI32`、`ole32`、`SHLWAPI`），**无网络库与 NCNN 依赖**。
- 业务 RTTI 核心类为 `.?AVMyFreeType@@`（搭配 `nlohmann::json` 与 PPL 并发任务），负责本地 FreeType 字体解析与字形样本渲染（`fontgen.png` / `Fonts\`），并非云端 AI 推理进程。

---

## 10. `kpdfcore.exe`（.NET / Aspose 格式转换子进程）实证

- `kpdfcore.exe` 仅导入 `mscoree.dll!_CorExeMain`，是一个 **C# / .NET 独立工作进程**（命名空间 `Pdfcore.Src.*`），通过 `GetTaskParamByCoreID` 与 `KPdfNative` 接收主进程任务。
- 封装 `aspose.pdf.dll`、`aspose.words.dll`、`aspose.cells.dll`、`aspose.slides.dll`，专门承担重型格式转换与批处理操作，与交互编辑主进程（`fastpdf.exe` 定制 Pdfium）物理隔离：
  - 格式互转：`Pdfcore.Src.Convert.{Word, Excle, PPT, Image}`、`CODE_OFD_TO_PDF`、`CODE_IMAGE_TO_PDF`、`CODE_PDF_CANTO_CAD`
  - 批处理：`CODE_MERGE_PDF`、`CODE_SPLIT_PDF`、`CODE_COMPRESS_PDF`、`CODE_PDF_TO_CURVE`（文字转曲）、`CODE_PDF_WATERMARK_REMOVE`、`CODE_PDF_EXTRACT_IMAGES`

---

## 11. `fastpdf.exe` 其余核心引擎接口（RTTI 签名实证）

- **表格与文本选区 JSON 导出**：
  - `EnginePdfiumGetPageTablesJson(EngineBase*, int)`
  - `EnginePdfiumGetTextRangeInfoJson(EngineBase*, int, const std::string&)`
  - `TextRangeAreasToQuadsJson(const std::vector<PageContentChangedArea>&)`
- **双层 OCR PDF 文本映射**：
  - `AppendOcrTextRanges(...)` 与 `OcrLineRectsToQuadsJson(const std::vector<RectFl>&)` 把 OCR 行框转为与矢量文本一致的四点坐标（`quads`），供 `TipWidgetDoubleLayerPDF` 与统一选区编辑复用。
- **渲染与测宽抽象**：`WinPainter`（`engines::IPainter`）与 `WinTextMeasure`（`engines::ITextMeasure`）。

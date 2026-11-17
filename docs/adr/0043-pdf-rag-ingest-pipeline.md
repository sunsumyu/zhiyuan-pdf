# ADR-0043: PDF → RAG 入库管线——core 纯计算切块 + 独立 `rag-ingest` bin

## Status

Accepted

## Context

产品愿景（README「语义化重组」）要求把 PDF 从"可看"变成"可检索的数字资产"，
即：抽取 → 切块 → 向量化 → 入库 → 检索。落地前全仓勘察结论：

- **无任何既有 RAG/向量/embedding 实现**；`docs/` 中"向量"均指渲染用
  `NativeVectorPageModel`，非向量库。
- **抽取层已现成**：`pdf-viewer-core` 的
  `document::page_region_context::build_page_region_context` 产出
  `PageRegionContextOutput`——每页已切好 `paragraph_regions` /
  `list_item_regions` / `visual_lines`，**带坐标、字号、字体、样式**。这比裸
  `pdftotext` 按字数硬切质量高一个档，是切块的理想输入。
- **LLM 调用有先例**：`src/bridge/ai/resume_ai_client.ts` 已在调 Gemini，
  key 经 Tauri FS 插件存 `ai-settings.json`。

约束（AGENTS.md）：

- §二 三层边界——切块是纯计算（core），网络/向量库 I/O 属原生侧，严禁渗透。
- §〇.3 契约先行——新行为先写红灯契约再实现。
- §〇.4 知识随码入库——ADR 与源码同批 commit。
- 依赖洁癖：引入 `reqwest` 做 embedding 会把 `aws-lc-sys`/`cmake`/`quinn`
  等 ~500 行重依赖拖进 `Cargo.lock`，与"离线可构建"冲突。

## Decision

**两件产物，边界清晰：**

### 1. `crates/pdf-viewer-core/src/rag/`（纯计算）

- `chunker.rs`：`PageRegionContextOutput` → `Vec<Chunk>`。`Chunk` 携带
  `page_index / region_id / text / left·right·top·bottom / font_size /
  is_heading`，命中可直接映射回屏幕框。
- `ChunkOptions { max_chars, heading_ratio }`；`median_font_size` 供标题启发式
  （字号 ≥ ratio × 页中位数即标 `is_heading`）。
- 切分按句末标点（`。！？.!?\n`）优先断句，单句超限才硬切；**不丢不重字符**。
- 零 I/O、零全局态、零新依赖（仅 `serde`）。

### 2. `crates/rag-ingest/`（独立 bin，非 Tauri 生命周期内）

- 五段管线：`lopdf` 抽取 → core 切块 → `Embedder` trait 向量化 →
  JSON 存储（暴力余弦）→ 检索。
- `embed.rs` 定义 `Embedder` trait；默认 `HashEmbedder`（字符 2/3-gram FNV
  哈希 + L2 归一，**确定性、零依赖**）保证离线可跑与可测。真实后端
  （智谱/Gemini/本地 ONNX）只需实现 trait 并替换构造点，`dim` 入库/查询须一致。
- `store.rs`：可移植 JSON（`version/dim/source/chunks`），暴力余弦。千级 chunk
  够用；更大规模在同一 `Store` 形状后换 `sqlite-vec`/LanceDB/Qdrant。
- **默认构建零新增外部依赖**：`Cargo.lock` 仅增 `rag-ingest` 一条（11 行）。
  刻意不内置 HTTP client，保持离线与依赖轻量。

## Consequences

### Positive

- 复用既有结构化模型切块，质量与元数据（页码/坐标/标题）天然优于通用方案。
- 三层边界不被破坏：core 只算，I/O 全在原生 bin。
- 整条链路离线可复现（`HashEmbedder`），CI/测试无网络依赖。
- 向量后端可替换：换库/换模型不动抽取与切块。

### Negative / 已知局限

- `extract.rs` 用 `lopdf::extract_text` 行级抽取，**不还原字体度量**，故该路径
  `font_size` 中性、`is_heading` 恒 false。要启用标题检测需改喂 core 的
  `build_page_region_context` 输出（结构化路径，已在 `extract.rs` 注释标注）。
- `HashEmbedder` 是**词法**嵌入，非语义模型，仅适合冒烟/小样例；生产需换真实
  embedding。
- 暴力余弦 O(N·dim)，大库需 ANN 索引。

## 门禁与判读

- core 契约：`rag::chunker` 5 例（空页 / 元数据保留 / 超长切分不丢字符 /
  标题启发式 / 多页顺序）——**实现前 5/5 红（`todo!()`），实现后 5/5 绿**。
- `cargo test -p pdf-viewer-core`：**284**（279 基线 + 5 契约）。
- `cargo test -p rag-ingest`：6 例（embed 确定性/归一 + 相似度排序 + 余弦边界 +
  store 往返 + 段落切分）全绿。
- `cargo clippy -p pdf-viewer-core -p rag-ingest -- -D warnings`：0 warning；
  core 另验 `--target wasm32-unknown-unknown` 0 warning（§一 双目标）。
- 端到端冒烟（真实 fixture）：`sample.pdf`→1 chunk、`multipage.pdf`→4 chunk；
  查询 "page 3" 命中 Page 3 排首位。

## 关联

- 输入模型：`crates/pdf-viewer-core/src/document/page_region_models.rs`
  （`PageRegionContextOutput`）。
- 边界铁律：AGENTS.md §二（三层边界）、§〇.3（契约先行）、§〇.4（知识入库）。
- 后续（未做）：存储层换 ANN；接真实 embedding 与问答拼 prompt（复用 `resume_ai_client` 的 key 管理）。


## Addendum 2026-11-18 — 结构化路径落地（标题检测启用）

- **取证修正**：`build_page_region_context` 的输入 `NativePageModel` 的生产链在
  **src-tauri 应用层**（`native_page_from_vector_model(NativeVectorPageModel)` ←
  `resolve_display_list` 内容流解释）——core/rag-ingest 不可直达，原"接输出即可"
  的预估低估为立项级。
- **落地方案（轻量替代）**：rag-ingest 自建**内容流迷你解释器**
  （`interpret_page_ops`：Tf 字号 / Td TD Tm T* 定位 / Tj TJ ' " 文本；忽略 Tm
  缩放与字距——标题检测只需同文档相对字号）+ `group_runs_into_regions`
  （y 降序排版、字号变化必分段、行距 <1.8×字号 连续），坐标维持 Default 与
  贫路径一致（命中映射暂不依赖 rich bbox）。`extract_pages_rich` 为主路径，
  内容流无文本时回退贫路径（`build_page` 保留）。
- **契约**：`interpret_page_ops_recovers_font_sizes` /
  `rich_regions_carry_real_font_sizes` / `rich_path_enables_heading_detection_end_to_end`
  （前红=编译失败，后绿）；**冒烟**：multipage.pdf 4 chunks fontSize=32.0（真实
  Tf，非 neutral 10.0）、isHeading=false（同字号无标题，语义正确）。
- **门禁**：rag-ingest 9/9、clippy 0 warning（`extract_pages` 贫路径导出随切换
  删除——其 `build_page`/`split_paragraphs` 保留为 rich 的 fallback）。

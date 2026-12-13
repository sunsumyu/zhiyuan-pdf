# Postmortem: 写回嵌入替代字体未做子集化与 `/FlateDecode` 压缩导致 PDF 体积暴涨

- **日期**: 2026-12-13
- **严重度**: 中高（P1；每次编辑触发系统字体回退嵌入时，即使只改几个字也会把 10–20 MB 的完整未压缩 TTF 写入 PDF，且不同文本哈希重复嵌入多个副本）
- **状态**: 本循环修复（实现保留原始 GID 的 TrueType 二进制子集化 + `FontFile2` / `ToUnicode` `/FlateDecode` 压缩）

## 现象与根因

1. `src-tauri/src/infrastructure/pdf/font/embed.rs:97-105` 中 `type0_font_object` 直接将完整的 `font.font_bytes`（来自 `standalone_ttf_bytes`，中文字体常达 10–20 MB）裸写入 `/FontFile2` 流：
   - 未剔除未使用的字形（`glyf` 占全文件 85–95%）与非必需 OpenType 排版表（`GSUB`/`GPOS`/`CBDT`/`COLR`/`DSIG` 等）；
   - 未对 `/FontFile2` 与 `/ToUnicode` 流应用 `/FlateDecode`（`zlib`）压缩。
2. 由于 `font_alias` 按字符集哈希命名（`HSAW_<ps>_<hash>`），在多处使用不同新字符的页面上会多次嵌入完整字体，导致保存后的 PDF 文件膨胀数倍乃至数十 MB。

## 修复方案

1. **新增 TrueType 二进制子集化模块**（`src-tauri/src/infrastructure/pdf/font/subset.rs`）：
   - 采用**保留原始 GID** 的子集化策略（与现有 `CIDToGIDMap /Identity`、`width_array`、`to_unicode_cmap`、`encode_text_as_glyph_ids` 零冲突无缝兼容）：
   - 从目标字符对应的 GID 集合出发，加上 `.notdef`（GID 0），在 `glyf` 表中递归追踪复合字形（composite glyph，`numberOfContours < 0`）引用的全部组件 GID，形成完整闭包；
   - 重建精简 `glyf`（仅保留闭包内字形的轮廓字节，其余置空）与 `loca`（支持在 `new_glyf.len() <= 0x1FFFE` 时自动降级为 16-bit 短格式以进一步缩减体积），同步更新 `head.indexToLocFormat`、各表校验和及 `head.checkSumAdjustment`；
   - 仅保留 PDF `/FontFile2` 必需及提示表（`head`、`hhea`、`maxp`、`hmtx`、`loca`、`glyf`、`cmap`、`name`、`post`、`OS/2`、`cvt `、`fpgm`、`prep`），剔除无关表；若遇到异常字体结构则优雅回退到完整字节流。
2. **启用 `/FlateDecode` 流压缩**（`src-tauri/src/infrastructure/pdf/font/embed.rs`）：
   - 使用已有依赖 `flate2`（`ZlibEncoder`）压缩 `/FontFile2` 流并设置 `/Filter /FlateDecode`，同时将 `/Length1` 设为子集化后未压缩的 TTF 字节长度（符合 ISO 32000-1 §9.9）；
   - 同步为 `/ToUnicode` CMap 流启用 `/FlateDecode` 压缩。

## 红灯契约（`src-tauri/tests/integration_tests.rs`，修复前红 → 修复后绿）

- `embedded_fallback_font_is_subsetted_and_flate_compressed`

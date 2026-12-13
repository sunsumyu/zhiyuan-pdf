# Postmortem: 缺失 `/ToUnicode` 的 Type0/符号字体 `can_encode` 误放行 ASCII 导致写回乱码

- **日期**: 2026-12-13
- **严重度**: 中高（P1；当原 PDF 使用无 `/ToUnicode` 的 `Type0` / `Identity-H` 字体或 `Symbolic` 符号字体时，编辑写入纯 ASCII 文本不会触发系统替代字体嵌入，而是把 1 字节原始 ASCII 直接写进多字节/符号字体流中，造成乱码与豆腐块）
- **状态**: 本循环修复（在 `ParsedFont::can_encode` 拦截缺失 `cmap` 的多字节与符号字体，并补齐 `FontDescriptor` 的 `flags` / `weight` / `is_symbolic` 解析）

## 现象与根因

1. `src-tauri/src/infrastructure/pdf/font/parse.rs:53-59` 中 `ParsedFont::can_encode` 在 `self.cmap` 为 `None` 时无条件回退到 `ch.is_ascii()`：
   - 对于 `Type0`（`Identity-H` / 多字节）字体，若原 PDF 未提供 `/ToUnicode` CMap，`can_encode` 仍对 `'A'..='Z'` 返回 `true`，导致 `resolve_text_write_font` 误判“原字体可编码”并复用原字体；随后的 `encode_text` 在 `cmap == None` 分支直接输出 `text.as_bytes()`（1 字节原始 ASCII），既不符合 `Identity-H` 2 字节编码宽度，也与字形 GID 无关，外部阅读器打开直接乱码。
   - 对于 `Symbolic` 标志（`Flags & 4`）或 `Symbol` / `ZapfDingbats` 字体，在无 `/ToUnicode` 时同样不能用 ASCII 直接映射。
2. 同时，`parse.rs:561-567` 解析 `FontDescriptor` 时虽已读取 `flags` 与 `weight`，却未写入 `FontHints` 的 `flags`、`weight` 与 `is_symbolic` 字段，导致 `target_weight_for` 的 `h.weight >= 600` 判定与符号字体识别失效。

## 修复方案

1. `src-tauri/src/infrastructure/pdf/font/parse.rs`：
   - `parse_font_from_dict` 构造 `FontHints` 时补齐 `flags`、`weight` 与 `is_symbolic: (flags & 4) != 0`；
   - `ParsedFont` 新增 `is_symbolic_font(&self) -> bool`（检查 `hints.is_symbolic` / `flags & 4` 及 `Symbol` / `ZapfDingbats` 名称）；
   - `ParsedFont::can_encode` 当 `self.cmap` 为 `None` 且 `(self.is_multibyte() || self.is_symbolic_font())` 时返回 `false`，强制 `resolve_text_write_font` 走系统字体子集嵌入回退；仅保留标准单字节字体（如 `Helvetica` / `Times-Roman`）的 ASCII 直通。

## 红灯契约（修复前全红 → 修复后全绿）

1. `parse.rs`：`type0_without_cmap_cannot_encode_ascii` / `symbolic_font_without_cmap_cannot_encode_ascii` / `standard_type1_without_cmap_still_encodes_ascii`
2. `integration_tests.rs`：`type0_without_tounicode_falls_back_to_system_font_instead_of_corrupting_ascii`

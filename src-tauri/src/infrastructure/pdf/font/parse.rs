use lopdf::Document;
use std::collections::HashMap;
use std::sync::Arc;

use super::FontHints;

#[derive(Debug, Clone, Default)]
pub struct CMap {
    pub mappings: HashMap<u32, String>,
    pub rev_mappings: HashMap<String, u32>,
}

impl CMap {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn from_codepoint_pairs(pairs: Vec<(u32, String)>) -> Self {
        let mut mappings = HashMap::new();
        let mut rev_mappings = HashMap::new();
        for (code, s) in pairs {
            mappings.insert(code, s.clone());
            rev_mappings.insert(s, code);
        }
        Self {
            mappings,
            rev_mappings,
        }
    }
}

#[derive(Debug, Clone)]
pub struct ParsedFont {
    pub name: String,
    pub base_font: String,
    pub font_subtype: Option<String>,
    pub cmap: Option<CMap>,
    pub widths: HashMap<u32, f32>,
    pub default_width: f32,
    pub hints: Option<FontHints>,
    pub post_script_name: Option<String>,
    pub family_hint: Option<String>,
    pub embedded_font_key: Option<String>,
    pub has_embedded_font_file: bool,
    pub has_to_unicode_cmap: bool,
}

impl ParsedFont {
    pub fn is_multibyte(&self) -> bool {
        self.font_subtype.as_deref() == Some("Type0")
    }

    pub fn is_symbolic_font(&self) -> bool {
        if self
            .hints
            .as_ref()
            .is_some_and(|h| h.is_symbolic || (h.flags & 4) != 0)
        {
            return true;
        }
        let clean = self
            .base_font
            .split_once('+')
            .map(|(_, rest)| rest)
            .unwrap_or(&self.base_font)
            .to_ascii_lowercase();
        matches!(clean.as_str(), "symbol" | "zapfdingbats")
    }

    pub fn can_encode(&self, ch: char) -> bool {
        if let Some(ref cmap) = self.cmap {
            cmap.rev_mappings.contains_key(&ch.to_string())
        } else if self.is_multibyte() || self.is_symbolic_font() {
            false
        } else {
            ch.is_ascii()
        }
    }

    pub fn encode_text(&self, text: &str) -> Vec<u8> {
        let is_multi = self.is_multibyte();
        if let Some(ref cmap) = self.cmap {
            let mut result = Vec::new();
            for c in text.chars() {
                let char_str = c.to_string();
                if let Some(&code) = cmap.rev_mappings.get(&char_str) {
                    if is_multi {
                        result.push((code >> 8) as u8);
                        result.push((code & 0xFF) as u8);
                    } else {
                        result.push((code & 0xFF) as u8);
                    }
                } else if char_str.is_ascii() {
                    let b = char_str.as_bytes()[0];
                    if is_multi {
                        result.push(0x00);
                        result.push(b);
                    } else {
                        result.push(b);
                    }
                } else {
                    if is_multi {
                        result.push(0x00);
                        result.push(0x00);
                    } else {
                        result.push(b'?');
                    }
                }
            }
            result
        } else {
            text.as_bytes().to_vec()
        }
    }

    pub fn resolve_text_width(
        &self,
        text: &str,
        font_size: f32,
        char_spacing: f32,
        horizontal_scaling: f32,
    ) -> f32 {
        let mut total_width = 0.0;
        let h_scale = horizontal_scaling / 100.0;
        for c in text.chars() {
            let code = if let Some(ref cmap) = self.cmap {
                cmap.rev_mappings
                    .get(&c.to_string())
                    .copied()
                    .unwrap_or(c as u32)
            } else {
                c as u32
            };

            let width = self
                .widths
                .get(&code)
                .copied()
                .unwrap_or(self.default_width);
            total_width += ((width / 1000.0) * font_size + char_spacing) * h_scale;
        }
        total_width
    }
}

/// [Precise & Simple] Resolve glyph geometry from raw PDF bytes
pub fn resolve_glyph_geom(
    data: &[u8],
    font: &ParsedFont,
    font_size: f32,
    h_scale: f32,
    char_spacing: f32,
    word_spacing: f32,
) -> (String, Vec<f32>, Vec<f32>, Vec<u32>, f32) {
    let mut combined_text = String::new();
    let mut origins = Vec::new();
    let mut widths = Vec::new();
    let mut pdf_char_codes = Vec::new();
    let mut current_offset = 0.0;

    let mut i = 0;
    let is_symbol = {
        let lower = font.name.to_lowercase();
        lower.contains("symbol") || lower.contains("wingdings") || lower.contains("dingbats")
    };
    let multibyte = font.is_multibyte();
    let has_cmap = font.cmap.is_some();
    crate::pdf_log!(
        2,
        "[GLYPH-DECODE] font='{}' subtype={:?} multibyte={} has_cmap={} is_symbol={} data_len={}",
        font.name,
        font.font_subtype,
        multibyte,
        has_cmap,
        is_symbol,
        data.len()
    );

    while i < data.len() {
        let code: u32;
        let mut unicode: String;

        if font.is_multibyte() {
            let hi = *data.get(i).unwrap_or(&0) as u32;
            let lo = *data.get(i + 1).unwrap_or(&0) as u32;
            code = (hi << 8) | lo;
            let cmap_hit = font
                .cmap
                .as_ref()
                .and_then(|m| m.mappings.get(&code))
                .cloned();
            let had_hit = cmap_hit.is_some();
            // Unmapped CIDs contribute geometry (width/origin) but no text:
            // fabricating "[0x....]" noise corrupts the extracted string.
            unicode = cmap_hit.unwrap_or_else(|| "".to_string());
            crate::pdf_log!(
                2,
                "[GLYPH-DECODE] 2byte code=0x{:04X} cmap_hit={} unicode={:?} (U+{:04X})",
                code,
                had_hit,
                unicode,
                unicode.chars().next().map(|c| c as u32).unwrap_or(0)
            );
            i += 2;
        } else {
            code = data[i] as u32;
            let cmap_hit = font
                .cmap
                .as_ref()
                .and_then(|m| m.mappings.get(&code))
                .cloned();
            let had_hit = cmap_hit.is_some();
            unicode = cmap_hit.unwrap_or_else(|| {
                char::from_u32(code)
                    .map(|c| c.to_string())
                    .unwrap_or_default()
            });

            // Symbol Patching: patch when no CMap, CMap result is ASCII, or CMap result is PUA (U+E000-U+F8FF)
            let cp = unicode.chars().next().map(|c| c as u32).unwrap_or(0);
            if is_symbol && (unicode.is_empty() || cp <= 127 || (0xE000..=0xF8FF).contains(&cp)) {
                let patched = match code {
                    0x7A | 0x6C | 0x6A | 0x6B | 0xB7 => "●",
                    0xA7 => "●",
                    0x6E | 0x73 => "■",
                    0x75 => "◆",
                    0xFC | 0xFE => "✔",
                    _ => "",
                };
                if !patched.is_empty() {
                    unicode = patched.to_string();
                }
            }
            crate::pdf_log!(2, "[GLYPH-DECODE] 1byte code=0x{:02X} cmap_hit={} symbol_patched={} unicode={:?} (U+{:04X})",
                code, had_hit, is_symbol, unicode, unicode.chars().next().map(|c| c as u32).unwrap_or(0));
            i += 1;
        }

        // Secondary Patching for CID-mapped symbols (0xF000/0xE000 range)
        if unicode.chars().count() == 1 {
            let cp = unicode.chars().next().unwrap() as u32;
            if (0xF000..=0xF0FF).contains(&cp) || (0xE000..=0xE0FF).contains(&cp) {
                let patched = match cp & 0xFF {
                    0x6A | 0x6B | 0x6C | 0xB7 => Some("●"),
                    0x6E => Some("■"),
                    0xFC => Some("✓"),
                    _ => None,
                };
                if let Some(p) = patched {
                    unicode = p.to_string();
                }
            }
        }

        let w0 = font
            .widths
            .get(&code)
            .cloned()
            .unwrap_or(font.default_width);
        let spacing = if unicode == " " { word_spacing } else { 0.0 };
        let advance = ((w0 / 1000.0) * font_size + char_spacing + spacing) * h_scale;

        origins.push(current_offset);
        widths.push(advance);
        pdf_char_codes.push(code);
        current_offset += advance;
        combined_text.push_str(&unicode);
    }

    // Always-on diagnostic: log any suspicious decoding results
    let has_empty_or_nonbmp = combined_text.is_empty()
        || combined_text.contains('\u{FFFD}')
        || combined_text.chars().any(|c| {
            let cp = c as u32;
            cp > 0xFFFF || (cp < 0x20 && cp != 0x0A && cp != 0x0D)
        });
    if has_empty_or_nonbmp || (!multibyte && data.len() <= 4) || is_symbol {
        let decoded_codes: Vec<String> = (0..data.len().min(32))
            .map(|idx| format!("0x{:02X}", data[idx]))
            .collect();
        let result_codes: Vec<String> = combined_text
            .chars()
            .take(32)
            .map(|c| format!("U+{:04X}({})", c as u32, c))
            .collect();
        crate::pdf_log!(
            3,
            "[GLYPH-DECODE-RESULT] font='{}' subtype={:?} multibyte={} is_symbol={} data=[{}] => text={:?} chars=[{}]",
            font.name, font.font_subtype, multibyte, is_symbol,
            decoded_codes.join(","),
            combined_text,
            result_codes.join(",")
        );
    }

    (
        combined_text,
        origins,
        widths,
        pdf_char_codes,
        current_offset,
    )
}

/// [Precise & Simple] Read CMap from raw PDF bytes
pub fn read_cmap(data: &[u8]) -> CMap {
    let mut cmap = CMap::default();
    let content = String::from_utf8_lossy(data);
    let mut lines = content.lines();

    while let Some(line) = lines.next() {
        let line = line.trim();
        if line.contains("beginbfchar") {
            for mapping_line in lines.by_ref() {
                let mapping_line = mapping_line.trim();
                if mapping_line.contains("endbfchar") {
                    break;
                }
                let parts: Vec<&str> = mapping_line.split_whitespace().collect();
                if parts.len() >= 2 {
                    let code =
                        u32::from_str_radix(parts[0].trim_matches(|c| c == '<' || c == '>'), 16)
                            .unwrap_or(0);
                    let val = hex_to_string(parts[1].trim_matches(|c| c == '<' || c == '>'));
                    cmap.rev_mappings.insert(val.clone(), code);
                    cmap.mappings.insert(code, val);
                }
            }
        } else if line.contains("beginbfrange") {
            for mapping_line in lines.by_ref() {
                let mapping_line = mapping_line.trim();
                if mapping_line.contains("endbfrange") {
                    break;
                }
                let parts: Vec<&str> = mapping_line.split_whitespace().collect();
                if parts.len() >= 3 {
                    let start =
                        u32::from_str_radix(parts[0].trim_matches(|c| c == '<' || c == '>'), 16)
                            .unwrap_or(0);
                    let end =
                        u32::from_str_radix(parts[1].trim_matches(|c| c == '<' || c == '>'), 16)
                            .unwrap_or(0);
                    if parts[2].starts_with('[') {
                        let array_content = parts[2..].join(" ");
                        let items: Vec<&str> = array_content
                            .trim_matches(|c| c == '[' || c == ']')
                            .split_whitespace()
                            .collect();
                        for (idx, v_hex) in items.iter().enumerate() {
                            let code = start + idx as u32;
                            if code <= end {
                                let val =
                                    hex_to_string(v_hex.trim_matches(|c| c == '<' || c == '>'));
                                cmap.rev_mappings.insert(val.clone(), code);
                                cmap.mappings.insert(code, val);
                            }
                        }
                    } else {
                        let hex_str = parts[2].trim_matches(|c| c == '<' || c == '>');
                        if let Ok(base_val) = u32::from_str_radix(hex_str, 16) {
                            for code in start..=end {
                                let mapped_val = base_val + (code - start);
                                let val = char::from_u32(mapped_val)
                                    .map(|c| c.to_string())
                                    .unwrap_or_else(|| {
                                        hex_to_string(&format!("{:04X}", mapped_val))
                                    });
                                cmap.rev_mappings.insert(val.clone(), code);
                                cmap.mappings.insert(code, val);
                            }
                        } else {
                            let val = hex_to_string(hex_str);
                            for code in start..=end {
                                cmap.rev_mappings.insert(val.clone(), code);
                                cmap.mappings.insert(code, val.clone());
                            }
                        }
                    }
                }
            }
        }
    }
    cmap
}

fn hex_to_string(hex: &str) -> String {
    let mut res = String::new();
    let mut u16_units = Vec::new();
    for i in (0..hex.len()).step_by(4) {
        if i + 4 <= hex.len() {
            if let Ok(u) = u16::from_str_radix(&hex[i..i + 4], 16) {
                u16_units.push(u);
            }
        }
    }
    if !u16_units.is_empty() {
        // ToUnicode targets are UTF-16BE: decode surrogate pairs instead of
        // mapping each unit independently (which yields lone-surrogate garbage
        // for chars outside the BMP).
        for ch in std::char::decode_utf16(u16_units.iter().copied()).flatten() {
            res.push(ch);
        }
    }
    if res.is_empty() && !hex.is_empty() {
        for i in (0..hex.len()).step_by(2) {
            if i + 2 <= hex.len() {
                if let Ok(u) = u8::from_str_radix(&hex[i..i + 2], 16) {
                    res.push(u as char);
                }
            }
        }
    }
    res
}

#[derive(Debug, Clone)]
pub struct ParsedImage {
    pub data_url: String,
    pub mime: String,
    pub extraction_method: String,
}

pub struct ResourceCache {
    pub fonts: HashMap<lopdf::ObjectId, Arc<ParsedFont>>,
    pub images: HashMap<lopdf::ObjectId, Arc<ParsedImage>>,
}

impl Default for ResourceCache {
    fn default() -> Self {
        Self::new()
    }
}

impl ResourceCache {
    pub fn new() -> Self {
        Self {
            fonts: HashMap::new(),
            images: HashMap::new(),
        }
    }
}

pub fn parse_font_from_dict(
    doc: &Document,
    font_id: lopdf::ObjectId,
    name_bytes: &[u8],
) -> Result<ParsedFont, String> {
    let fd = doc.get_dictionary(font_id).map_err(|e| e.to_string())?;
    let mut real_name = String::from_utf8_lossy(name_bytes).into_owned();
    let mut post_script_name = None;
    let font_subtype = fd
        .get(b"Subtype")
        .ok()
        .and_then(|value| value.as_name().ok())
        .map(|value| {
            String::from_utf8_lossy(value)
                .trim_start_matches('/')
                .to_string()
        });

    if let Ok(base_font) = fd.get(b"BaseFont").and_then(|n| n.as_name()) {
        real_name = String::from_utf8_lossy(base_font)
            .trim_start_matches('/')
            .to_string();
        post_script_name = Some(real_name.clone());
        if let Some(plus_pos) = real_name.find('+') {
            if plus_pos == 6 {
                real_name = real_name[(plus_pos + 1)..].to_string();
            }
        }
    }

    let descendant_dict = fd
        .get(b"DescendantFonts")
        .ok()
        .and_then(|o| o.as_array().ok())
        .and_then(|descendants| descendants.first())
        .and_then(|o| {
            o.as_dict().ok().cloned().or_else(|| {
                o.as_reference()
                    .ok()
                    .and_then(|r| doc.get_dictionary(r).ok())
                    .cloned()
            })
        });

    let mut widths = HashMap::new();
    let mut default_width = 1000.0;

    if let Some(desc_dict) = descendant_dict.as_ref() {
        default_width = desc_dict
            .get(b"DW")
            .ok()
            .and_then(|o| {
                o.as_float()
                    .ok()
                    .or_else(|| o.as_i64().ok().map(|i| i as f32))
            })
            .unwrap_or(1000.0);
        if let Some(w_array) = desc_dict.get(b"W").ok().and_then(|o| o.as_array().ok()) {
            let mut i = 0;
            while i < w_array.len() {
                if let (Some(first), Some(next)) = (w_array.get(i), w_array.get(i + 1)) {
                    let c_first = first.as_i64().unwrap_or(0) as u32;
                    if let Ok(ws) = next.as_array() {
                        for (idx, w_obj) in ws.iter().enumerate() {
                            let w = w_obj
                                .as_float()
                                .ok()
                                .or_else(|| w_obj.as_i64().map(|i| i as f32).ok())
                                .unwrap_or(0.0);
                            widths.insert(c_first + idx as u32, w);
                        }
                        i += 2;
                    } else if let Some(last_obj) = w_array.get(i + 1) {
                        if let Some(w_obj) = w_array.get(i + 2) {
                            let c_last = last_obj.as_i64().unwrap_or(0) as u32;
                            let w = w_obj
                                .as_float()
                                .ok()
                                .or_else(|| w_obj.as_i64().map(|i| i as f32).ok())
                                .unwrap_or(0.0);
                            for c in c_first..=c_last {
                                widths.insert(c, w);
                            }
                            i += 3;
                        } else {
                            i += 2;
                        }
                    } else {
                        i += 2;
                    }
                } else {
                    break;
                }
            }
        }
    }

    let mut hints = None;
    let mut family_hint = None;
    let font_desc_dict = fd
        .get(b"FontDescriptor")
        .ok()
        .and_then(|o| {
            o.as_dict().ok().cloned().or_else(|| {
                o.as_reference()
                    .ok()
                    .and_then(|r| doc.get_dictionary(r).ok())
                    .cloned()
            })
        })
        .or_else(|| {
            descendant_dict.clone().and_then(|d| {
                d.get(b"FontDescriptor").ok().and_then(|o| {
                    o.as_dict().ok().cloned().or_else(|| {
                        o.as_reference()
                            .ok()
                            .and_then(|r| doc.get_dictionary(r).ok())
                            .cloned()
                    })
                })
            })
        });

    if let Some(font_desc) = font_desc_dict {
        family_hint = font_desc
            .get(b"FontFamily")
            .ok()
            .and_then(|o| o.as_str().ok())
            .map(|v| String::from_utf8_lossy(v).to_string());
        let flags = font_desc
            .get(b"Flags")
            .and_then(|o| o.as_i64())
            .unwrap_or(0) as i32;
        let weight = font_desc
            .get(b"FontWeight")
            .and_then(|o| o.as_i64())
            .unwrap_or(400) as i32;
        hints = Some(FontHints {
            flags,
            weight,
            is_bold: (flags & 262144) != 0 || weight >= 700,
            is_italic: (flags & 64) != 0,
            is_fixed_pitch: (flags & 1) != 0,
            is_serif: (flags & 2) != 0,
            is_symbolic: (flags & 4) != 0,
            ..Default::default()
        });
    }

    let mut cmap = None;
    if let Ok(to_unicode) = fd.get(b"ToUnicode") {
        if let Some(stream) = to_unicode
            .as_reference()
            .ok()
            .and_then(|r| doc.get_object(r).ok())
            .and_then(|o| o.as_stream().ok())
        {
            if let Ok(data) = stream.decompressed_content() {
                cmap = Some(read_cmap(&data));
            }
        }
    }
    let has_to_unicode_cmap = cmap.is_some();

    Ok(ParsedFont {
        name: real_name,
        base_font: post_script_name.clone().unwrap_or_default(),
        font_subtype,
        cmap,
        widths,
        default_width,
        hints,
        post_script_name,
        family_hint,
        embedded_font_key: None,
        has_embedded_font_file: false,
        has_to_unicode_cmap,
    })
}

#[cfg(test)]
mod cmap_tests {
    use super::*;

    #[test]
    fn hex_to_string_decodes_utf16_surrogate_pairs() {
        // U+20BB7 (CJK ext B) as UTF-16BE: high D842 + low DFB7.
        assert_eq!(hex_to_string("D842DFB7"), "\u{20BB7}".to_string());
        // BMP char passes through unchanged.
        assert_eq!(hex_to_string("4E2D"), "中".to_string());
    }

    #[test]
    fn hex_to_string_keeps_short_hex_fallback() {
        assert_eq!(hex_to_string("41"), "A".to_string());
    }

    #[test]
    fn read_cmap_bfchar_maps_both_directions() {
        let cmap = read_cmap(
            b"begincmap\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n\
              1 beginbfchar\n<0003> <4E2D>\nendbfchar\nendcmap",
        );
        assert_eq!(cmap.mappings.get(&0x0003).map(String::as_str), Some("中"));
        assert_eq!(cmap.rev_mappings.get("中"), Some(&0x0003u32));
    }

    #[test]
    fn read_cmap_bfrange_array_populates_both_directions() {
        let cmap = read_cmap(
            b"begincmap\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n\
              1 beginbfrange\n<0010> <0012> [<4E00> <4E8C> <4E09>]\nendbfrange\nendcmap",
        );
        assert_eq!(cmap.mappings.get(&0x0011).map(String::as_str), Some("二"));
        assert_eq!(cmap.rev_mappings.get("三"), Some(&0x0012u32));
    }

    #[test]
    fn read_cmap_bfrange_scalar_maps_contiguous_codes() {
        let cmap = read_cmap(
            b"begincmap\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n\
              1 beginbfrange\n<0020> <0022> <0041>\nendbfrange\nendcmap",
        );
        assert_eq!(cmap.mappings.get(&0x0020).map(String::as_str), Some("A"));
        assert_eq!(cmap.mappings.get(&0x0022).map(String::as_str), Some("C"));
        assert_eq!(cmap.rev_mappings.get("B"), Some(&0x0021u32));
    }

    #[test]
    fn resolve_glyph_geom_drops_unmapped_cid_text_but_keeps_geometry() {
        let font = ParsedFont {
            name: "Test".to_string(),
            base_font: "Test".to_string(),
            font_subtype: Some("Type0".to_string()),
            cmap: None,
            widths: HashMap::from([(0x4E2Du32, 1000.0)]),
            default_width: 500.0,
            hints: None,
            post_script_name: None,
            family_hint: None,
            embedded_font_key: None,
            has_embedded_font_file: false,
            has_to_unicode_cmap: false,
        };
        let (text, origins, widths, codes, advance) =
            resolve_glyph_geom(&[0x4E, 0x2D], &font, 10.0, 1.0, 0.0, 0.0);
        // No CMap hit: the CID contributes no text ...
        assert_eq!(text, "");
        // ... but its width/origin/code geometry survives for layout.
        assert_eq!(origins.len(), 1);
        assert_eq!(widths.len(), 1);
        assert_eq!(codes, vec![0x4E2Du32]);
        assert!((advance - 10.0).abs() < 0.001);
    }

    #[test]
    fn type0_without_cmap_cannot_encode_ascii() {
        let font = ParsedFont {
            name: "CIDFont+F1".to_string(),
            base_font: "CIDFont+F1".to_string(),
            font_subtype: Some("Type0".to_string()),
            cmap: None,
            widths: HashMap::new(),
            default_width: 1000.0,
            hints: None,
            post_script_name: None,
            family_hint: None,
            embedded_font_key: None,
            has_embedded_font_file: false,
            has_to_unicode_cmap: false,
        };
        assert!(!font.can_encode('A'));
        assert!(!font.can_encode('1'));
    }

    #[test]
    fn symbolic_font_without_cmap_cannot_encode_ascii() {
        let font = ParsedFont {
            name: "Symbol".to_string(),
            base_font: "Symbol".to_string(),
            font_subtype: Some("Type1".to_string()),
            cmap: None,
            widths: HashMap::new(),
            default_width: 500.0,
            hints: Some(FontHints {
                flags: 4,
                is_symbolic: true,
                ..Default::default()
            }),
            post_script_name: None,
            family_hint: None,
            embedded_font_key: None,
            has_embedded_font_file: false,
            has_to_unicode_cmap: false,
        };
        assert!(!font.can_encode('A'));
    }

    #[test]
    fn standard_type1_without_cmap_still_encodes_ascii() {
        let font = ParsedFont {
            name: "Helvetica".to_string(),
            base_font: "Helvetica".to_string(),
            font_subtype: Some("Type1".to_string()),
            cmap: None,
            widths: HashMap::new(),
            default_width: 500.0,
            hints: None,
            post_script_name: None,
            family_hint: None,
            embedded_font_key: None,
            has_embedded_font_file: false,
            has_to_unicode_cmap: false,
        };
        assert!(font.can_encode('A'));
        assert!(!font.can_encode('中'));
    }
}

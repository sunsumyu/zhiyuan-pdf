pub mod catalog;
pub mod embed;
pub mod face;
pub mod layout;
pub mod match_mod;
pub mod metrics;
pub mod parse;
pub mod path;
pub mod subset;
pub mod ttc;

// Re-export key types for backward compatibility
pub use layout::break_text_into_lines;
pub(crate) use layout::resolve_run_font_size;
pub use parse::{
    parse_font_from_dict, read_cmap, resolve_glyph_geom, CMap, ParsedFont, ParsedImage,
    ResourceCache,
};
pub use path::simplify_path_segments;

pub use pdf_viewer_core::models::FontHints;

use fontdb::Weight;
use lopdf::Document;
use std::sync::Arc;

// ── PdfTextWriteFont (from pdf_write_font/mod.rs) ──

#[derive(Clone)]
pub struct PdfTextWriteFont {
    pub font_alias: Vec<u8>,
    pub parsed_font: ParsedFont,
    encoding: PdfTextWriteEncoding,
    source_label: String,
}

#[derive(Clone)]
enum PdfTextWriteEncoding {
    OriginalPdfFont,
    TrueTypeGlyphIds {
        font_bytes: Arc<Vec<u8>>,
        face_index: u32,
    },
}

impl PdfTextWriteFont {
    pub fn encode_text(&self, text: &str) -> Result<Vec<u8>, String> {
        match &self.encoding {
            PdfTextWriteEncoding::OriginalPdfFont => Ok(self.parsed_font.encode_text(text)),
            PdfTextWriteEncoding::TrueTypeGlyphIds {
                font_bytes,
                face_index,
            } => face::encode_text_as_glyph_ids(font_bytes, *face_index, text),
        }
    }
    pub fn source_label(&self) -> &str {
        &self.source_label
    }
}

/// A font found in the system (or a known font file), selected for embedding
/// when the PDF's own font cannot encode the text. Carries the full font
/// binary plus the metrics and glyph subset derived from it for embedding.
pub(crate) struct SystemFont {
    pub(crate) family_name: String,
    pub(crate) post_script_name: String,
    pub(crate) source_label: String,
    pub(crate) font_bytes: Arc<Vec<u8>>,
    pub(crate) face_index: u32,
    pub(crate) glyphs: Vec<(char, u16, f32)>,
    pub(crate) bbox: [f32; 4],
    pub(crate) ascent: f32,
    pub(crate) descent: f32,
    pub(crate) cap_height: f32,
    pub(crate) italic_angle: f32,
    pub(crate) weight: i32,
}

pub fn resolve_text_write_font(
    doc: &mut Document,
    page_id: lopdf::ObjectId,
    current_font_alias: &[u8],
    current_font: Option<&ParsedFont>,
    text: &str,
) -> Result<PdfTextWriteFont, String> {
    if let Some(font) = current_font {
        if can_pdf_font_encode_text(font, text) {
            crate::pdf_log!(
                2,
                "[PDF-WRITE-FONT][reuse-original] font='{}' alias={} text='{}'",
                font.name,
                String::from_utf8_lossy(current_font_alias),
                embed::truncate_log(text, 80)
            );
            return Ok(PdfTextWriteFont {
                font_alias: current_font_alias.to_vec(),
                parsed_font: font.clone(),
                encoding: PdfTextWriteEncoding::OriginalPdfFont,
                source_label: format!("original-pdf-font:{}", font.name),
            });
        }
    }

    let candidate_names = match_mod::candidate_font_names(current_font);
    let target_weight = target_weight_for(current_font);
    let system_font = match_mod::find_system_font(&candidate_names, text, target_weight)?;
    let alias = embed::ensure_font_in_page(doc, page_id, &system_font, text)?;
    let parsed_font = face::parsed_font_from_system_font(&system_font);

    // The original font could not encode the text (that's why we're here);
    // when the substitute is a different family entirely, say so loudly.
    let is_exact_match = if let Some(font) = current_font {
        let clean_orig = match_mod::strip_subset_prefix(&font.name).to_lowercase();
        let clean_resolved = system_font.family_name.to_lowercase();
        clean_resolved.contains(&clean_orig) || clean_orig.contains(&clean_resolved)
    } else {
        true
    };
    if !is_exact_match {
        let orig_name = current_font.map(|f| f.name.as_str()).unwrap_or("unknown");
        crate::pdf_log!(
            2,
            "[PDF-WRITE-FONT][fallback-warning] original font '{}' missing glyphs for text '{}'; system fallback '{}' ({}) weight={}",
            orig_name,
            embed::truncate_log(text, 50),
            system_font.family_name,
            system_font.source_label,
            target_weight.0
        );
    }

    crate::pdf_log!(
        2,
        "[PDF-WRITE-FONT][resolved] alias={} source={} family='{}' ps='{}' text='{}'",
        String::from_utf8_lossy(&alias),
        system_font.source_label,
        system_font.family_name,
        system_font.post_script_name,
        embed::truncate_log(text, 80)
    );

    Ok(PdfTextWriteFont {
        font_alias: alias,
        parsed_font,
        encoding: PdfTextWriteEncoding::TrueTypeGlyphIds {
            font_bytes: system_font.font_bytes,
            face_index: system_font.face_index,
        },
        source_label: system_font.source_label,
    })
}

fn can_pdf_font_encode_text(font: &ParsedFont, text: &str) -> bool {
    let mut has_visible = false;
    for ch in text.chars() {
        if ch == '\n' || ch == '\r' || ch == '\t' {
            continue;
        }
        has_visible = true;
        if !font.can_encode(ch) {
            return false;
        }
    }
    has_visible
}

/// Weight class to prefer when substituting a system font: bold originals
/// (bold-named or FontWeight >= 600) must resolve to bold faces, otherwise
/// bold text silently renders regular after an edit.
fn target_weight_for(current_font: Option<&ParsedFont>) -> Weight {
    if let Some(font) = current_font {
        if font.name.to_lowercase().contains("bold")
            || font.hints.as_ref().is_some_and(|h| h.weight >= 600)
        {
            Weight::BOLD
        } else {
            Weight::NORMAL
        }
    } else {
        Weight::NORMAL
    }
}

#[cfg(test)]
mod util_tests {
    use super::*;

    #[test]
    fn sanitize_pdf_name_filters_invalid_chars() {
        assert_eq!(embed::sanitize_pdf_name("ABC 123!@#"), "ABC123");
        assert_eq!(embed::sanitize_pdf_name("Font-Name_2"), "Font-Name_2");
    }

    #[test]
    fn sanitize_pdf_name_falls_back_when_empty() {
        assert_eq!(embed::sanitize_pdf_name("!!!"), "HsaWriteFont");
    }

    #[test]
    fn sanitize_pdf_name_truncates_to_48() {
        assert_eq!(embed::sanitize_pdf_name(&"A".repeat(60)).len(), 48);
    }

    #[test]
    fn truncate_log_cuts_and_marks_long_values() {
        assert_eq!(embed::truncate_log("short", 80), "short");
        assert_eq!(embed::truncate_log("abcdef", 3), "abc...");
    }

    #[test]
    fn target_weight_detects_bold_font_names() {
        let mut font = ParsedFont {
            name: "SimHei-Bold".to_string(),
            ..test_parsed_font()
        };
        assert_eq!(target_weight_for(Some(&font)), Weight::BOLD);
        font.name = "SimSun".to_string();
        assert_eq!(target_weight_for(Some(&font)), Weight::NORMAL);
    }

    #[test]
    fn target_weight_detects_bold_font_hints() {
        let mut font = test_parsed_font();
        font.hints = Some(FontHints {
            weight: 700,
            ..Default::default()
        });
        assert_eq!(target_weight_for(Some(&font)), Weight::BOLD);
        font.hints = Some(FontHints {
            weight: 400,
            ..Default::default()
        });
        assert_eq!(target_weight_for(Some(&font)), Weight::NORMAL);
    }

    #[test]
    fn target_weight_defaults_to_normal_without_font() {
        assert_eq!(target_weight_for(None), Weight::NORMAL);
    }

    fn test_parsed_font() -> ParsedFont {
        ParsedFont {
            name: "SimSun".to_string(),
            base_font: "SimSun".to_string(),
            font_subtype: None,
            cmap: None,
            widths: Default::default(),
            default_width: 1000.0,
            hints: None,
            post_script_name: None,
            family_hint: None,
            embedded_font_key: None,
            has_embedded_font_file: false,
            has_to_unicode_cmap: false,
        }
    }
}

//! PDF text extraction into the core's page-region model.
//!
//! We deliberately reuse `lopdf` (the same parser the desktop app loads with)
//! so behaviour matches the viewer. Extraction here is line/paragraph level and
//! does **not** recover font metrics — regions are emitted with a neutral font
//! size, so heading detection is effectively disabled for this baseline. The
//! richer, style-aware path is to feed `pdf-viewer-core`'s
//! `build_page_region_context` output instead; this module is the portable
//! fallback for a standalone CLI.

use anyhow::{Context, Result};
use lopdf::Document;

use pdf_viewer_core::document::page_region_models::{
    PageRegionContextOutput, ParagraphLineOutput, ParagraphRegionOutput,
};
use pdf_viewer_core::models::NativeTextModel;

/// Neutral font size for extracted paragraphs (no metrics available here).
const NEUTRAL_FONT_SIZE: f32 = 10.0;

/// Extract every page, in page order, as a [`PageRegionContextOutput`].
pub fn extract_pages(path: &str) -> Result<Vec<PageRegionContextOutput>> {
    let doc = Document::load(path).with_context(|| format!("failed to load PDF: {path}"))?;

    // `get_pages()` is keyed by 1-based page number; sort for stable order.
    let mut page_numbers: Vec<u32> = doc.get_pages().keys().copied().collect();
    page_numbers.sort_unstable();

    let mut pages = Vec::with_capacity(page_numbers.len());
    for (page_index, page_number) in page_numbers.iter().enumerate() {
        let raw = doc
            .extract_text(&[*page_number])
            .with_context(|| format!("failed to extract text from page {page_number}"))?;
        pages.push(build_page(page_index as u16, &raw));
    }
    Ok(pages)
}

/// Turn one page's raw text into paragraph regions.
fn build_page(page_index: u16, raw: &str) -> PageRegionContextOutput {
    let mut regions = Vec::new();
    let mut objects = Vec::new();

    for (region_index, block) in split_paragraphs(raw).into_iter().enumerate() {
        let text = block.join("\n");
        if text.trim().is_empty() {
            continue;
        }
        let id = format!("p{page_index}-r{region_index}");
        let line = ParagraphLineOutput {
            line_index: 0,
            text: text.clone(),
            font_size: NEUTRAL_FONT_SIZE,
            ..Default::default()
        };
        regions.push(ParagraphRegionOutput {
            kind: "paragraph".to_string(),
            id,
            page_index,
            text,
            lines: vec![line],
            ..Default::default()
        });
        objects.push(NativeTextModel {
            r#type: "text".to_string(),
            font_size: NEUTRAL_FONT_SIZE,
            ..Default::default()
        });
    }

    PageRegionContextOutput {
        text_objects: objects,
        paragraph_regions: regions,
        ..Default::default()
    }
}

/// Group non-empty lines into paragraphs, breaking on blank lines.
fn split_paragraphs(raw: &str) -> Vec<Vec<String>> {
    let mut paragraphs = Vec::new();
    let mut current: Vec<String> = Vec::new();
    for line in raw.lines() {
        if line.trim().is_empty() {
            if !current.is_empty() {
                paragraphs.push(std::mem::take(&mut current));
            }
        } else {
            current.push(line.trim_end().to_string());
        }
    }
    if !current.is_empty() {
        paragraphs.push(current);
    }
    paragraphs
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blank_lines_separate_paragraphs() {
        let raw = "line one\nline two\n\nline three\n\n\nline four";
        let paras = split_paragraphs(raw);
        assert_eq!(paras.len(), 3);
        assert_eq!(paras[0], vec!["line one", "line two"]);
        assert_eq!(paras[1], vec!["line three"]);
        assert_eq!(paras[2], vec!["line four"]);
    }

    #[test]
    fn build_page_joins_lines_with_newlines() {
        let page = build_page(0, "a\nb\n\nc");
        assert_eq!(page.paragraph_regions.len(), 2);
        assert_eq!(page.paragraph_regions[0].text, "a\nb");
        assert_eq!(page.paragraph_regions[1].text, "c");
    }
}

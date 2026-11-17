//! Paragraph-aware chunker: `PageRegionContextOutput` → retrieval-ready chunks.
//!
//! Contract (AGENTS.md §〇.3): this module is pure computation. Given the
//! structured page model produced by [`build_page_region_context`], it emits
//! [`Chunk`]s that carry source metadata (page index, bbox, font size) so the
//! native shell can embed and store them without re-parsing the PDF.

use crate::document::page_region_models::PageRegionContextOutput;
use serde::{Deserialize, Serialize};

/// One retrieval unit derived from a paragraph region.
///
/// Coordinates use the same PDF-space convention as [`ParagraphRegionOutput`]
/// (`left`/`right`/`top`/`bottom`), so a hit can be mapped back to a screen box.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Chunk {
    pub page_index: u16,
    /// Zero-based index of this chunk within its page.
    pub chunk_index: usize,
    /// The paragraph region this chunk came from (`ParagraphRegionOutput.id`).
    pub region_id: String,
    pub text: String,
    pub left: f32,
    pub right: f32,
    pub top: f32,
    pub bottom: f32,
    /// Representative font size of the source region (for heading heuristics).
    pub font_size: f32,
    /// True when the region's font is significantly larger than the page median.
    pub is_heading: bool,
}

/// Tuning knobs for [`chunk_page`]. `Default` mirrors the values used in tests.
#[derive(Debug, Clone, Copy)]
pub struct ChunkOptions {
    /// Hard upper bound on `Chunk::text` length, in characters.
    pub max_chars: usize,
    /// A region counts as a heading when its font size is at least this
    /// multiple of the page's median font size.
    pub heading_ratio: f32,
}

impl Default for ChunkOptions {
    fn default() -> Self {
        Self {
            max_chars: 800,
            heading_ratio: 1.3,
        }
    }
}

/// Median font size across a page's text objects (0.0 when there are none).
pub fn median_font_size(ctx: &PageRegionContextOutput) -> f32 {
    let mut sizes: Vec<f32> = ctx
        .text_objects
        .iter()
        .map(|obj| obj.font_size)
        .filter(|size| *size > 0.0)
        .collect();
    if sizes.is_empty() {
        return 0.0;
    }
    sizes.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let n = sizes.len();
    if n % 2 == 1 {
        sizes[n / 2]
    } else {
        (sizes[n / 2 - 1] + sizes[n / 2]) / 2.0
    }
}

fn is_sentence_boundary(c: char) -> bool {
    matches!(c, '。' | '！' | '？' | '.' | '!' | '?' | '\n')
}

/// Collapse whitespace so PDF line-breaks do not become embedded noise, while
/// keeping CJK runs intact.
fn normalize(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Split `text` into pieces of at most `max_chars` characters, preferring to
/// break on sentence boundaries. Never drops or duplicates a character.
fn split_by_len(text: &str, max_chars: usize) -> Vec<String> {
    if max_chars == 0 || text.chars().count() <= max_chars {
        return vec![text.to_string()];
    }
    let mut out = Vec::new();
    let mut cur = String::new();
    for sentence in text.split_inclusive(is_sentence_boundary) {
        if cur.chars().count() + sentence.chars().count() > max_chars && !cur.is_empty() {
            out.push(std::mem::take(&mut cur));
        }
        cur.push_str(sentence);
        // A single sentence can itself exceed the bound — hard-split it.
        while cur.chars().count() > max_chars {
            let head: String = cur.chars().take(max_chars).collect();
            let tail: String = cur.chars().skip(max_chars).collect();
            out.push(head);
            cur = tail;
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// Chunk a single page's paragraph regions.
pub fn chunk_page(
    page_index: u16,
    ctx: &PageRegionContextOutput,
    opts: &ChunkOptions,
) -> Vec<Chunk> {
    let median = median_font_size(ctx);
    let mut chunks = Vec::new();

    for region in &ctx.paragraph_regions {
        let text = normalize(&region.text);
        if text.is_empty() {
            continue;
        }
        let font_size = region.lines.first().map(|l| l.font_size).unwrap_or(0.0);
        let is_heading = median > 0.0 && font_size >= opts.heading_ratio * median;

        for piece in split_by_len(&text, opts.max_chars) {
            let chunk_index = chunks.len();
            chunks.push(Chunk {
                page_index,
                chunk_index,
                region_id: region.id.clone(),
                text: piece,
                left: region.left,
                right: region.right,
                top: region.top,
                bottom: region.bottom,
                font_size,
                is_heading,
            });
        }
    }

    chunks
}

/// Chunk every page of a document, preserving page order.
pub fn chunk_document(pages: &[PageRegionContextOutput], opts: &ChunkOptions) -> Vec<Chunk> {
    pages
        .iter()
        .enumerate()
        .flat_map(|(index, ctx)| chunk_page(index as u16, ctx, opts))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::page_region_models::{
        ParagraphLineOutput, ParagraphProjectionOutput, ParagraphRegionOutput,
    };
    use crate::models::NativeTextModel;

    /// Build a text object with the given font size (only the fields the
    /// chunker reads are populated).
    fn text_object(text: &str, font_size: f32) -> NativeTextModel {
        NativeTextModel {
            r#type: "text".to_string(),
            id: format!("obj-{text}"),
            text: text.to_string(),
            font_size,
            ..Default::default()
        }
    }

    /// Build a paragraph region whose lines all share `font_size`.
    fn paragraph(id: &str, text: &str, font_size: f32, top: f32) -> ParagraphRegionOutput {
        let line = ParagraphLineOutput {
            line_index: 0,
            text: text.to_string(),
            top,
            bottom: top + font_size,
            font_size,
            ..Default::default()
        };
        ParagraphRegionOutput {
            kind: "paragraph".to_string(),
            id: id.to_string(),
            page_index: 0,
            text: text.to_string(),
            left: 10.0,
            right: 110.0,
            top,
            bottom: top + font_size,
            width: 100.0,
            lines: vec![line],
            projection: ParagraphProjectionOutput::default(),
            ..Default::default()
        }
    }

    fn context(
        regions: Vec<ParagraphRegionOutput>,
        objects: Vec<NativeTextModel>,
    ) -> PageRegionContextOutput {
        PageRegionContextOutput {
            text_objects: objects,
            paragraph_regions: regions,
            ..Default::default()
        }
    }

    #[test]
    fn empty_context_yields_no_chunks() {
        let ctx = PageRegionContextOutput::default();
        assert!(chunk_page(0, &ctx, &ChunkOptions::default()).is_empty());
        assert_eq!(median_font_size(&ctx), 0.0);
    }

    #[test]
    fn one_paragraph_one_chunk_preserves_metadata() {
        let p = paragraph("p1", "Hello world", 12.0, 20.0);
        let ctx = context(vec![p], vec![text_object("Hello world", 12.0)]);

        let chunks = chunk_page(3, &ctx, &ChunkOptions::default());
        assert_eq!(chunks.len(), 1);
        let c = &chunks[0];
        assert_eq!(c.page_index, 3);
        assert_eq!(c.chunk_index, 0);
        assert_eq!(c.region_id, "p1");
        assert_eq!(c.text, "Hello world");
        assert_eq!(c.left, 10.0);
        assert_eq!(c.top, 20.0);
        assert!(!c.is_heading);
    }

    #[test]
    fn long_paragraph_splits_into_multiple_bounded_chunks() {
        // 10 sentences, each ~12 chars → 120 chars; max 50 forces a split.
        let sentence = "这是一句话。";
        let text: String = sentence.repeat(10);
        let p = paragraph("p1", &text, 12.0, 0.0);
        let ctx = context(vec![p], vec![text_object(&text, 12.0)]);

        let opts = ChunkOptions {
            max_chars: 50,
            heading_ratio: 1.3,
        };
        let chunks = chunk_page(0, &ctx, &opts);
        assert!(chunks.len() > 1, "expected a split, got {}", chunks.len());
        for (i, c) in chunks.iter().enumerate() {
            assert!(
                c.text.chars().count() <= opts.max_chars,
                "chunk {i} len {} exceeds max {}",
                c.text.chars().count(),
                opts.max_chars
            );
            assert_eq!(c.chunk_index, i);
        }
        // Splitting must not lose or duplicate characters.
        let rejoined: String = chunks.iter().map(|c| c.text.as_str()).collect();
        assert_eq!(rejoined.chars().count(), text.chars().count());
    }

    #[test]
    fn oversized_heading_is_flagged_relative_to_median() {
        let body1 = paragraph("b1", "body one", 10.0, 0.0);
        let body2 = paragraph("b2", "body two", 10.0, 20.0);
        let heading = paragraph("h1", "Big Title", 24.0, 40.0);
        let objects = vec![
            text_object("body one", 10.0),
            text_object("body two", 10.0),
            text_object("Big Title", 24.0),
        ];
        let ctx = context(vec![body1, body2, heading], objects);

        assert_eq!(median_font_size(&ctx), 10.0);
        let chunks = chunk_page(0, &ctx, &ChunkOptions::default());
        let by_id = |id: &str| chunks.iter().find(|c| c.region_id == id).unwrap();
        assert!(!by_id("b1").is_heading);
        assert!(!by_id("b2").is_heading);
        assert!(by_id("h1").is_heading);
    }

    #[test]
    fn chunk_document_preserves_page_order_and_indices() {
        let page0 = context(
            vec![paragraph("a", "page zero", 12.0, 0.0)],
            vec![text_object("page zero", 12.0)],
        );
        let page1 = context(
            vec![paragraph("b", "page one", 12.0, 0.0)],
            vec![text_object("page one", 12.0)],
        );
        let chunks = chunk_document(&[page0, page1], &ChunkOptions::default());
        assert_eq!(chunks.len(), 2);
        assert_eq!(chunks[0].page_index, 0);
        assert_eq!(chunks[1].page_index, 1);
    }
}

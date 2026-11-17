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

// ── rich path (style-aware) ─────────────────────────────────────────────
// ADR-0043 预留项落地（2026-11-18）：内容流迷你解释器产出真实字号，
// 启用 chunker 的标题启发式。近似：忽略 Tm 缩放矩阵对字号的乘积、字符
// 间距与裁剪——标题检测只需要同一文档内的相对字号。坐标维持 Default
// （与贫路径一致）：命中映射暂不依赖 rich 路径的 bbox。

/// A positioned text run recovered from the page content stream.
#[derive(Debug, Clone, PartialEq)]
pub struct TextRun {
    pub text: String,
    pub font_size: f32,
    pub x: f32,
    pub y: f32,
}

/// Interpret one page's decoded content-stream operations, tracking only the
/// text state machine (Tf sizing / Td TD Tm T* positioning / Tj TJ ' " marks).
pub fn interpret_page_ops(ops: &[lopdf::content::Operation]) -> Vec<TextRun> {
    use lopdf::Object;

    struct Line {
        text: String,
        font_size: f32,
        x: f32,
        y: f32,
    }

    let mut runs: Vec<TextRun> = Vec::new();
    let mut font_size = 0.0f32;
    let mut x = 0.0f32;
    let mut y = 0.0f32;
    let mut leading = 0.0f32;
    let mut line: Option<Line> = None;

    fn read_num(obj: &Object) -> Option<f32> {
        match obj {
            Object::Integer(i) => Some(*i as f32),
            Object::Real(r) => Some(*r),
            _ => None,
        }
    }
    fn read_string(obj: &Object) -> Option<String> {
        match obj {
            Object::String(bytes, _) => Some(String::from_utf8_lossy(bytes).into_owned()),
            Object::Array(items) => {
                let mut out = String::new();
                for item in items {
                    if let Object::String(bytes, _) = item {
                        out.push_str(&String::from_utf8_lossy(bytes));
                    }
                }
                Some(out)
            }
            _ => None,
        }
    }

    for op in ops {
        match op.operator.as_str() {
            "BT" => {
                x = 0.0;
                y = 0.0;
            }
            "Tf" => {
                if let Some(size) = op.operands.get(1).and_then(read_num) {
                    font_size = size;
                }
            }
            "Td" | "TD" => {
                if let (Some(tx), Some(ty)) = (
                    op.operands.first().and_then(read_num),
                    op.operands.get(1).and_then(read_num),
                ) {
                    if let Some(l) = line.take() {
                        runs.push(TextRun { text: l.text, font_size: l.font_size, x: l.x, y: l.y });
                    }
                    if op.operator.as_str() == "TD" {
                        leading = -ty;
                    }
                    x += tx;
                    y += ty;
                }
            }
            "Tm" => {
                if let (Some(e), Some(f)) = (
                    op.operands.get(4).and_then(read_num),
                    op.operands.get(5).and_then(read_num),
                ) {
                    if let Some(l) = line.take() {
                        runs.push(TextRun { text: l.text, font_size: l.font_size, x: l.x, y: l.y });
                    }
                    x = e;
                    y = f;
                }
            }
            "T*" => {
                if let Some(l) = line.take() {
                    runs.push(TextRun { text: l.text, font_size: l.font_size, x: l.x, y: l.y });
                }
                y -= leading;
                x = 0.0;
            }
            "Tj" | "'" | "\"" => {
                let text = op.operands.first().and_then(read_string).unwrap_or_default();
                if op.operator.as_str() != "Tj" {
                    if let Some(l) = line.take() {
                        runs.push(TextRun { text: l.text, font_size: l.font_size, x: l.x, y: l.y });
                    }
                    y -= leading;
                    x = 0.0;
                }
                match &mut line {
                    Some(l) => l.text.push_str(&text),
                    None => {
                        line = Some(Line { text, font_size, x, y });
                    }
                }
            }
            "ET" => {
                if let Some(l) = line.take() {
                    runs.push(TextRun { text: l.text, font_size: l.font_size, x: l.x, y: l.y });
                }
            }
            _ => {}
        }
    }
    if let Some(l) = line.take() {
        runs.push(TextRun { text: l.text, font_size: l.font_size, x: l.x, y: l.y });
    }
    runs
}

/// Group positioned runs into paragraph regions: runs sorted top-to-bottom
/// (PDF y grows upward); a font-size change always starts a new region, and
/// consecutive same-size runs with a leading gap under 1.8× the font size
/// continue the current region (blank-line style separation).
pub fn group_runs_into_regions(runs: &[TextRun], page_index: u16) -> PageRegionContextOutput {
    let mut sorted: Vec<&TextRun> = runs.iter().filter(|r| !r.text.trim().is_empty()).collect();
    sorted.sort_by(|a, b| {
        b.y.partial_cmp(&a.y).unwrap_or(std::cmp::Ordering::Equal)
            .then(a.x.partial_cmp(&b.x).unwrap_or(std::cmp::Ordering::Equal))
    });

    let mut regions: Vec<(f32, Vec<&TextRun>)> = Vec::new(); // (font_size, runs)
    for run in sorted {
        match regions.last_mut() {
            Some((size, group)) if (*size - run.font_size).abs() <= f32::EPSILON => {
                let prev = group.last().expect("group non-empty");
                let gap = prev.y - run.y;
                if gap <= 1.8 * run.font_size.max(1.0) {
                    group.push(run);
                    continue;
                }
                regions.push((run.font_size, vec![run]));
            }
            _ => regions.push((run.font_size, vec![run])),
        }
    }

    let mut paragraph_regions = Vec::new();
    let mut objects = Vec::new();
    for (region_index, (size, group)) in regions.iter().enumerate() {
        let text = group.iter().map(|r| r.text.as_str()).collect::<Vec<_>>().join("\n");
        if text.trim().is_empty() {
            continue;
        }
        let id = format!("p{page_index}-r{region_index}");
        let line = ParagraphLineOutput {
            line_index: 0,
            text: text.clone(),
            font_size: *size,
            ..Default::default()
        };
        paragraph_regions.push(ParagraphRegionOutput {
            kind: "paragraph".to_string(),
            id,
            page_index,
            text: text.clone(),
            lines: vec![line],
            ..Default::default()
        });
        objects.push(NativeTextModel {
            r#type: "text".to_string(),
            font_size: *size,
            ..Default::default()
        });
    }

    PageRegionContextOutput {
        text_objects: objects,
        paragraph_regions,
        ..Default::default()
    }
}

/// Style-aware extraction: parse each page's content stream and recover real
/// font sizes so the chunker's heading heuristic works. Falls back to the
/// line-level path when a page yields no text runs from its content streams.
pub fn extract_pages_rich(path: &str) -> Result<Vec<PageRegionContextOutput>> {
    let doc = Document::load(path).with_context(|| format!("failed to load PDF: {path}"))?;
    // `get_pages()` is keyed by 1-based page number; sort for stable order.
    let mut page_ids: Vec<(u32, lopdf::ObjectId)> = doc.get_pages().into_iter().collect();
    page_ids.sort_by_key(|(number, _)| *number);

    let mut pages = Vec::with_capacity(page_ids.len());
    for (page_index, (page_number, page_id)) in page_ids.iter().enumerate() {
        let mut runs = Vec::new();
        if let Ok(content_data) = doc.get_page_content(*page_id) {
            if let Ok(content) = lopdf::content::Content::decode(&content_data) {
                runs.extend(interpret_page_ops(&content.operations));
            }
        }
        if runs.iter().any(|r| !r.text.trim().is_empty()) {
            pages.push(group_runs_into_regions(&runs, page_index as u16));
        } else {
            let raw = doc
                .extract_text(&[*page_number])
                .with_context(|| format!("failed to extract text from page {page_number}"))?;
            pages.push(build_page(page_index as u16, &raw));
        }
    }
    Ok(pages)
}

/// Neutral font size for extracted paragraphs (no metrics available here).
const NEUTRAL_FONT_SIZE: f32 = 10.0;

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

    // ── rich path (style-aware) contracts — 2026-11-18 ──
    // ADR-0043 预留项：内容流迷你解释器（Tf/Tj/TJ/Td/TD/Tm/T*）产出真实字号，
    // 使 chunker 的标题启发式（font_size ≥ ratio × median）在本管线生效。

    use lopdf::content::Operation;
    use lopdf::Object;
    use pdf_viewer_core::rag::ChunkOptions;

    fn ops_titled() -> Vec<Operation> {
        vec![
            Operation::new("BT", vec![]),
            Operation::new("Tf", vec![Object::Name(b"F1".to_vec()), Object::Real(24.0)]),
            Operation::new("Td", vec![Object::Integer(40), Object::Integer(700)]),
            Operation::new("Tj", vec![Object::String(b"Title".to_vec(), lopdf::StringFormat::Literal)]),
            Operation::new("ET", vec![]),
            Operation::new("BT", vec![]),
            Operation::new("Tf", vec![Object::Name(b"F1".to_vec()), Object::Real(10.0)]),
            Operation::new("Td", vec![Object::Integer(40), Object::Integer(650)]),
            Operation::new("Tj", vec![Object::String(b"body text".to_vec(), lopdf::StringFormat::Literal)]),
            Operation::new("ET", vec![]),
        ]
    }

    #[test]
    fn interpret_page_ops_recovers_font_sizes() {
        let runs = interpret_page_ops(&ops_titled());
        assert_eq!(runs.len(), 2, "two text runs");
        assert_eq!(runs[0].font_size, 24.0);
        assert_eq!(runs[0].text, "Title");
        assert_eq!(runs[1].font_size, 10.0);
        assert_eq!(runs[1].text, "body text");
        assert!(runs[0].y > runs[1].y, "PDF y grows upward: title above body");
    }

    #[test]
    fn rich_regions_carry_real_font_sizes() {
        let runs = interpret_page_ops(&ops_titled());
        let page = group_runs_into_regions(&runs, 0);
        assert_eq!(page.paragraph_regions.len(), 2, "font change splits regions");
        assert_eq!(page.paragraph_regions[0].lines[0].font_size, 24.0);
        assert_eq!(page.paragraph_regions[1].lines[0].font_size, 10.0);
        assert_eq!(page.text_objects[0].font_size, 24.0, "median source must see real sizes");
    }

    #[test]
    fn rich_path_enables_heading_detection_end_to_end() {
        let runs = interpret_page_ops(&ops_titled());
        let page = group_runs_into_regions(&runs, 0);
        let chunks = pdf_viewer_core::rag::chunk_document(&[page], &ChunkOptions::default());
        let heading = chunks
            .iter()
            .find(|c| c.is_heading)
            .expect("the 24pt region must be detected as a heading");
        assert_eq!(heading.text, "Title");
    }
}

//! Integration tests for PDF annotation, page operations, and metadata.
//!
//! These tests operate directly on `lopdf::Document` via the `PdfDocExt` trait,
//! and on read-side functions from `annotation_store`. No Tauri context needed.

use lopdf::{Dictionary, Object, Stream};
use pdf_viewer_standalone::infrastructure::pdf::annotation_store::{
    read_page_comments, read_page_highlights,
};
use pdf_viewer_standalone::infrastructure::pdf::pdf_write::PdfDocExt;

/// Build a valid single-page PDF using lopdf's API.
fn build_test_doc() -> lopdf::Document {
    let mut doc = lopdf::Document::with_version("1.7");

    let font_id = doc.add_object(Object::Dictionary({
        let mut d = Dictionary::new();
        d.set("Type", Object::Name(b"Font".to_vec()));
        d.set("Subtype", Object::Name(b"Type1".to_vec()));
        d.set("BaseFont", Object::Name(b"Helvetica".to_vec()));
        d
    }));

    // Create Info dict so update_metadata works
    let info_id = doc.add_object(Object::Dictionary(Dictionary::new()));

    let content_bytes = b"BT\n/F1 24 Tf\n100 700 Td\n(Hello) Tj\nET\n";
    let content_id = doc.add_object(Object::Stream(Stream::new(
        Dictionary::new(),
        content_bytes.to_vec(),
    )));

    let page_id = doc.add_object(Object::Dictionary({
        let mut d = Dictionary::new();
        d.set("Type", Object::Name(b"Page".to_vec()));
        d.set(
            "MediaBox",
            Object::Array(vec![
                Object::Integer(0),
                Object::Integer(0),
                Object::Integer(612),
                Object::Integer(792),
            ]),
        );
        let mut res = Dictionary::new();
        let mut font_dict = Dictionary::new();
        font_dict.set("F1", Object::Reference(font_id));
        res.set("Font", Object::Dictionary(font_dict));
        d.set("Resources", Object::Dictionary(res));
        d.set("Contents", Object::Reference(content_id));
        d
    }));

    let pages_id = doc.add_object(Object::Dictionary({
        let mut d = Dictionary::new();
        d.set("Type", Object::Name(b"Pages".to_vec()));
        d.set("Count", Object::Integer(1));
        d.set("Kids", Object::Array(vec![Object::Reference(page_id)]));
        d
    }));

    // Set Parent on the page
    if let Some(Object::Dictionary(ref mut dict)) = doc.objects.get_mut(&page_id) {
        dict.set("Parent", Object::Reference(pages_id));
    }

    let catalog_id = doc.add_object(Object::Dictionary({
        let mut d = Dictionary::new();
        d.set("Type", Object::Name(b"Catalog".to_vec()));
        d.set("Pages", Object::Reference(pages_id));
        d
    }));

    doc.trailer.set("Root", catalog_id);
    doc.trailer.set("Info", info_id);
    doc
}

/// Build a valid 2-page PDF.
fn build_two_page_doc() -> lopdf::Document {
    let mut doc = lopdf::Document::with_version("1.7");

    let font_id = doc.add_object(Object::Dictionary({
        let mut d = Dictionary::new();
        d.set("Type", Object::Name(b"Font".to_vec()));
        d.set("Subtype", Object::Name(b"Type1".to_vec()));
        d.set("BaseFont", Object::Name(b"Helvetica".to_vec()));
        d
    }));

    let mut page_ids = Vec::new();
    for i in 0..2 {
        let content_bytes = format!("BT\n/F1 24 Tf\n100 700 Td\n(Page{}) Tj\nET\n", i + 1);
        let content_id = doc.add_object(Object::Stream(Stream::new(
            Dictionary::new(),
            content_bytes.into_bytes(),
        )));
        let page_id = doc.add_object(Object::Dictionary({
            let mut d = Dictionary::new();
            d.set("Type", Object::Name(b"Page".to_vec()));
            d.set(
                "MediaBox",
                Object::Array(vec![
                    Object::Integer(0),
                    Object::Integer(0),
                    Object::Integer(612),
                    Object::Integer(792),
                ]),
            );
            let mut res = Dictionary::new();
            let mut font_dict = Dictionary::new();
            font_dict.set("F1", Object::Reference(font_id));
            res.set("Font", Object::Dictionary(font_dict));
            d.set("Resources", Object::Dictionary(res));
            d.set("Contents", Object::Reference(content_id));
            d
        }));
        page_ids.push(page_id);
    }

    let pages_id = doc.add_object(Object::Dictionary({
        let mut d = Dictionary::new();
        d.set("Type", Object::Name(b"Pages".to_vec()));
        d.set("Count", Object::Integer(2));
        d.set(
            "Kids",
            Object::Array(page_ids.iter().map(|id| Object::Reference(*id)).collect()),
        );
        d
    }));

    // Set Parent on each page
    for pid in &page_ids {
        if let Some(Object::Dictionary(ref mut dict)) = doc.objects.get_mut(pid) {
            dict.set("Parent", Object::Reference(pages_id));
        }
    }

    let catalog_id = doc.add_object(Object::Dictionary({
        let mut d = Dictionary::new();
        d.set("Type", Object::Name(b"Catalog".to_vec()));
        d.set("Pages", Object::Reference(pages_id));
        d
    }));

    doc.trailer.set("Root", catalog_id);
    doc
}

// ── Annotation CRUD ──────────────────────────────────────────────

#[test]
fn add_highlight_then_read_back() {
    let mut doc = build_test_doc();
    let page = 1u32;
    let rect = [10.0, 20.0, 100.0, 40.0];
    let color = [1.0, 0.92, 0.4];

    doc.add_highlight(page, rect, color)
        .expect("add_highlight should succeed");

    let highlights = read_page_highlights(&doc, page).expect("read should succeed");
    assert_eq!(highlights.len(), 1, "should find exactly one highlight");

    let h = &highlights[0];
    assert_eq!(h.color, color, "color should round-trip");
    assert!(
        h.rect[0] >= 9.0 && h.rect[0] <= 11.0,
        "left ~= 10, got {}",
        h.rect[0]
    );
    assert!(
        h.rect[2] > 90.0 && h.rect[2] <= 100.0,
        "width ~= 100, got {}",
        h.rect[2]
    );
    assert!(
        h.rect[3] > 30.0 && h.rect[3] <= 40.0,
        "height ~= 40, got {}",
        h.rect[3]
    );
}

#[test]
fn add_multiple_highlights_and_read_all() {
    let mut doc = build_test_doc();
    let page = 1u32;

    doc.add_highlight(page, [10.0, 10.0, 50.0, 20.0], [1.0, 0.0, 0.0])
        .unwrap();
    doc.add_highlight(page, [20.0, 30.0, 60.0, 10.0], [0.0, 1.0, 0.0])
        .unwrap();
    doc.add_highlight(page, [30.0, 50.0, 70.0, 15.0], [0.0, 0.0, 1.0])
        .unwrap();

    let highlights = read_page_highlights(&doc, page).unwrap();
    assert_eq!(highlights.len(), 3, "should find all three highlights");
}

#[test]
fn add_text_comment_then_read_back() {
    let mut doc = build_test_doc();
    let page = 1u32;
    let rect = [50.0, 60.0, 80.0, 30.0];
    let color = [0.42, 0.73, 0.98];
    let contents = "This is a test comment";

    doc.add_text_comment(page, rect, color, contents)
        .expect("add_text_comment should succeed");

    let comments = read_page_comments(&doc, page).expect("read should succeed");
    assert_eq!(comments.len(), 1, "should find exactly one comment");

    let c = &comments[0];
    assert_eq!(c.contents, contents, "contents should round-trip");
    assert_eq!(c.color, color, "color should round-trip");
}

#[test]
fn update_text_comment_contents() {
    let mut doc = build_test_doc();
    let page = 1u32;

    doc.add_text_comment(page, [10.0, 10.0, 50.0, 20.0], [1.0, 0.0, 0.0], "original")
        .unwrap();

    let comments = read_page_comments(&doc, page).unwrap();
    assert_eq!(comments.len(), 1);
    let parts: Vec<&str> = comments[0].id.split('-').collect();
    let obj_num: u32 = parts[0].parse().unwrap();
    let gen_num: u16 = parts[1].parse().unwrap();

    doc.update_text_comment(page, (obj_num, gen_num), "updated text")
        .expect("update should succeed");

    let comments_after = read_page_comments(&doc, page).unwrap();
    assert_eq!(comments_after.len(), 1);
    assert_eq!(
        comments_after[0].contents, "updated text",
        "contents should be updated"
    );
}

#[test]
fn delete_annotation_removes_highlight() {
    let mut doc = build_test_doc();
    let page = 1u32;

    doc.add_highlight(page, [10.0, 10.0, 50.0, 20.0], [1.0, 0.0, 0.0])
        .unwrap();

    let highlights = read_page_highlights(&doc, page).unwrap();
    assert_eq!(highlights.len(), 1);
    let parts: Vec<&str> = highlights[0].id.split('-').collect();
    let obj_num: u32 = parts[0].parse().unwrap();
    let gen_num: u16 = parts[1].parse().unwrap();

    doc.delete_annotation(page, (obj_num, gen_num))
        .expect("delete should succeed");

    let highlights_after = read_page_highlights(&doc, page).unwrap();
    assert_eq!(highlights_after.len(), 0, "highlight should be deleted");
}

#[test]
fn delete_annotation_removes_comment() {
    let mut doc = build_test_doc();
    let page = 1u32;

    doc.add_text_comment(page, [10.0, 10.0, 50.0, 20.0], [1.0, 0.0, 0.0], "to delete")
        .unwrap();

    let comments = read_page_comments(&doc, page).unwrap();
    assert_eq!(comments.len(), 1);
    let parts: Vec<&str> = comments[0].id.split('-').collect();
    let obj_num: u32 = parts[0].parse().unwrap();
    let gen_num: u16 = parts[1].parse().unwrap();

    doc.delete_annotation(page, (obj_num, gen_num)).unwrap();

    let comments_after = read_page_comments(&doc, page).unwrap();
    assert_eq!(comments_after.len(), 0, "comment should be deleted");
}

#[test]
fn mixed_highlights_and_comments_are_distinguished() {
    let mut doc = build_test_doc();
    let page = 1u32;

    doc.add_highlight(page, [10.0, 10.0, 50.0, 20.0], [1.0, 0.0, 0.0])
        .unwrap();
    doc.add_text_comment(page, [20.0, 20.0, 60.0, 30.0], [0.0, 1.0, 0.0], "note")
        .unwrap();
    doc.add_highlight(page, [30.0, 30.0, 70.0, 40.0], [0.0, 0.0, 1.0])
        .unwrap();

    let highlights = read_page_highlights(&doc, page).unwrap();
    let comments = read_page_comments(&doc, page).unwrap();
    assert_eq!(highlights.len(), 2, "should find 2 highlights");
    assert_eq!(comments.len(), 1, "should find 1 comment");
}

// ── Page Operations ──────────────────────────────────────────────

#[test]
fn delete_page_reduces_count() {
    let mut doc = build_two_page_doc();
    let pages = doc.get_pages();
    assert_eq!(pages.len(), 2, "should have 2 pages before delete");

    doc.delete_page(2).expect("delete_page should succeed");

    let pages_after = doc.get_pages();
    assert!(!pages_after.contains_key(&2u32), "page 2 should be deleted");
}

#[test]
fn rotate_page_succeeds() {
    let mut doc = build_test_doc();
    doc.rotate_page(1, 90).expect("rotate_page should succeed");
}

// ── Metadata ─────────────────────────────────────────────────────

#[test]
fn update_metadata_round_trips() {
    let mut doc = build_test_doc();

    doc.update_metadata(
        "Test Title",
        "Test Author",
        "Test Subject",
        "test, keywords",
    )
    .expect("update_metadata should succeed");

    let info_id = doc.trailer.get(b"Info").and_then(|v| v.as_reference()).ok();
    assert!(info_id.is_some(), "Info dict should exist after update");

    let info_dict = doc.get_dictionary(info_id.unwrap()).unwrap();

    let title = info_dict
        .get(b"Title")
        .and_then(|v| v.as_str().map(|b| String::from_utf8_lossy(b).to_string()))
        .unwrap_or_default();
    assert_eq!(title, "Test Title");

    let author = info_dict
        .get(b"Author")
        .and_then(|v| v.as_str().map(|b| String::from_utf8_lossy(b).to_string()))
        .unwrap_or_default();
    assert_eq!(author, "Test Author");

    let subject = info_dict
        .get(b"Subject")
        .and_then(|v| v.as_str().map(|b| String::from_utf8_lossy(b).to_string()))
        .unwrap_or_default();
    assert_eq!(subject, "Test Subject");

    let keywords = info_dict
        .get(b"Keywords")
        .and_then(|v| v.as_str().map(|b| String::from_utf8_lossy(b).to_string()))
        .unwrap_or_default();
    assert_eq!(keywords, "test, keywords");
}

// ── Save / Reload persistence ────────────────────────────────────

#[test]
fn annotations_persist_through_save_and_reload() {
    let mut doc = build_test_doc();
    let page = 1u32;

    doc.add_highlight(page, [10.0, 10.0, 50.0, 20.0], [1.0, 0.0, 0.0])
        .unwrap();
    doc.add_text_comment(
        page,
        [20.0, 20.0, 60.0, 30.0],
        [0.0, 1.0, 0.0],
        "persistent note",
    )
    .unwrap();

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test_save.pdf");
    let mut buf = Vec::new();
    doc.save_to(&mut buf).expect("save_to should succeed");
    std::fs::write(&path, &buf).unwrap();

    let reloaded = lopdf::Document::load(&path).expect("reloaded PDF should be valid");

    let highlights = read_page_highlights(&reloaded, page).unwrap();
    assert_eq!(highlights.len(), 1, "highlight should survive round-trip");

    let comments = read_page_comments(&reloaded, page).unwrap();
    assert_eq!(comments.len(), 1, "comment should survive round-trip");
    assert_eq!(comments[0].contents, "persistent note");
}

#[test]
fn metadata_persists_through_save_and_reload() {
    let mut doc = build_test_doc();
    doc.update_metadata("Saved Title", "Saved Author", "", "")
        .unwrap();

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test_meta.pdf");
    let mut buf = Vec::new();
    doc.save_to(&mut buf).unwrap();
    std::fs::write(&path, &buf).unwrap();

    let reloaded = lopdf::Document::load(&path).unwrap();
    let info_id = reloaded.trailer.get(b"Info").and_then(|v| v.as_reference());
    assert!(info_id.is_ok(), "Info dict should exist after reload");

    let info_dict = reloaded.get_dictionary(info_id.unwrap()).unwrap();
    let title = info_dict
        .get(b"Title")
        .and_then(|v| v.as_str().map(|b| String::from_utf8_lossy(b).to_string()))
        .unwrap_or_default();
    assert_eq!(title, "Saved Title");
}

// ── Edge cases ───────────────────────────────────────────────────

#[test]
fn read_highlights_on_empty_page_returns_empty() {
    let doc = build_test_doc();
    let highlights = read_page_highlights(&doc, 1).unwrap();
    assert!(
        highlights.is_empty(),
        "page with no annotations should return empty vec"
    );
}

#[test]
fn read_comments_on_empty_page_returns_empty() {
    let doc = build_test_doc();
    let comments = read_page_comments(&doc, 1).unwrap();
    assert!(
        comments.is_empty(),
        "page with no comments should return empty vec"
    );
}

#[test]
fn read_highlights_on_nonexistent_page_errors() {
    let doc = build_test_doc();
    let result = read_page_highlights(&doc, 999);
    assert!(result.is_err(), "reading non-existent page should error");
}

#[test]
fn delete_nonexistent_annotation_does_not_panic() {
    let mut doc = build_test_doc();
    let _ = doc.delete_annotation(1, (99999, 0));
}

#[test]
fn update_comment_with_valid_contents() {
    let mut doc = build_test_doc();

    doc.add_text_comment(1, [10.0, 10.0, 50.0, 20.0], [1.0, 0.0, 0.0], "original")
        .unwrap();

    let comments = read_page_comments(&doc, 1).unwrap();
    let parts: Vec<&str> = comments[0].id.split('-').collect();
    let obj_num: u32 = parts[0].parse().unwrap();
    let gen_num: u16 = parts[1].parse().unwrap();

    doc.update_text_comment(1, (obj_num, gen_num), "not empty")
        .unwrap();
    let updated = read_page_comments(&doc, 1).unwrap();
    assert_eq!(updated[0].contents, "not empty");
}

#[test]
fn cross_page_batch_text_reflow_writes_each_patch_to_its_own_page() {
    use pdf_viewer_core::persistence::models::PersistableRegionPatch;
    use pdf_viewer_standalone::infrastructure::pdf::commands::{
        BatchTextReflowCommand, PdfEditCommand,
    };
    use pdf_viewer_standalone::infrastructure::pdf::region_materializer::build_region_materialization_plan;
    use pdf_viewer_standalone::infrastructure::pdf::save_engine::apply_pdf_commands;

    let doc = build_two_page_doc();
    let patches = vec![
        PersistableRegionPatch {
            patch_key: "paragraph:0:v4-p-v4-node-0".to_string(),
            region_id: "v4-p-v4-node-0".to_string(),
            page_index: 0,
            original_text: "Page1".to_string(),
            new_text: "AlphaOne".to_string(),
            source: "paragraph-region".to_string(),
            target_indices: vec![1],
            ..Default::default()
        },
        PersistableRegionPatch {
            patch_key: "paragraph:1:v4-p-v4-node-0".to_string(),
            region_id: "v4-p-v4-node-0".to_string(),
            page_index: 1,
            original_text: "Page2".to_string(),
            new_text: "BetaTwo".to_string(),
            source: "paragraph-region".to_string(),
            target_indices: vec![1],
            ..Default::default()
        },
    ];

    let plan = build_region_materialization_plan(&patches, &[]);
    assert_eq!(plan.effective_text_reflows.len(), 2);

    let commands: Vec<Box<dyn PdfEditCommand>> = vec![Box::new(BatchTextReflowCommand {
        patches: plan.effective_text_reflows,
    })];

    // Simulate user clicking Save while viewing page_index = 1 (Page 2).
    let saved_doc = apply_pdf_commands(doc, 1, commands).expect("apply cross-page commands");

    let page1_text = saved_doc.extract_text(&[1]).expect("extract page 1 text");
    let page2_text = saved_doc.extract_text(&[2]).expect("extract page 2 text");

    assert!(
        page1_text.contains("AlphaOne") && !page1_text.contains("Page1"),
        "page 1 must receive AlphaOne and mute Page1; got: {page1_text:?}"
    );
    assert!(
        page2_text.contains("BetaTwo") && !page2_text.contains("Page2"),
        "page 2 must receive BetaTwo and mute Page2; got: {page2_text:?}"
    );
}

fn parse_page_content_for_test(
    doc: &lopdf::Document,
    page_num: u32,
) -> (
    Vec<pdf_viewer_standalone::infrastructure::pdf::models::StyledRun>,
    Vec<pdf_viewer_standalone::infrastructure::pdf::models::RenderObject>,
) {
    use pdf_viewer_standalone::infrastructure::pdf::font::ResourceCache;
    use pdf_viewer_standalone::infrastructure::pdf::pdf_read::{
        parse_content_stream, read_resources, GraphicsState,
    };

    let page_id = *doc.get_pages().get(&page_num).expect("page exists");
    let raw = doc.get_page_content(page_id).expect("page content bytes");
    let content = lopdf::content::Content::decode(&raw).expect("decode content stream");
    let resources = read_resources(doc, page_id);
    let mut cache = ResourceCache::new();
    let mut objects = Vec::new();
    let mut text_runs = Vec::new();
    let mut obj_counter = 0usize;
    parse_content_stream(
        doc,
        &content,
        &resources,
        &mut cache,
        GraphicsState::default(),
        &mut objects,
        &mut text_runs,
        &mut obj_counter,
    )
    .expect("parse content stream");
    (text_runs, objects)
}

#[test]
fn reflow_emits_upright_text_matrix_and_downward_multiline_baselines() {
    use pdf_viewer_standalone::infrastructure::pdf::models::TextReflowPatch;

    let mut doc = build_test_doc();
    doc.apply_batch_reflow_to_doc(
        1,
        &[TextReflowPatch {
            page_index: 0,
            target_indices: vec![1],
            new_text: "FirstLine SecondLine".to_string(),
            new_runs: None,
            alignment: None,
            line_height: Some(1.2),
            displacement_y: None,
            wrap_width: Some(250.0),
            char_spacing: 0.0,
            horizontal_scaling: 100.0,
        }],
    )
    .expect("apply multiline reflow");

    let (runs, _) = parse_page_content_for_test(&doc, 1);
    let visible: Vec<_> = runs.into_iter().filter(|r| !r.text.is_empty()).collect();
    assert_eq!(
        visible.len(),
        2,
        "expected 2 wrapped lines, got: {visible:?}"
    );
    for run in &visible {
        assert!(
            run.d > 0.0,
            "deferred text run {:?} must have upright PDF text matrix (d > 0), got d={}",
            run.text,
            run.d
        );
    }

    let first = &visible[0];
    let second = &visible[1];
    assert!(
        (first.ty - 700.0).abs() < 0.5,
        "first line baseline must stay at PDF Y-Up 700.0, got {}",
        first.ty
    );
    assert!(
        second.ty < first.ty,
        "second line must sit BELOW first line in PDF Y-Up (second.ty={} < first.ty={})",
        second.ty,
        first.ty
    );
    assert!(
        ((first.ty - second.ty) - (24.0 * 1.2)).abs() < 1.0,
        "expected line advance ~28.8pt, got {}",
        first.ty - second.ty
    );
}

#[test]
fn reflow_emits_underline_below_baseline_in_pdf_y_up() {
    use pdf_viewer_core::models::{LayoutRun, RunStyle};
    use pdf_viewer_standalone::infrastructure::pdf::models::{RenderObject, TextReflowPatch};

    let mut doc = build_test_doc();
    let underlined_run = LayoutRun {
        id: "r-ul".to_string(),
        text: "Underlined".to_string(),
        style: RunStyle {
            font_name: "Helvetica".to_string(),
            font_size: 24.0,
            color: "#000000".to_string(),
            is_bold: false,
            is_italic: false,
            is_underline: true,
            char_spacing: 0.0,
            scale_x: 1.0,
        },
        ..Default::default()
    };

    doc.apply_batch_reflow_to_doc(
        1,
        &[TextReflowPatch {
            page_index: 0,
            target_indices: vec![1],
            new_text: "Underlined".to_string(),
            new_runs: Some(vec![underlined_run]),
            alignment: None,
            line_height: Some(1.2),
            displacement_y: None,
            wrap_width: Some(240.0),
            char_spacing: 0.0,
            horizontal_scaling: 100.0,
        }],
    )
    .expect("apply underlined reflow");

    let (runs, objects) = parse_page_content_for_test(&doc, 1);
    let visible: Vec<_> = runs.into_iter().filter(|r| !r.text.is_empty()).collect();
    assert_eq!(visible.len(), 1);
    assert!(
        visible[0].d > 0.0,
        "underlined text run must be upright (d > 0), got d={}",
        visible[0].d
    );
    assert!((visible[0].ty - 700.0).abs() < 0.5);

    let underline_ys: Vec<f32> = objects
        .iter()
        .filter_map(|obj| match obj {
            RenderObject::Path(p) => p
                .segments
                .iter()
                .find(|s| s.command == "line")
                .and_then(|s| s.points.first().map(|pt| pt[1])),
            _ => None,
        })
        .collect();
    assert!(
        !underline_ys.is_empty(),
        "expected underline path object to be emitted"
    );
    let path_y = underline_ys[0];
    assert!(
        path_y < visible[0].ty && ((visible[0].ty - path_y) - (24.0 * 0.12)).abs() < 0.5,
        "underline must sit ~2.88pt below baseline 700.0 in PDF Y-Up, got path_y={path_y}"
    );
}

#[test]
fn reflow_emits_upright_text_when_source_stream_uses_y_flip_cm() {
    use pdf_viewer_standalone::infrastructure::pdf::models::TextReflowPatch;

    let mut doc = build_test_doc();
    let page_id = *doc.get_pages().get(&1).expect("page 1");
    let flipped_stream = b"1 0 0 -1 0 792 cm\nBT\n/F1 24 Tf\n1 0 0 -1 100 92 Tm\n(Hello) Tj\nET\n";
    let content_id = doc.add_object(Object::Stream(Stream::new(
        Dictionary::new(),
        flipped_stream.to_vec(),
    )));
    if let Ok(Object::Dictionary(ref mut dict)) = doc.get_object_mut(page_id) {
        dict.set("Contents", Object::Reference(content_id));
    }

    doc.apply_batch_reflow_to_doc(
        1,
        &[TextReflowPatch {
            page_index: 0,
            target_indices: vec![1],
            new_text: "FirstLine SecondLine".to_string(),
            new_runs: None,
            alignment: None,
            line_height: Some(1.2),
            displacement_y: None,
            wrap_width: Some(250.0),
            char_spacing: 0.0,
            horizontal_scaling: 100.0,
        }],
    )
    .expect("apply reflow on y-flipped source");

    let (runs, _) = parse_page_content_for_test(&doc, 1);
    let visible: Vec<_> = runs.into_iter().filter(|r| !r.text.is_empty()).collect();
    assert_eq!(visible.len(), 2);
    assert!(visible[0].d > 0.0 && visible[1].d > 0.0);
    assert!(
        (visible[0].ty - 700.0).abs() < 0.5,
        "line 0 baseline must land at 700.0, got {}",
        visible[0].ty
    );
    assert!(
        visible[1].ty < visible[0].ty,
        "line 1 must sit below line 0 in PDF Y-Up: {} < {}",
        visible[1].ty,
        visible[0].ty
    );
}

#[test]
fn empty_paragraph_deletion_materializes_and_mutes_original_text() {
    use pdf_viewer_core::persistence::models::PersistableRegionPatch;
    use pdf_viewer_standalone::infrastructure::pdf::commands::{
        BatchTextReflowCommand, PdfEditCommand,
    };
    use pdf_viewer_standalone::infrastructure::pdf::region_materializer::build_region_materialization_plan;
    use pdf_viewer_standalone::infrastructure::pdf::save_engine::apply_pdf_commands;

    let doc = build_test_doc();
    let patch = PersistableRegionPatch {
        patch_key: "paragraph:0:v4-p-v4-node-0".to_string(),
        region_id: "v4-p-v4-node-0".to_string(),
        page_index: 0,
        original_text: "Hello".to_string(),
        new_text: String::new(),
        source: "paragraph-region".to_string(),
        target_indices: vec![1],
        snapshot: None,
        ..Default::default()
    };

    let plan = build_region_materialization_plan(&[patch], &[]);
    assert_eq!(
        plan.effective_text_reflows.len(),
        1,
        "empty deletion must materialize into a TextReflowPatch, decisions={:?}",
        plan.decisions
    );
    assert_eq!(plan.decisions[0].status, "materialized");

    let font_count_before = doc
        .objects
        .values()
        .filter(|obj| {
            obj.as_dict()
                .ok()
                .and_then(|d| d.get(b"Type").ok())
                .and_then(|t| t.as_name().ok())
                == Some(b"Font")
        })
        .count();

    let commands: Vec<Box<dyn PdfEditCommand>> = vec![Box::new(BatchTextReflowCommand {
        patches: plan.effective_text_reflows,
    })];
    let saved_doc = apply_pdf_commands(doc, 0, commands).expect("apply empty deletion command");

    let page1_text = saved_doc.extract_text(&[1]).expect("extract page 1 text");
    assert!(
        !page1_text.contains("Hello") && page1_text.trim().is_empty(),
        "original text must be muted on empty deletion, got: {page1_text:?}"
    );

    let font_count_after = saved_doc
        .objects
        .values()
        .filter(|obj| {
            obj.as_dict()
                .ok()
                .and_then(|d| d.get(b"Type").ok())
                .and_then(|t| t.as_name().ok())
                == Some(b"Font")
        })
        .count();
    assert_eq!(
        font_count_after, font_count_before,
        "empty deletion must not embed unnecessary replacement fonts"
    );
}

#[test]
fn quote_and_double_quote_show_ops_keep_read_write_obj_counter_and_baseline_parity() {
    use pdf_viewer_standalone::infrastructure::pdf::models::TextReflowPatch;

    let mut doc = build_test_doc();
    let page_id = *doc.get_pages().get(&1).expect("page 1");
    let stream_bytes =
        b"BT\n/F1 20 Tf\n24 TL\n1 0 0 1 72 700 Tm\n(Line1) Tj\n(Line2) '\n1 2 (Line3) \"\nT*\n(Line4) Tj\nET\n";
    let content_id = doc.add_object(Object::Stream(Stream::new(
        Dictionary::new(),
        stream_bytes.to_vec(),
    )));
    if let Ok(Object::Dictionary(ref mut dict)) = doc.get_object_mut(page_id) {
        dict.set("Contents", Object::Reference(content_id));
    }

    let (runs, _) = parse_page_content_for_test(&doc, 1);
    let texts: Vec<&str> = runs.iter().map(|r| r.text.as_str()).collect();
    assert_eq!(
        texts,
        vec!["Line1", "Line2", "Line3", "Line4"],
        "read path must parse Tj, ', \", Tj in order"
    );
    let z_indices: Vec<usize> = runs.iter().map(|r| r.z_index).collect();
    assert_eq!(z_indices, vec![1, 2, 3, 4]);

    let expected_ys = [700.0_f32, 676.0, 652.0, 628.0];
    for (run, expected_y) in runs.iter().zip(expected_ys.iter()) {
        assert!(
            (run.ty - expected_y).abs() < 0.5,
            "run {:?} baseline mismatch: got {}, expected {}",
            run.text,
            run.ty,
            expected_y
        );
    }

    let line4_z = runs[3].z_index;
    doc.apply_batch_reflow_to_doc(
        1,
        &[TextReflowPatch {
            page_index: 0,
            target_indices: vec![line4_z],
            new_text: "Edited4".to_string(),
            new_runs: None,
            alignment: None,
            line_height: None,
            displacement_y: None,
            wrap_width: Some(140.0),
            char_spacing: 0.0,
            horizontal_scaling: 100.0,
        }],
    )
    .expect("patch Line4 after ' and \" ops");

    let (after_runs, _) = parse_page_content_for_test(&doc, 1);
    let visible: Vec<_> = after_runs
        .into_iter()
        .filter(|r| !r.text.is_empty())
        .collect();
    let visible_texts: Vec<&str> = visible.iter().map(|r| r.text.as_str()).collect();
    assert_eq!(
        visible_texts,
        vec!["Line1", "Line2", "Line3", "Edited4"],
        "Line1..3 must remain intact and Line4 replaced with Edited4"
    );
    assert!(
        (visible[3].ty - 628.0).abs() < 1.0,
        "Edited4 baseline must remain ~628.0, got {}",
        visible[3].ty
    );
}

#[test]
fn non_image_non_form_xobject_do_keeps_read_write_obj_counter_parity() {
    use pdf_viewer_standalone::infrastructure::pdf::models::TextReflowPatch;

    let mut doc = build_test_doc();
    let page_id = *doc.get_pages().get(&1).expect("page 1");

    let mut ps_dict = Dictionary::new();
    ps_dict.set("Type", Object::Name(b"XObject".to_vec()));
    ps_dict.set("Subtype", Object::Name(b"PS".to_vec()));
    let ps_id = doc.add_object(Object::Stream(Stream::new(ps_dict, b"% ps".to_vec())));

    let content_id = doc.add_object(Object::Stream(Stream::new(
        Dictionary::new(),
        b"/X1 Do\nBT\n/F1 24 Tf\n1 0 0 1 72 700 Tm\n(AfterXObj) Tj\nET\n".to_vec(),
    )));

    if let Ok(Object::Dictionary(ref mut dict)) = doc.get_object_mut(page_id) {
        if let Ok(Object::Dictionary(ref mut res)) = dict.get_mut(b"Resources") {
            let mut xobj_dict = Dictionary::new();
            xobj_dict.set("X1", Object::Reference(ps_id));
            res.set("XObject", Object::Dictionary(xobj_dict));
        }
        dict.set("Contents", Object::Reference(content_id));
    }

    let (runs, _) = parse_page_content_for_test(&doc, 1);
    assert_eq!(runs.len(), 1);
    assert_eq!(runs[0].text, "AfterXObj");
    assert_eq!(
        runs[0].z_index, 2,
        "non-Form/non-Image XObject /X1 must increment obj_counter on read path"
    );

    doc.apply_batch_reflow_to_doc(
        1,
        &[TextReflowPatch {
            page_index: 0,
            target_indices: vec![runs[0].z_index],
            new_text: "PatchedOk".to_string(),
            new_runs: None,
            alignment: None,
            line_height: None,
            displacement_y: None,
            wrap_width: Some(216.0),
            char_spacing: 0.0,
            horizontal_scaling: 100.0,
        }],
    )
    .expect("patch AfterXObj");

    let text = doc.extract_text(&[1]).expect("extract text");
    assert!(
        text.contains("PatchedOk") && !text.contains("AfterXObj"),
        "PatchedOk must replace AfterXObj, got: {text:?}"
    );
}

#[test]
fn embedded_fallback_font_is_subsetted_and_flate_compressed() {
    use pdf_viewer_standalone::infrastructure::pdf::models::TextReflowPatch;

    let mut doc = build_test_doc();
    let target_text = "中文测试ABC";
    doc.apply_batch_reflow_to_doc(
        1,
        &[TextReflowPatch {
            page_index: 0,
            target_indices: vec![1],
            new_text: target_text.to_string(),
            new_runs: None,
            alignment: None,
            line_height: Some(1.2),
            displacement_y: None,
            wrap_width: Some(144.0),
            char_spacing: 0.0,
            horizontal_scaling: 100.0,
        }],
    )
    .expect("apply CJK fallback reflow");

    let page_id = *doc.get_pages().get(&1).expect("page 1");
    let page_dict = doc.get_dictionary(page_id).expect("page dict");
    let res_dict = page_dict
        .get(b"Resources")
        .expect("Resources")
        .as_dict()
        .expect("Resources dict");
    let font_dict = res_dict
        .get(b"Font")
        .expect("Font dict")
        .as_dict()
        .expect("Font dict");

    let hsaw_entry = font_dict
        .iter()
        .find(|(k, _)| k.starts_with(b"HSAW_"))
        .expect("expected embedded HSAW_ fallback Type0 font");
    let type0_id = hsaw_entry.1.as_reference().expect("Type0 ref");
    let type0_dict = doc.get_dictionary(type0_id).expect("Type0 dict");

    let to_unicode_id = type0_dict
        .get(b"ToUnicode")
        .expect("ToUnicode")
        .as_reference()
        .expect("ToUnicode ref");
    let to_unicode_stream = doc
        .get_object(to_unicode_id)
        .expect("ToUnicode obj")
        .as_stream()
        .expect("ToUnicode stream");
    assert_eq!(
        to_unicode_stream
            .dict
            .get(b"Filter")
            .ok()
            .and_then(|o| o.as_name().ok()),
        Some(b"FlateDecode".as_slice()),
        "ToUnicode stream must use FlateDecode"
    );

    let descendants = type0_dict
        .get(b"DescendantFonts")
        .expect("DescendantFonts")
        .as_array()
        .expect("DescendantFonts array");
    let desc_id = descendants[0].as_reference().expect("descendant ref");
    let desc_dict = doc.get_dictionary(desc_id).expect("descendant dict");
    let fd_id = desc_dict
        .get(b"FontDescriptor")
        .expect("FontDescriptor")
        .as_reference()
        .expect("FontDescriptor ref");
    let fd_dict = doc.get_dictionary(fd_id).expect("FontDescriptor dict");
    let font_file_id = fd_dict
        .get(b"FontFile2")
        .expect("FontFile2")
        .as_reference()
        .expect("FontFile2 ref");
    let font_file_stream = doc
        .get_object(font_file_id)
        .expect("FontFile2 obj")
        .as_stream()
        .expect("FontFile2 stream");

    assert_eq!(
        font_file_stream
            .dict
            .get(b"Filter")
            .ok()
            .and_then(|o| o.as_name().ok()),
        Some(b"FlateDecode".as_slice()),
        "FontFile2 stream must use FlateDecode"
    );

    let compressed_len = font_file_stream.content.len();
    assert!(
        compressed_len < 200_000,
        "subsetted & compressed FontFile2 must be < 200 KB, got {compressed_len} bytes"
    );

    let decompressed = font_file_stream
        .decompressed_content()
        .expect("decompress FontFile2");
    let length1 = font_file_stream
        .dict
        .get(b"Length1")
        .expect("Length1")
        .as_i64()
        .expect("Length1 int") as usize;
    assert_eq!(
        length1,
        decompressed.len(),
        "Length1 must equal uncompressed subsetted TTF length"
    );
    assert!(
        decompressed.len() < 400_000,
        "uncompressed subsetted TTF must be < 400 KB, got {} bytes",
        decompressed.len()
    );
    assert!(
        ttf_parser::Face::parse(&decompressed, 0).is_ok(),
        "subsetted FontFile2 must parse as a valid TrueType face"
    );

    let (runs, _) = parse_page_content_for_test(&doc, 1);
    let visible_text: String = runs
        .iter()
        .filter(|r| !r.text.is_empty())
        .map(|r| r.text.as_str())
        .collect();
    assert!(
        visible_text.contains(target_text),
        "parsed page runs must preserve {target_text:?} via ToUnicode CMap, got: {visible_text:?}"
    );
}

#[test]
fn type0_without_tounicode_falls_back_to_system_font_instead_of_corrupting_ascii() {
    use pdf_viewer_standalone::infrastructure::pdf::models::TextReflowPatch;

    let mut doc = build_test_doc();
    let page_id = *doc.get_pages().get(&1).expect("page 1");

    let desc_id = doc.add_object(Object::Dictionary({
        let mut d = Dictionary::new();
        d.set("Type", Object::Name(b"Font".to_vec()));
        d.set("Subtype", Object::Name(b"CIDFontType2".to_vec()));
        d.set("BaseFont", Object::Name(b"ABCDEF+SimSun".to_vec()));
        d
    }));
    let type0_id = doc.add_object(Object::Dictionary({
        let mut d = Dictionary::new();
        d.set("Type", Object::Name(b"Font".to_vec()));
        d.set("Subtype", Object::Name(b"Type0".to_vec()));
        d.set("BaseFont", Object::Name(b"ABCDEF+SimSun".to_vec()));
        d.set("Encoding", Object::Name(b"Identity-H".to_vec()));
        d.set("DescendantFonts", Object::Array(vec![Object::Reference(desc_id)]));
        d
    }));

    let content_id = doc.add_object(Object::Stream(Stream::new(
        Dictionary::new(),
        b"BT\n/F0 18 Tf\n1 0 0 1 72 700 Tm\n<00010002> Tj\nET\n".to_vec(),
    )));

    if let Ok(Object::Dictionary(ref mut dict)) = doc.get_object_mut(page_id) {
        if let Ok(Object::Dictionary(ref mut res)) = dict.get_mut(b"Resources") {
            let mut font_dict = Dictionary::new();
            font_dict.set("F0", Object::Reference(type0_id));
            res.set("Font", Object::Dictionary(font_dict));
        }
        dict.set("Contents", Object::Reference(content_id));
    }

    doc.apply_batch_reflow_to_doc(
        1,
        &[TextReflowPatch {
            page_index: 0,
            target_indices: vec![1],
            new_text: "Hello".to_string(),
            new_runs: None,
            alignment: None,
            line_height: Some(1.2),
            displacement_y: None,
            wrap_width: Some(180.0),
            char_spacing: 0.0,
            horizontal_scaling: 100.0,
        }],
    )
    .expect("reflow ASCII into Type0 without ToUnicode");

    let page_dict = doc.get_dictionary(page_id).expect("page dict");
    let res_dict = page_dict.get(b"Resources").unwrap().as_dict().unwrap();
    let font_dict = res_dict.get(b"Font").unwrap().as_dict().unwrap();
    assert!(
        font_dict.iter().any(|(k, _)| k.starts_with(b"HSAW_")),
        "Type0 without ToUnicode must trigger HSAW_ fallback font embedding for ASCII"
    );

    let (runs, _) = parse_page_content_for_test(&doc, 1);
    let visible: String = runs
        .iter()
        .filter(|r| !r.text.is_empty())
        .map(|r| r.text.as_str())
        .collect();
    assert!(
        visible.contains("Hello"),
        "re-parsed output must decode 'Hello' cleanly via embedded ToUnicode, got: {visible:?}"
    );
}

#[test]
fn reflow_preserves_per_run_color_font_size_and_underline_on_same_line() {
    use pdf_viewer_core::models::{LayoutRun, RunStyle};
    use pdf_viewer_standalone::infrastructure::pdf::models::{RenderObject, TextReflowPatch};

    let mut doc = build_test_doc();
    let run1 = LayoutRun {
        id: "r1".to_string(),
        text: "Red ".to_string(),
        style: RunStyle {
            font_name: "Helvetica".to_string(),
            font_size: 16.0,
            color: "#ff0000".to_string(),
            is_bold: false,
            is_italic: false,
            is_underline: false,
            char_spacing: 0.0,
            scale_x: 1.0,
        },
        ..Default::default()
    };
    let run2 = LayoutRun {
        id: "r2".to_string(),
        text: "Blue".to_string(),
        style: RunStyle {
            font_name: "Helvetica".to_string(),
            font_size: 20.0,
            color: "#0000ff".to_string(),
            is_bold: false,
            is_italic: false,
            is_underline: true,
            char_spacing: 0.0,
            scale_x: 1.0,
        },
        ..Default::default()
    };

    doc.apply_batch_reflow_to_doc(
        1,
        &[TextReflowPatch {
            page_index: 0,
            target_indices: vec![1],
            new_text: "Red Blue".to_string(),
            new_runs: Some(vec![run1, run2]),
            alignment: None,
            line_height: Some(1.2),
            displacement_y: None,
            wrap_width: Some(144.0),
            char_spacing: 0.0,
            horizontal_scaling: 100.0,
        }],
    )
    .expect("apply multi-run reflow");

    let (runs, objects) = parse_page_content_for_test(&doc, 1);
    let visible: Vec<_> = runs.into_iter().filter(|r| !r.text.is_empty()).collect();
    assert_eq!(
        visible.len(),
        2,
        "multi-run line must emit 2 styled runs rather than collapsing into 1: {visible:?}"
    );
    assert_eq!(visible[0].text, "Red ");
    assert_eq!(visible[0].color.to_lowercase(), "#ff0000");
    assert!((visible[0].font_size - 16.0).abs() < 0.5);

    assert_eq!(visible[1].text, "Blue");
    assert_eq!(visible[1].color.to_lowercase(), "#0000ff");
    assert!((visible[1].font_size - 20.0).abs() < 0.5);
    assert!(
        visible[1].tx > visible[0].tx,
        "second run must advance horizontally after first run: {} > {}",
        visible[1].tx,
        visible[0].tx
    );

    let underlines: Vec<_> = objects
        .iter()
        .filter_map(|obj| match obj {
            RenderObject::Path(p) => Some(p),
            _ => None,
        })
        .collect();
    assert_eq!(
        underlines.len(),
        1,
        "only the underlined run must emit an underline path"
    );
    let ul_start_x = underlines[0]
        .segments
        .first()
        .and_then(|s| s.points.first())
        .map(|pt| pt[0])
        .expect("underline start x");
    assert!(
        (ul_start_x - visible[1].tx).abs() < 1.0,
        "underline must start at Blue run tx={}, got {}",
        visible[1].tx,
        ul_start_x
    );
    assert_eq!(
        underlines[0].stroke_color.as_deref().map(str::to_lowercase),
        Some("#0000ff".to_string())
    );
}

#[test]
fn content_parser_preserves_bezier_curves_subpaths_line_styles_and_evenodd() {
    use pdf_viewer_standalone::infrastructure::pdf::models::RenderObject;

    let mut doc = build_test_doc();
    let page_id = *doc.get_pages().get(&1).expect("page 1");
    let stream_bytes = b"\
3 w 1 J 2 j 5 M\n\
10 10 m 20 30 40 30 50 10 c 60 20 70 10 v 80 0 90 10 y\n\
100 100 m 120 100 l 120 120 l B*\n\
";
    let content_id = doc.add_object(Object::Stream(Stream::new(
        Dictionary::new(),
        stream_bytes.to_vec(),
    )));
    if let Ok(Object::Dictionary(ref mut dict)) = doc.get_object_mut(page_id) {
        dict.set("Contents", Object::Reference(content_id));
    }

    let (_, objects) = parse_page_content_for_test(&doc, 1);
    let paths: Vec<_> = objects
        .iter()
        .filter_map(|obj| match obj {
            RenderObject::Path(p) => Some(p),
            _ => None,
        })
        .collect();
    assert_eq!(paths.len(), 1, "expected 1 path object, got {}", paths.len());
    let p = paths[0];
    assert!(
        (p.stroke_width - 3.0).abs() < 0.01,
        "integer '3 w' must be parsed, got {}",
        p.stroke_width
    );
    assert_eq!(p.line_cap, 1, "1 J must propagate to NativePathModel.line_cap");
    assert_eq!(
        p.line_join, 2,
        "2 j must propagate to NativePathModel.line_join"
    );
    assert!(
        (p.miter_limit - 5.0).abs() < 0.01,
        "integer '5 M' must propagate to NativePathModel.miter_limit, got {}",
        p.miter_limit
    );
    assert!(p.even_odd, "B* must propagate NativePathModel.even_odd = true");
    let bezier_count = p.segments.iter().filter(|s| s.command == "bezier").count();
    assert_eq!(
        bezier_count, 3,
        "c, v, y must emit 3 bezier segments, got: {:?}",
        p.segments
    );
    let move_count = p.segments.iter().filter(|s| s.command == "move").count();
    assert_eq!(
        move_count, 2,
        "compound path must keep 2 'move' subpaths, got: {:?}",
        p.segments
    );
}

#[test]
fn content_parser_preserves_line_dash_array_and_phase() {
    use pdf_viewer_standalone::infrastructure::pdf::models::RenderObject;

    let mut doc = build_test_doc();
    let page_id = *doc.get_pages().get(&1).expect("page 1");
    let stream_bytes = b"[4 2] 1.5 d\n0 0 m 50 0 l S\n";
    let content_id = doc.add_object(Object::Stream(Stream::new(
        Dictionary::new(),
        stream_bytes.to_vec(),
    )));
    if let Ok(Object::Dictionary(ref mut dict)) = doc.get_object_mut(page_id) {
        dict.set("Contents", Object::Reference(content_id));
    }

    let (_, objects) = parse_page_content_for_test(&doc, 1);
    let paths: Vec<_> = objects
        .iter()
        .filter_map(|obj| match obj {
            RenderObject::Path(p) => Some(p),
            _ => None,
        })
        .collect();
    assert_eq!(paths.len(), 1, "expected 1 path object, got {}", paths.len());
    let p = paths[0];
    assert_eq!(p.dash_array, vec![4.0_f32, 2.0_f32]);
    assert!(
        (p.dash_phase - 1.5).abs() < 0.01,
        "dash phase must be 1.5, got {}",
        p.dash_phase
    );
}

#[test]
fn content_parser_applies_w_clip_path_and_restores_on_q() {
    use pdf_viewer_standalone::infrastructure::pdf::models::RenderObject;

    let mut doc = build_test_doc();
    let page_id = *doc.get_pages().get(&1).expect("page 1");
    let stream_bytes = b"\
q 10 10 50 50 re W* n 0 0 100 100 re f Q\n\
0 0 100 100 re f\n\
";
    let content_id = doc.add_object(Object::Stream(Stream::new(
        Dictionary::new(),
        stream_bytes.to_vec(),
    )));
    if let Ok(Object::Dictionary(ref mut dict)) = doc.get_object_mut(page_id) {
        dict.set("Contents", Object::Reference(content_id));
    }

    let (_, objects) = parse_page_content_for_test(&doc, 1);
    let paths: Vec<_> = objects
        .iter()
        .filter_map(|obj| match obj {
            RenderObject::Path(p) => Some(p),
            _ => None,
        })
        .collect();
    assert_eq!(paths.len(), 2, "expected 2 filled paths, got {}", paths.len());
    assert_eq!(
        paths[0].clip_paths.len(),
        1,
        "first path inside q..Q must carry the W* clip path"
    );
    assert!(
        paths[0].clip_paths[0].even_odd,
        "W* must set clip_path.even_odd = true"
    );
    assert!(
        paths[1].clip_paths.is_empty(),
        "second path after Q must have restored empty clip stack"
    );
}

#[test]
fn table_reflow_patch_emits_grid_lines_and_roundtrips_through_content_parser() {
    use pdf_viewer_standalone::infrastructure::pdf::models::{RenderObject, TableReflowPatch};
    use pdf_viewer_standalone::infrastructure::pdf::pdf_write::emit_table_reflow_lines;

    let mut doc = build_test_doc();
    let page_id = *doc.get_pages().get(&1).expect("page 1");
    let patch = TableReflowPatch {
        page_index: 0,
        table_id: "table_p0_0".into(),
        op: "insertRow".into(),
        at_index: 1,
        count: 1,
        delta_y: 24.0,
        delta_x: 0.0,
        added_lines: vec![[50.0, 680.0, 250.0, 680.0]],
    };
    let mut ops = Vec::new();
    emit_table_reflow_lines(&mut ops, &patch.added_lines);
    let content_bytes = lopdf::content::Content { operations: ops }
        .encode()
        .expect("encode table reflow ops");
    let content_id = doc.add_object(Object::Stream(Stream::new(
        Dictionary::new(),
        content_bytes,
    )));
    if let Ok(Object::Dictionary(ref mut dict)) = doc.get_object_mut(page_id) {
        dict.set("Contents", Object::Reference(content_id));
    }

    let (_, objects) = parse_page_content_for_test(&doc, 1);
    let paths: Vec<_> = objects
        .iter()
        .filter_map(|obj| match obj {
            RenderObject::Path(p) => Some(p),
            _ => None,
        })
        .collect();
    assert_eq!(paths.len(), 1, "expected 1 emitted table grid line");
    assert!(paths[0].stroke);
}

#[test]
fn content_parser_clears_pending_clip_on_empty_paint_op() {
    use pdf_viewer_standalone::infrastructure::pdf::models::RenderObject;

    let mut doc = build_test_doc();
    let page_id = *doc.get_pages().get(&1).expect("page 1");
    // W f on an empty path must clear pending_clip so the subsequent rect is NOT turned into a clip!
    let stream_bytes = b"W f\n10 10 40 40 re f\n50 50 40 40 re f\n";
    let content_id = doc.add_object(Object::Stream(Stream::new(
        Dictionary::new(),
        stream_bytes.to_vec(),
    )));
    if let Ok(Object::Dictionary(ref mut dict)) = doc.get_object_mut(page_id) {
        dict.set("Contents", Object::Reference(content_id));
    }

    let (_, objects) = parse_page_content_for_test(&doc, 1);
    let paths: Vec<_> = objects
        .iter()
        .filter_map(|obj| match obj {
            RenderObject::Path(p) => Some(p),
            _ => None,
        })
        .collect();
    assert_eq!(paths.len(), 2);
    assert!(
        paths[1].clip_paths.is_empty(),
        "empty 'W f' must not leak pending_clip onto subsequent paths"
    );
}

#[test]
fn content_parser_rejects_negative_dash_entry_preserving_prior_dash() {
    use pdf_viewer_standalone::infrastructure::pdf::models::RenderObject;

    let mut doc = build_test_doc();
    let page_id = *doc.get_pages().get(&1).expect("page 1");
    let stream_bytes = b"[4 2] 1.0 d\n[4 -2 6 2] 0.5 d\n0 0 m 50 0 l S\n";
    let content_id = doc.add_object(Object::Stream(Stream::new(
        Dictionary::new(),
        stream_bytes.to_vec(),
    )));
    if let Ok(Object::Dictionary(ref mut dict)) = doc.get_object_mut(page_id) {
        dict.set("Contents", Object::Reference(content_id));
    }

    let (_, objects) = parse_page_content_for_test(&doc, 1);
    let paths: Vec<_> = objects
        .iter()
        .filter_map(|obj| match obj {
            RenderObject::Path(p) => Some(p),
            _ => None,
        })
        .collect();
    assert_eq!(paths.len(), 1);
    assert_eq!(
        paths[0].dash_array,
        vec![4.0_f32, 2.0_f32],
        "negative dash entry must reject malformed array instead of shifting dash/gap parity"
    );
}

#[test]
fn content_parser_resets_current_point_on_h_close() {
    use pdf_viewer_standalone::infrastructure::pdf::models::RenderObject;

    let mut doc = build_test_doc();
    let page_id = *doc.get_pages().get(&1).expect("page 1");
    // Subpath starts at (10, 20), goes to (50, 20), closes back to (10, 20) via `h`,
    // then `v` uses current_point (10, 20) as its first control point!
    let stream_bytes = b"10 20 m 50 20 l h 30 40 60 80 v S\n";
    let content_id = doc.add_object(Object::Stream(Stream::new(
        Dictionary::new(),
        stream_bytes.to_vec(),
    )));
    if let Ok(Object::Dictionary(ref mut dict)) = doc.get_object_mut(page_id) {
        dict.set("Contents", Object::Reference(content_id));
    }

    let (_, objects) = parse_page_content_for_test(&doc, 1);
    let paths: Vec<_> = objects
        .iter()
        .filter_map(|obj| match obj {
            RenderObject::Path(p) => Some(p),
            _ => None,
        })
        .collect();
    assert_eq!(paths.len(), 1);
    let bezier = paths[0]
        .segments
        .iter()
        .find(|s| s.command == "bezier")
        .expect("expected bezier segment from v");
    assert!(
        (bezier.points[0][0] - 10.0).abs() < 0.1,
        "after h, v control point 1 X must be subpath start 10.0, got {}",
        bezier.points[0][0]
    );
}

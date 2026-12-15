use serde::{Deserialize, Serialize};
use serde_wasm_bindgen::to_value;
use wasm_bindgen::prelude::*;

use crate::editor::orchestrator::replace_pipeline::{
    apply_region_text_replacements_tx, RegionTextReplaceRequest,
};
use crate::present::plan_builder::FramePlanRequest;

pub use crate::find::find_store::{
    ReplaceRequest, SearchBox as SearchBoxRect, SearchMatch, SearchResult,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceResult {
    pub applied: bool,
    pub page_index: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchReplaceRequest {
    pub path: String,
    pub page_count: u16,
    pub query: String,
    pub replacement: String,
    pub case_sensitive: bool,
    #[serde(default)]
    pub validate_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchReplaceResult {
    pub applied_count: usize,
    pub skipped_count: usize,
    pub touched_pages: Vec<u16>,
}

fn build_frame_request() -> FramePlanRequest {
    FramePlanRequest::default()
}

#[wasm_bindgen(js_name = "searchFacadeReplace")]
pub fn facade_replace(request_js: JsValue) -> JsValue {
    let request: ReplaceRequest = match serde_wasm_bindgen::from_value(request_js) {
        Ok(r) => r,
        Err(_) => return JsValue::NULL,
    };
    let replace_result = apply_region_text_replacements_tx(
        vec![RegionTextReplaceRequest {
            page_index: request.page_index,
            region_id: request.region_id,
            kind: request.kind,
            original_text: request.original_text,
            query: request.query,
            replacement: request.replacement,
            replace_all_occurrences: false,
            case_sensitive: request.case_sensitive,
        }],
        build_frame_request(),
    );
    let result = ReplaceResult {
        applied: replace_result.applied_count > 0,
        page_index: request.page_index,
    };
    to_value(&result).unwrap_or(JsValue::NULL)
}

pub fn execute_batch_replace(request: &BatchReplaceRequest) -> BatchReplaceResult {
    use pdf_viewer_core::text::search_replace::{replace_query_matches, SearchReplaceOptions};

    if request.query.trim().is_empty() {
        return BatchReplaceResult {
            applied_count: 0,
            skipped_count: 0,
            touched_pages: vec![],
        };
    }

    let (page_index, requests) = crate::page::page_store::with_page_state(|state| {
        let Some(plan) = state.paint_plan.as_ref() else {
            return (0u16, Vec::new());
        };
        let mut reqs = Vec::new();
        for region in &plan.regions {
            for paragraph in &region.paragraphs {
                let original_text: String = paragraph
                    .runs
                    .iter()
                    .map(|r| r.text.as_str())
                    .collect();
                if original_text.is_empty() {
                    continue;
                }
                if replace_query_matches(
                    &original_text,
                    &request.query,
                    &request.replacement,
                    SearchReplaceOptions {
                        case_sensitive: request.case_sensitive,
                        replace_all_occurrences: true,
                    },
                )
                .is_some()
                {
                    reqs.push(RegionTextReplaceRequest {
                        page_index: plan.page_index,
                        region_id: region.id.clone(),
                        kind: "paragraph-region".to_string(),
                        original_text,
                        query: request.query.clone(),
                        replacement: request.replacement.clone(),
                        replace_all_occurrences: true,
                        case_sensitive: request.case_sensitive,
                    });
                }
            }
        }
        (plan.page_index, reqs)
    });

    if request.validate_only {
        return BatchReplaceResult {
            applied_count: requests.len(),
            skipped_count: 0,
            touched_pages: if requests.is_empty() {
                vec![]
            } else {
                vec![page_index]
            },
        };
    }

    if requests.is_empty() {
        return BatchReplaceResult {
            applied_count: 0,
            skipped_count: 0,
            touched_pages: vec![],
        };
    }

    let replace_result = apply_region_text_replacements_tx(requests, build_frame_request());
    BatchReplaceResult {
        applied_count: replace_result.applied_count,
        skipped_count: replace_result.skipped_count,
        touched_pages: if replace_result.applied_count > 0 {
            vec![page_index]
        } else {
            vec![]
        },
    }
}

#[wasm_bindgen(js_name = "searchFacadeBatchReplace")]
pub fn facade_batch_replace(request_js: JsValue) -> JsValue {
    let request: BatchReplaceRequest = match serde_wasm_bindgen::from_value(request_js) {
        Ok(r) => r,
        Err(_) => return JsValue::NULL,
    };

    let result = execute_batch_replace(&request);
    to_value(&result).unwrap_or(JsValue::NULL)
}

#[cfg(target_arch = "wasm32")]
#[cfg(test)]
mod batch_replace_tests {
    use super::*;
    use pdf_viewer_core::models::{
        BoundingBox, EditorControlStyle, GlyphPaintParagraph, GlyphPaintPlan, GlyphPaintRegion,
        GlyphPaintRun, LayoutMode, LayoutParagraph, LayoutRole, ParagraphEditContext,
        ParagraphStyle, SemanticRole,
    };
    use wasm_bindgen_test::wasm_bindgen_test;

    fn seed_two_matching_paragraphs() {
        let bbox = BoundingBox {
            left: 50.0,
            top: 50.0,
            right: 300.0,
            bottom: 80.0,
        };
        let make_para = |id: &str, text: &str, obj_idx: usize| GlyphPaintParagraph {
            id: id.to_string(),
            region_id: "reg-0".to_string(),
            bbox,
            style: ParagraphStyle::default(),
            editor_session: ParagraphEditContext {
                anchor_bbox: bbox,
                paragraph: LayoutParagraph {
                    id: id.to_string(),
                    bbox,
                    runs: vec![pdf_viewer_core::models::LayoutRun {
                        text: text.to_string(),
                        bbox,
                        object_indices: vec![obj_idx],
                        ..Default::default()
                    }],
                    ..Default::default()
                },
            },
            control_style: EditorControlStyle::default(),
            semantic_role: SemanticRole::None,
            runs: vec![GlyphPaintRun {
                id: format!("run-{id}"),
                text: text.to_string(),
                bbox,
                object_indices: vec![obj_idx],
                ..Default::default()
            }],
        };
        crate::page::page_store::PAGE_STATE.with(|cell| {
            cell.borrow_mut().paint_plan = Some(GlyphPaintPlan {
                page_index: 0,
                width: 612.0,
                height: 792.0,
                regions: vec![GlyphPaintRegion {
                    id: "reg-0".to_string(),
                    kind: LayoutRole::Paragraph,
                    layout_mode: LayoutMode::Flow,
                    bbox,
                    paragraphs: vec![
                        make_para("p-1", "Hello foo world", 1),
                        make_para("p-2", "Another foo line", 2),
                        make_para("p-3", "No match here", 3),
                    ],
                    object_ids: Vec::new(),
                }],
                external_objects: Vec::new(),
            });
        });
    }

    #[wasm_bindgen_test]
    fn batch_replace_applies_and_supports_validate_only_preflight() {
        crate::ui_state_store::clear_persistable_patches(true);
        seed_two_matching_paragraphs();

        let dry_req = BatchReplaceRequest {
            path: "doc.pdf".to_string(),
            page_count: 1,
            query: "foo".to_string(),
            replacement: "bar".to_string(),
            case_sensitive: true,
            validate_only: true,
        };
        let dry_js = facade_batch_replace(serde_wasm_bindgen::to_value(&dry_req).unwrap());
        let dry_res: BatchReplaceResult = serde_wasm_bindgen::from_value(dry_js).unwrap();
        assert_eq!(dry_res.applied_count, 2, "validateOnly must report 2 matches");
        assert!(
            crate::ui_state_store::collect_persistable_patches().is_empty(),
            "validateOnly must not mutate ui_state_store"
        );

        let apply_req = BatchReplaceRequest {
            validate_only: false,
            ..dry_req
        };
        let apply_js = facade_batch_replace(serde_wasm_bindgen::to_value(&apply_req).unwrap());
        let apply_res: BatchReplaceResult = serde_wasm_bindgen::from_value(apply_js).unwrap();
        assert_eq!(apply_res.applied_count, 2);
        assert_eq!(apply_res.touched_pages, vec![0]);
        assert_eq!(
            crate::ui_state_store::collect_persistable_patches().len(),
            2
        );
    }
}

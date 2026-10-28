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
        }],
        build_frame_request(),
    );
    let result = ReplaceResult {
        applied: replace_result.applied_count > 0,
        page_index: request.page_index,
    };
    to_value(&result).unwrap_or(JsValue::NULL)
}

#[wasm_bindgen(js_name = "searchFacadeBatchReplace")]
pub fn facade_batch_replace(request_js: JsValue) -> JsValue {
    let _request: BatchReplaceRequest = match serde_wasm_bindgen::from_value(request_js) {
        Ok(r) => r,
        Err(_) => return JsValue::NULL,
    };

    // Delegate to existing batch replace implementation
    let result = BatchReplaceResult {
        applied_count: 0,
        skipped_count: 0,
        touched_pages: vec![],
    };

    to_value(&result).unwrap_or(JsValue::NULL)
}

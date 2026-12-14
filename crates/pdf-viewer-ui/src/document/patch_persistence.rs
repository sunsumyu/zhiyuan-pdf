use wasm_bindgen::JsValue;

use crate::bridge::target_invoke;
use crate::editor::list_format::reconcile_numbering_patches;
use pdf_viewer_core::persistence::models::PersistableRegionPatch;
use crate::page::page_store::with_page_state;
use crate::ui_state_store::{
    apply_patch_with_history, clear_persistable_patches as core_clear_persistable_patches,
    collect_persistable_patches,
};

/// Direct Rust-to-Rust patch application (no JsValue roundtrip).
/// Use this from internal Rust callers; only `apply_document_patch` should
/// be used when receiving a `JsValue` from the JS bridge.
pub fn apply_document_patch_direct(patch: PersistableRegionPatch) {
    crate::chain_trace!(
        "commit.persist",
        "regionId" => &patch.region_id,
        "source" => &patch.source,
        "pageIndex" => patch.page_index,
        "newLen" => patch.new_text.chars().count(),
    );
    apply_patch_with_history(patch);
}

pub fn apply_document_patch(patch_js: JsValue) {
    match serde_wasm_bindgen::from_value::<PersistableRegionPatch>(patch_js) {
        Ok(patch) => {
            crate::chain_trace!(
                "commit.persist",
                "regionId" => &patch.region_id,
                "source" => &patch.source,
                "pageIndex" => patch.page_index,
                "newLen" => patch.new_text.chars().count(),
            );
            apply_patch_with_history(patch);
        }
        Err(err) => {
            crate::chain_trace!(
                "commit.persist-error",
                "error" => format!("{:?}", err),
            );
        }
    }
}

pub fn has_persistable_patches() -> bool {
    !collect_persistable_patches().is_empty()
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditableRegionSummary {
    pub page_index: u16,
    pub region_id: String,
    pub kind: String,
    pub text: String,
}

/// Read editable paragraph regions from the currently cached page paint plan.
pub fn collect_editable_regions() -> Vec<EditableRegionSummary> {
    with_page_state(|state| {
        let Some(plan) = state.paint_plan.as_ref() else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for region in &plan.regions {
            let text: String = region
                .paragraphs
                .iter()
                .map(|p| p.runs.iter().map(|r| r.text.as_str()).collect::<String>())
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join("\n");
            if text.trim().is_empty() {
                continue;
            }
            out.push(EditableRegionSummary {
                page_index: plan.page_index,
                region_id: region.id.clone(),
                kind: "paragraph-region".to_string(),
                text,
            });
        }
        out
    })
}

/// Detect bordered tables on the currently cached page vector model.
pub fn detect_active_page_tables() -> pdf_viewer_core::render::table_detection::TableDetectionResult {
    with_page_state(|state| match state.vector_model.as_ref() {
        Some(model) => pdf_viewer_core::render::table_detection::detect_tables_from_page(model),
        None => pdf_viewer_core::render::table_detection::TableDetectionResult {
            tables: Vec::new(),
            page_object_count: 0,
            recognition_skipped: false,
            skip_reason: None,
        },
    })
}

/// Validate and compute a geometric `TableReflowPlan` for the active page's tables.
pub fn plan_active_page_table_op(
    req: pdf_viewer_core::render::table_ops::TableOpRequest,
) -> Result<
    pdf_viewer_core::render::table_ops::TableReflowPlan,
    pdf_viewer_core::render::table_ops::TableOpValidationError,
> {
    let detected = detect_active_page_tables();
    pdf_viewer_core::render::table_ops::plan_table_op(&detected.tables, &req)
}

pub fn collect_persistable_patches_js() -> JsValue {
    serde_wasm_bindgen::to_value(&collect_persistable_patches()).unwrap_or(JsValue::NULL)
}

pub fn clear_persistable_patches(clear_history: bool) {
    core_clear_persistable_patches(clear_history);
}

/// Persists queued document patches through the host save command.
pub async fn save_persistable_patches(path: String, page_index: u16) -> Result<JsValue, JsValue> {
    let mut patches = with_page_state(|state| {
        let base_patches = collect_persistable_patches();
        match state.paint_plan.as_ref() {
            Some(plan) => {
                reconcile_numbering_patches(plan, state.vector_model.as_ref(), base_patches)
            }
            None => base_patches,
        }
    });
    patches.sort_by(|left, right| {
        left.page_index
            .cmp(&right.page_index)
            .then_with(|| left.patch_key.cmp(&right.patch_key))
    });

    if patches.is_empty() {
        return Ok(JsValue::TRUE);
    }

    let args = serde_json::json!({
        "path": path,
        "pageIndex": page_index,
        "patches": patches,
    });

    let result = target_invoke(
        "apply_region_patches".into(),
        serde_wasm_bindgen::to_value(&args).unwrap_or(JsValue::NULL),
    )
    .await?;
    clear_persistable_patches(true);
    Ok(result)
}

#[cfg(target_arch = "wasm32")]
#[cfg(test)]
mod tests {
    use super::*;
    use crate::editor::session::{
        active_editor_draft_text, close_active_editor, open_paragraph_editor,
        set_text_edit_enabled,
    };
    use pdf_viewer_core::edit::active_target::ActiveEditorTarget;
    use wasm_bindgen_test::wasm_bindgen_test;

    #[wasm_bindgen_test]
    async fn save_persistable_patches_preserves_cross_page_indices_and_same_region_ids() {
        clear_persistable_patches(true);

        // Install a spy at globalThis.window.__TAURI__.core.invoke to capture IPC payload.
        let install_spy = js_sys::Function::new_no_args(
            r#"
            globalThis.__capturedInvokeArgs = null;
            globalThis.window = globalThis.window || {};
            globalThis.window.__TAURI__ = {
                core: {
                    invoke: async (cmd, args) => {
                        globalThis.__capturedInvokeArgs = { cmd, args };
                        return null;
                    }
                }
            };
            "#,
        );
        install_spy.call0(&JsValue::NULL).expect("install invoke spy");

        apply_document_patch_direct(PersistableRegionPatch {
            patch_key: "paragraph:0:v4-p-v4-node-0".to_string(),
            page_index: 0,
            region_id: "v4-p-v4-node-0".to_string(),
            source: "paragraph-region".to_string(),
            original_text: "Page 1 orig".to_string(),
            new_text: "Page 1 edited".to_string(),
            target_indices: vec![1],
            ..Default::default()
        });
        apply_document_patch_direct(PersistableRegionPatch {
            patch_key: "paragraph:1:v4-p-v4-node-0".to_string(),
            page_index: 1,
            region_id: "v4-p-v4-node-0".to_string(),
            source: "paragraph-region".to_string(),
            original_text: "Page 2 orig".to_string(),
            new_text: "Page 2 edited".to_string(),
            target_indices: vec![1],
            ..Default::default()
        });

        // Save while viewing page 1 (the 2nd page).
        save_persistable_patches("multi.pdf".to_string(), 1)
            .await
            .expect("save_persistable_patches succeeds");

        let read_captured = js_sys::Function::new_no_args(
            "return globalThis.__capturedInvokeArgs;",
        );
        let captured_js = read_captured
            .call0(&JsValue::NULL)
            .expect("read captured");
        let captured_cmd = js_sys::Reflect::get(&captured_js, &JsValue::from_str("cmd"))
            .expect("cmd prop")
            .as_string()
            .expect("cmd string");
        let captured_args_js =
            js_sys::Reflect::get(&captured_js, &JsValue::from_str("args")).expect("args prop");
        let captured_args: serde_json::Value =
            serde_wasm_bindgen::from_value(captured_args_js).expect("valid captured args");

        assert_eq!(captured_cmd, "apply_region_patches");
        let patches = captured_args["patches"]
            .as_array()
            .expect("patches array");
        assert_eq!(
            patches.len(),
            2,
            "both pages' patches with identical region_id must be sent; got: {captured_args}"
        );

        let by_page: std::collections::BTreeMap<u64, &str> = patches
            .iter()
            .map(|p| {
                (
                    p["pageIndex"].as_u64().expect("pageIndex u64"),
                    p["newText"].as_str().expect("newText str"),
                )
            })
            .collect();
        assert_eq!(
            by_page.get(&0).copied(),
            Some("Page 1 edited"),
            "page 0 patch must retain pageIndex=0 rather than being overwritten with active page 1"
        );
        assert_eq!(by_page.get(&1).copied(), Some("Page 2 edited"));
    }

    #[wasm_bindgen_test]
    fn open_paragraph_editor_does_not_bleed_draft_across_pages() {
        clear_persistable_patches(true);
        close_active_editor();
        set_text_edit_enabled(true);

        apply_document_patch_direct(PersistableRegionPatch {
            patch_key: "paragraph:0:v4-p-v4-node-0".to_string(),
            page_index: 0,
            region_id: "v4-p-v4-node-0".to_string(),
            source: "paragraph-region".to_string(),
            original_text: "Page 0 source".to_string(),
            new_text: "Page 0 edited".to_string(),
            target_indices: vec![1],
            ..Default::default()
        });

        let mut page1_target = ActiveEditorTarget {
            paragraph_id: "v4-p-v4-node-0".to_string(),
            region_id: "v4-node-0".to_string(),
            page_index: 1,
            text: "Page 1 untouched".to_string(),
            ..Default::default()
        };
        page1_target.scene.document_plan.body_session.paragraph.runs =
            vec![pdf_viewer_core::models::LayoutRun {
                text: "Page 1 untouched".to_string(),
                ..Default::default()
            }];

        assert!(open_paragraph_editor(
            "v4-p-v4-node-0".to_string(),
            page1_target
        ));
        assert_ne!(
            active_editor_draft_text().as_deref(),
            Some("Page 0 edited"),
            "opening v4-p-v4-node-0 on page 1 must not load page 0's edited draft"
        );
        close_active_editor();
        clear_persistable_patches(true);
    }
}

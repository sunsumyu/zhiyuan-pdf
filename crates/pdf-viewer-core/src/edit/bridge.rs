use crate::edit::active_target::ActiveEditorTarget;
use crate::edit::document_plan::collect_editor_document_target_plans;
use crate::edit::edit_target::edit_target_base_paragraph_id;
use crate::edit::paragraph_scene::build_paragraph_editor_scene_for_target;
use crate::edit::paragraph_scene::ParagraphEditorScene;
use crate::edit::replacement_snapshot::build_edit_replacement_snapshot;
use crate::edit::source_identity::collect_object_indices_from_runs;
use crate::models::{GlyphPaintParagraph, GlyphPaintPlan, VectorPageModel};
use crate::persistence::models::PersistableRegionPatch;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ParagraphInteractionTarget {
    pub paragraph_id: String,
    pub region_id: String,
    pub page_index: u16,
    pub text: String,
    #[serde(default)]
    pub target_indices: Vec<usize>,
    pub bbox: crate::models::BoundingBox,
    pub font_family: String,
    pub font_size: f32,
    pub font_weight: String,
    pub font_style: String,
    pub color: String,
    #[serde(default)]
    pub text_decoration: String,
}

pub fn collect_paragraph_interaction_targets(
    plan: &GlyphPaintPlan,
    vector_model: Option<&VectorPageModel>,
) -> Vec<ParagraphInteractionTarget> {
    let mut targets = Vec::new();
    for region in &plan.regions {
        for paragraph in &region.paragraphs {
            let control_style = &paragraph.control_style;

            for document_plan in collect_editor_document_target_plans(paragraph, vector_model) {
                let target_indices =
                    resolve_target_indices_from_runs(&document_plan.original_runs, vector_model);
                targets.push(ParagraphInteractionTarget {
                    paragraph_id: document_plan.target_id.clone(),
                    region_id: paragraph.region_id.clone(),
                    page_index: plan.page_index,
                    text: document_plan.source_body_text().to_string(),
                    target_indices,
                    bbox: document_plan.shell_bbox,
                    font_family: control_style.font_family.clone(),
                    font_size: control_style.font_size.max(1.0),
                    font_weight: control_style.font_weight.clone(),
                    font_style: control_style.font_style.clone(),
                    color: control_style.color.clone(),
                    text_decoration: control_style.text_decoration.clone(),
                });
            }
        }
    }
    targets
}

pub fn build_paragraph_patch(
    plan: &GlyphPaintPlan,
    vector_model: Option<&VectorPageModel>,
    paragraph_id: &str,
    new_text: String,
) -> Option<PersistableRegionPatch> {
    build_paragraph_patch_with_runs(plan, vector_model, paragraph_id, new_text, None)
}

pub fn build_paragraph_patch_with_runs(
    plan: &GlyphPaintPlan,
    vector_model: Option<&VectorPageModel>,
    paragraph_id: &str,
    new_text: String,
    new_runs: Option<Vec<crate::models::LayoutRun>>,
) -> Option<PersistableRegionPatch> {
    let base_paragraph_id = edit_target_base_paragraph_id(paragraph_id);
    for region in &plan.regions {
        for paragraph in &region.paragraphs {
            if paragraph.id != base_paragraph_id {
                continue;
            }
            let scene = build_paragraph_editor_scene_for_target(
                paragraph,
                vector_model,
                paragraph_id,
                None,
            )?;
            let replacement_target = active_editor_target_from_scene(plan, paragraph, &scene);
            let original_text = scene.document_plan.source_body_text().to_string();
            let is_list_item = scene.marker.is_some();
            let full_target_indices = if let Some(marker) = scene.marker.as_ref() {
                let mut target_indices = marker
                    .runs
                    .iter()
                    .flat_map(|run| run.object_indices.iter().copied())
                    .collect::<BTreeSet<_>>();
                target_indices.extend(resolve_target_indices_from_runs(
                    &scene.original_runs,
                    vector_model,
                ));
                target_indices.into_iter().collect::<Vec<_>>()
            } else {
                Vec::new()
            };
            let marker_text = scene.marker.as_ref().map(|marker| marker.text.clone());
            let snapshot = build_edit_replacement_snapshot(
                replacement_target,
                if is_list_item {
                    "list-item"
                } else {
                    "paragraph"
                },
                new_text.clone(),
                marker_text.clone(),
                None,
            );
            return Some(PersistableRegionPatch {
                patch_key: format!(
                    "{}:{}:{}",
                    if is_list_item {
                        "list-item"
                    } else {
                        "paragraph"
                    },
                    plan.page_index,
                    scene.target_id
                ),
                region_id: scene.target_id.clone(),
                page_index: plan.page_index,
                original_text,
                new_text,
                new_runs,
                source: if is_list_item {
                    "list-item-region".into()
                } else {
                    "paragraph-region".into()
                },
                marker_text,
                new_marker_text: None,
                snapshot: Some(snapshot),
                kind: Some(if is_list_item {
                    "list-item".into()
                } else {
                    "paragraph".into()
                }),
                pair_id: None,
                group_id: None,
                field_kind: None,
                field_name: None,
                original_value_text: None,
                new_value_text: None,
                target_indices: resolve_target_indices_from_runs(
                    &scene.original_runs,
                    vector_model,
                ),
                full_target_indices,
                displacement_y: None,
                wrap_width: Some(
                    scene
                        .body_session
                        .paragraph
                        .wrap_width
                        .max(scene.shell_bbox.right - scene.shell_bbox.left),
                ),
                align: Some(paragraph.style.align),
                line_height: Some(paragraph.style.line_height.max(1.0)),
                char_spacing: 0.0,
                horizontal_scaling: 100.0,
            });
        }
    }
    None
}

fn active_editor_target_from_scene(
    plan: &GlyphPaintPlan,
    paragraph: &GlyphPaintParagraph,
    scene: &ParagraphEditorScene,
) -> ActiveEditorTarget {
    ActiveEditorTarget {
        paragraph_id: scene.target_id.clone(),
        region_id: paragraph.region_id.clone(),
        page_index: plan.page_index,
        text: scene.document_plan.source_body_text().to_string(),
        bbox_left: scene.shell_bbox.left,
        bbox_top: scene.shell_bbox.top,
        bbox_right: scene.shell_bbox.right,
        bbox_bottom: scene.shell_bbox.bottom,
        font_family: paragraph.control_style.font_family.clone(),
        font_size: paragraph.control_style.font_size.max(1.0),
        font_weight: paragraph.control_style.font_weight.clone(),
        font_style: paragraph.control_style.font_style.clone(),
        color: paragraph.control_style.color.clone(),
        text_decoration: paragraph.control_style.text_decoration.clone(),
        initial_caret_index: scene.document_plan.body_initial_caret,
        editor_session: scene.body_session.clone(),
        scene: scene.clone(),
    }
}

pub fn build_active_editor_target(
    plan: &GlyphPaintPlan,
    vector_model: Option<&VectorPageModel>,
    paragraph_id: &str,
    click_page_x: f32,
    click_page_y: f32,
) -> Option<ActiveEditorTarget> {
    let base_paragraph_id = edit_target_base_paragraph_id(paragraph_id);
    for region in &plan.regions {
        for paragraph in &region.paragraphs {
            if paragraph.id != base_paragraph_id {
                continue;
            }
            let scene = build_paragraph_editor_scene_for_target(
                paragraph,
                vector_model,
                paragraph_id,
                Some((click_page_x, click_page_y)),
            )?;
            return Some(ActiveEditorTarget {
                paragraph_id: scene.target_id.clone(),
                region_id: paragraph.region_id.clone(),
                page_index: plan.page_index,
                text: scene.document_plan.source_body_text().to_string(),
                bbox_left: scene.shell_bbox.left,
                bbox_top: scene.shell_bbox.top,
                bbox_right: scene.shell_bbox.right,
                bbox_bottom: scene.shell_bbox.bottom,
                font_family: paragraph.control_style.font_family.clone(),
                font_size: paragraph.control_style.font_size.max(1.0),
                font_weight: paragraph.control_style.font_weight.clone(),
                font_style: paragraph.control_style.font_style.clone(),
                color: paragraph.control_style.color.clone(),
                text_decoration: paragraph.control_style.text_decoration.clone(),
                initial_caret_index: scene.document_plan.body_initial_caret,
                editor_session: scene.body_session.clone(),
                scene,
            });
        }
    }
    None
}

pub fn build_paragraph_render_target(
    plan: &GlyphPaintPlan,
    vector_model: Option<&VectorPageModel>,
    paragraph_id: &str,
) -> Option<ActiveEditorTarget> {
    let base_paragraph_id = edit_target_base_paragraph_id(paragraph_id);
    for region in &plan.regions {
        for paragraph in &region.paragraphs {
            if paragraph.id != base_paragraph_id {
                continue;
            }
            let scene = build_paragraph_editor_scene_for_target(
                paragraph,
                vector_model,
                paragraph_id,
                None,
            )?;
            return Some(ActiveEditorTarget {
                paragraph_id: scene.target_id.clone(),
                region_id: paragraph.region_id.clone(),
                page_index: plan.page_index,
                text: scene.document_plan.source_body_text().to_string(),
                bbox_left: scene.shell_bbox.left,
                bbox_top: scene.shell_bbox.top,
                bbox_right: scene.shell_bbox.right,
                bbox_bottom: scene.shell_bbox.bottom,
                font_family: paragraph.control_style.font_family.clone(),
                font_size: paragraph.control_style.font_size.max(1.0),
                font_weight: paragraph.control_style.font_weight.clone(),
                font_style: paragraph.control_style.font_style.clone(),
                color: paragraph.control_style.color.clone(),
                text_decoration: paragraph.control_style.text_decoration.clone(),
                initial_caret_index: scene.document_plan.body_initial_caret,
                editor_session: scene.body_session.clone(),
                scene,
            });
        }
    }
    None
}

pub fn resolve_paragraph_shell_bbox(
    plan: &GlyphPaintPlan,
    paragraph_id: &str,
) -> Option<crate::models::BoundingBox> {
    let base_paragraph_id = edit_target_base_paragraph_id(paragraph_id);
    for region in &plan.regions {
        for paragraph in &region.paragraphs {
            if paragraph.id != base_paragraph_id {
                continue;
            }
            let scene =
                build_paragraph_editor_scene_for_target(paragraph, None, paragraph_id, None)?;
            return Some(scene.shell_bbox);
        }
    }
    None
}

fn resolve_target_indices_from_runs(
    runs: &[crate::models::GlyphPaintRun],
    vector_model: Option<&VectorPageModel>,
) -> Vec<usize> {
    collect_object_indices_from_runs(runs, vector_model)
}

pub fn validate_import_patches_against_plan(
    patches: &[PersistableRegionPatch],
    plan: Option<&GlyphPaintPlan>,
) -> Result<(), crate::edit::editor_types::EditorError> {
    if patches.is_empty() {
        return Ok(());
    }
    let Some(plan) = plan else {
        return Err(crate::edit::editor_types::EditorError::NotFound {
            entity: "page_plan".to_string(),
            id: format!("page-{}", patches[0].page_index),
        });
    };
    let normalize = |text: &str| -> String {
        text.split_whitespace().collect::<Vec<_>>().join(" ")
    };
    for patch in patches {
        if patch.page_index != plan.page_index {
            continue;
        }
        let base_id = edit_target_base_paragraph_id(&patch.region_id);
        let found = plan
            .regions
            .iter()
            .flat_map(|region| region.paragraphs.iter())
            .find(|paragraph| paragraph.id == base_id || paragraph.id == patch.region_id);
        let Some(paragraph) = found else {
            return Err(crate::edit::editor_types::EditorError::NotFound {
                entity: "paragraph".to_string(),
                id: patch.region_id.clone(),
            });
        };
        let expected = normalize(&patch.original_text);
        if !expected.is_empty() {
            let actual_runs: String = paragraph
                .runs
                .iter()
                .map(|r| r.text.as_str())
                .collect::<String>();
            let actual = normalize(&actual_runs);
            if !actual.is_empty() && actual != expected {
                return Err(crate::edit::editor_types::EditorError::InvalidState {
                    expected,
                    actual,
                });
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{
        BoundingBox, EditorControlStyle, GlyphPaintParagraph, GlyphPaintPlan, GlyphPaintRegion,
        GlyphPaintRun, LayoutMode, LayoutParagraph, LayoutRole, LayoutRun, ParagraphEditContext,
        ParagraphStyle, SemanticRole,
    };

    fn make_plan_with_paragraph(page_index: u16, paragraph_id: &str, text: &str) -> GlyphPaintPlan {
        let bbox = BoundingBox {
            left: 50.0,
            top: 100.0,
            right: 300.0,
            bottom: 120.0,
        };
        GlyphPaintPlan {
            page_index,
            width: 595.0,
            height: 842.0,
            regions: vec![GlyphPaintRegion {
                id: "v4-node-0".to_string(),
                kind: LayoutRole::Paragraph,
                layout_mode: LayoutMode::Flow,
                bbox,
                paragraphs: vec![GlyphPaintParagraph {
                    id: paragraph_id.to_string(),
                    region_id: "v4-node-0".to_string(),
                    bbox,
                    style: ParagraphStyle::default(),
                    editor_session: ParagraphEditContext {
                        anchor_bbox: bbox,
                        paragraph: LayoutParagraph {
                            id: paragraph_id.to_string(),
                            bbox,
                            runs: vec![LayoutRun {
                                text: text.to_string(),
                                bbox,
                                object_indices: vec![1],
                                ..Default::default()
                            }],
                            ..Default::default()
                        },
                    },
                    control_style: EditorControlStyle::default(),
                    semantic_role: SemanticRole::None,
                    runs: vec![GlyphPaintRun {
                        id: format!("run_{page_index}_0"),
                        page_index,
                        region_id: "v4-node-0".to_string(),
                        paragraph_id: paragraph_id.to_string(),
                        text: text.to_string(),
                        bbox,
                        origin_x: 50.0,
                        origin_y: 114.0,
                        font_size: 12.0,
                        color: "#000000".to_string(),
                        object_ids: vec![format!("text_{page_index}_0")],
                        object_indices: vec![1],
                        ..Default::default()
                    }],
                }],
                object_ids: vec![format!("text_{page_index}_0")],
            }],
            external_objects: Vec::new(),
        }
    }

    #[test]
    fn patch_key_includes_page_index_to_avoid_cross_page_collision() {
        let plan_p0 = make_plan_with_paragraph(0, "v4-p-v4-node-0", "Hello P0");
        let plan_p1 = make_plan_with_paragraph(1, "v4-p-v4-node-0", "Hello P1");

        let patch_p0 =
            build_paragraph_patch_with_runs(&plan_p0, None, "v4-p-v4-node-0", "Edited P0".into(), None)
                .expect("page 0 patch");
        let patch_p1 =
            build_paragraph_patch_with_runs(&plan_p1, None, "v4-p-v4-node-0", "Edited P1".into(), None)
                .expect("page 1 patch");

        assert_eq!(patch_p0.page_index, 0);
        assert_eq!(patch_p1.page_index, 1);
        assert_ne!(
            patch_p0.patch_key, patch_p1.patch_key,
            "same per-page paragraph id on different pages must generate distinct patch_key values"
        );
    }

    #[test]
    fn validate_import_patches_rejects_missing_region_and_text_mismatch() {
        let plan = make_plan_with_paragraph(0, "p-1", "Original   Text");
        let ok_patch = PersistableRegionPatch {
            patch_key: "paragraph:0:p-1".to_string(),
            region_id: "p-1".to_string(),
            page_index: 0,
            original_text: "Original Text".to_string(),
            new_text: "Updated".to_string(),
            ..Default::default()
        };
        assert!(validate_import_patches_against_plan(&[ok_patch], Some(&plan)).is_ok());

        let missing_patch = PersistableRegionPatch {
            region_id: "p-missing".to_string(),
            page_index: 0,
            original_text: "Original Text".to_string(),
            ..Default::default()
        };
        assert!(matches!(
            validate_import_patches_against_plan(&[missing_patch], Some(&plan)),
            Err(crate::edit::editor_types::EditorError::NotFound { .. })
        ));

        let mismatch_patch = PersistableRegionPatch {
            region_id: "p-1".to_string(),
            page_index: 0,
            original_text: "Stale Text".to_string(),
            ..Default::default()
        };
        assert!(matches!(
            validate_import_patches_against_plan(&[mismatch_patch], Some(&plan)),
            Err(crate::edit::editor_types::EditorError::InvalidState { .. })
        ));
    }

    #[test]
    fn validate_import_patches_rejects_missing_plan_for_non_empty_patches() {
        let patch = PersistableRegionPatch {
            region_id: "p-1".to_string(),
            page_index: 0,
            original_text: "Original Text".to_string(),
            ..Default::default()
        };
        assert!(matches!(
            validate_import_patches_against_plan(&[patch], None),
            Err(crate::edit::editor_types::EditorError::NotFound { .. })
        ));
        assert!(validate_import_patches_against_plan(&[], None).is_ok());
    }
}

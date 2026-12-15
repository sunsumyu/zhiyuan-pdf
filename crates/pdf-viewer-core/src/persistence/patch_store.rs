use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

use crate::document::page_region_models::ParagraphRegionSnapshot;
use crate::edit::active_target::ActiveEditorTarget;
use crate::persistence::models::PersistableRegionPatch;

#[derive(Default)]
pub struct GlobalPatchState {
    pub paragraph_texts: HashMap<String, String>,
    pub paragraph_snapshots: HashMap<String, ParagraphRegionSnapshot>,
    pub paragraph_patches: HashMap<String, PersistableRegionPatch>,
    pub paragraph_replacement_targets: HashMap<String, ActiveEditorTarget>,
    pub field_group_texts: HashMap<String, String>,
    pub field_group_snapshots: HashMap<String, serde_json::Value>,
    pub field_group_patches: HashMap<String, PersistableRegionPatch>,
    pub history: Vec<PatchCommand>,
    pub redo_stack: Vec<PatchCommand>,
    pub accepted_patch_keys: HashSet<String>,
    pub patch_revision: u64,
}

impl GlobalPatchState {
    pub fn new() -> Self {
        Self::default()
    }

    /// Clear all paragraph and field-group patch maps without touching undo/redo history.
    pub fn clear_patch_maps(&mut self) {
        self.paragraph_texts.clear();
        self.paragraph_snapshots.clear();
        self.paragraph_patches.clear();
        self.paragraph_replacement_targets.clear();
        self.field_group_texts.clear();
        self.field_group_snapshots.clear();
        self.field_group_patches.clear();
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PatchCommand {
    pub patch_key: String,
    pub old_patch: Option<PersistableRegionPatch>,
    pub new_patch: PersistableRegionPatch,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ReviewChangeEntry {
    pub patch_key: String,
    pub page_index: u16,
    pub region_id: String,
    pub source: String,
    pub kind: Option<String>,
    pub original_text: String,
    pub current_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ReviewBulkChangeResult {
    pub changed: bool,
    pub revision: u64,
    pub affected_patch_count: usize,
}

pub fn bump_patch_revision(state: &mut GlobalPatchState) {
    state.patch_revision = state.patch_revision.saturating_add(1);
}

pub fn scoped_region_key(page_index: u16, region_id: &str) -> String {
    format!("{page_index}::{region_id}")
}

pub fn has_visible_patches(state: &GlobalPatchState) -> bool {
    !state.paragraph_texts.is_empty()
        || !state.paragraph_snapshots.is_empty()
        || !state.paragraph_patches.is_empty()
        || !state.field_group_texts.is_empty()
        || !state.field_group_snapshots.is_empty()
        || !state.field_group_patches.is_empty()
}

pub fn apply_patch_maps(state: &mut GlobalPatchState, patch: &PersistableRegionPatch) {
    let key = scoped_region_key(patch.page_index, &patch.region_id);
    if patch.source == "paragraph-region" || patch.source == "list-item-region" {
        state
            .paragraph_texts
            .insert(key.clone(), patch.new_text.clone());
        if let Some(snap_val) = patch.snapshot.clone() {
            if let Ok(snap) = serde_json::from_value::<ParagraphRegionSnapshot>(snap_val) {
                state.paragraph_snapshots.insert(key.clone(), snap);
            }
        }
        state.paragraph_patches.insert(key.clone(), patch.clone());
        if let Some(target) = patch
            .snapshot
            .as_ref()
            .and_then(|snapshot| snapshot.get("replacementTarget"))
            .cloned()
            .and_then(|value| serde_json::from_value::<ActiveEditorTarget>(value).ok())
        {
            state.paragraph_replacement_targets.insert(key, target);
        }
    } else if patch.source == "field-group" || patch.source == "field-row" {
        state
            .field_group_texts
            .insert(key.clone(), patch.new_text.clone());
        if let Some(snap) = patch.snapshot.clone() {
            state.field_group_snapshots.insert(key.clone(), snap);
        }
        state.field_group_patches.insert(key, patch.clone());
    }
}

pub fn remove_patch_maps(state: &mut GlobalPatchState, patch: &PersistableRegionPatch) {
    let key = scoped_region_key(patch.page_index, &patch.region_id);
    if patch.source == "paragraph-region" || patch.source == "list-item-region" {
        state.paragraph_texts.remove(&key);
        state.paragraph_snapshots.remove(&key);
        state.paragraph_patches.remove(&key);
        state.paragraph_replacement_targets.remove(&key);
    } else if patch.source == "field-group" || patch.source == "field-row" {
        state.field_group_texts.remove(&key);
        state.field_group_snapshots.remove(&key);
        state.field_group_patches.remove(&key);
    }
}

pub fn capture_existing_patch(
    state: &GlobalPatchState,
    patch: &PersistableRegionPatch,
) -> Option<PersistableRegionPatch> {
    let key = scoped_region_key(patch.page_index, &patch.region_id);
    if patch.source == "paragraph-region" || patch.source == "list-item-region" {
        let existing_patch = state.paragraph_patches.get(&key)?;
        let mut rollback_patch = existing_patch.clone();
        rollback_patch.new_text = state.paragraph_texts.get(&key)?.clone();
        return Some(rollback_patch);
    }

    if patch.source == "field-group" || patch.source == "field-row" {
        let existing_patch = state.field_group_patches.get(&key)?;
        let mut rollback_patch = existing_patch.clone();
        rollback_patch.new_text = state.field_group_texts.get(&key)?.clone();
        return Some(rollback_patch);
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_paragraph_patch(region_id: &str, new_text: &str) -> PersistableRegionPatch {
        PersistableRegionPatch {
            patch_key: format!("p0:{region_id}"),
            page_index: 0,
            region_id: region_id.to_string(),
            source: "paragraph-region".to_string(),
            original_text: "orig".to_string(),
            new_text: new_text.to_string(),
            ..Default::default()
        }
    }

    #[test]
    fn pure_patch_state_transitions_apply_capture_and_remove() {
        let mut state = GlobalPatchState::new();
        assert!(!has_visible_patches(&state));

        let p1 = sample_paragraph_patch("para-1", "first edit");
        assert!(capture_existing_patch(&state, &p1).is_none());

        apply_patch_maps(&mut state, &p1);
        bump_patch_revision(&mut state);
        assert!(has_visible_patches(&state));
        assert_eq!(state.patch_revision, 1);
        assert_eq!(
            state
                .paragraph_texts
                .get(&scoped_region_key(0, "para-1"))
                .map(String::as_str),
            Some("first edit")
        );

        let p2 = sample_paragraph_patch("para-1", "second edit");
        let captured = capture_existing_patch(&state, &p2).expect("existing patch captured");
        assert_eq!(captured.new_text, "first edit");

        remove_patch_maps(&mut state, &p1);
        assert!(!has_visible_patches(&state));
    }

    #[test]
    fn cross_page_same_region_id_patches_coexist_and_capture_independently() {
        let mut state = GlobalPatchState::new();

        let mut p_page0 = sample_paragraph_patch("v4-p-v4-node-0", "Page 0 edit");
        p_page0.page_index = 0;
        p_page0.patch_key = "paragraph:0:v4-p-v4-node-0".to_string();

        let mut p_page1 = sample_paragraph_patch("v4-p-v4-node-0", "Page 1 edit");
        p_page1.page_index = 1;
        p_page1.patch_key = "paragraph:1:v4-p-v4-node-0".to_string();

        assert!(capture_existing_patch(&state, &p_page0).is_none());
        apply_patch_maps(&mut state, &p_page0);

        // Editing the same per-page region_id on page 1 must NOT see page 0 as its rollback target
        // and must NOT overwrite page 0's entry in GlobalPatchState.
        assert!(
            capture_existing_patch(&state, &p_page1).is_none(),
            "page 1 first edit must not capture page 0's patch"
        );
        apply_patch_maps(&mut state, &p_page1);

        assert_eq!(
            state.paragraph_patches.len(),
            2,
            "patches with identical region_id on different pages must coexist"
        );
        let texts_by_page: std::collections::BTreeMap<u16, String> = state
            .paragraph_patches
            .values()
            .map(|p| (p.page_index, p.new_text.clone()))
            .collect();
        assert_eq!(texts_by_page.get(&0).map(String::as_str), Some("Page 0 edit"));
        assert_eq!(texts_by_page.get(&1).map(String::as_str), Some("Page 1 edit"));

        remove_patch_maps(&mut state, &p_page1);
        assert_eq!(
            state.paragraph_patches.len(),
            1,
            "removing page 1 patch must leave page 0 patch intact"
        );
        assert_eq!(
            state.paragraph_patches.values().next().map(|p| p.page_index),
            Some(0)
        );
    }
}

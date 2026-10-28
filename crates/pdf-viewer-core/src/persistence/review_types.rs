use serde::{Deserialize, Serialize};

use crate::persistence::patch_store::ReviewChangeEntry;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ReviewFeedResult {
    pub revision: u64,
    pub pending_count: usize,
    pub changes: Vec<ReviewChangeEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RejectReviewChangeResult {
    pub changed: bool,
    pub revision: u64,
    pub patch_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcceptReviewChangeResult {
    pub changed: bool,
    pub revision: u64,
    pub patch_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewLocateResult {
    pub page_index: u16,
    pub region_id: String,
    pub kind: Option<String>,
    pub original_text: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum ReviewPanelScope {
    #[default]
    Page,
    Document,
}

impl ReviewPanelScope {
    pub fn from_str_lossy(value: &str) -> Self {
        match value {
            "document" => ReviewPanelScope::Document,
            _ => ReviewPanelScope::Page,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ReviewPanelState {
    pub panel_open: bool,
    pub scope: ReviewPanelScope,
    pub query: String,
    pub selected_patch_key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewCardView {
    pub patch_key: String,
    pub page_index: u16,
    pub region_id: String,
    pub source: String,
    pub kind: Option<String>,
    pub original_text: String,
    pub current_text: String,
    pub heading_summary: String,
    pub original_summary: String,
    pub current_summary: String,
    pub selected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewPanelView {
    pub panel_open: bool,
    pub scope: ReviewPanelScope,
    pub query: String,
    pub selected_patch_key: Option<String>,
    pub revision: u64,
    pub pending_count: usize,
    pub meta_text: String,
    pub empty_text: String,
    pub visible_changes: Vec<ReviewCardView>,
}

pub fn summarize_review_text(value: &str, max_chars: usize) -> String {
    let compact = value.split_whitespace().collect::<Vec<_>>().join(" ");
    let char_count = compact.chars().count();
    if char_count <= max_chars {
        return compact;
    }
    let keep = max_chars.saturating_sub(1);
    let mut truncated: String = compact.chars().take(keep).collect();
    truncated.push('…');
    truncated
}

pub fn matches_review_query(entry: &ReviewChangeEntry, query: &str) -> bool {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return true;
    }
    let needle = trimmed.to_lowercase();
    let haystack = format!(
        "{}\n{}\n{}\n{}\n{}",
        entry.current_text,
        entry.original_text,
        entry.region_id,
        entry.source,
        entry.kind.as_deref().unwrap_or("")
    )
    .to_lowercase();
    haystack.contains(&needle)
}

pub fn build_review_panel_view(
    feed: &ReviewFeedResult,
    state: &ReviewPanelState,
    current_page: u16,
) -> ReviewPanelView {
    let visible_changes: Vec<ReviewCardView> = feed
        .changes
        .iter()
        .filter(|entry| {
            if state.scope == ReviewPanelScope::Page && entry.page_index != current_page {
                return false;
            }
            matches_review_query(entry, &state.query)
        })
        .map(|entry| {
            let heading_source = if entry.current_text.is_empty() {
                &entry.original_text
            } else {
                &entry.current_text
            };
            ReviewCardView {
                patch_key: entry.patch_key.clone(),
                page_index: entry.page_index,
                region_id: entry.region_id.clone(),
                source: entry.source.clone(),
                kind: entry.kind.clone(),
                original_text: entry.original_text.clone(),
                current_text: entry.current_text.clone(),
                heading_summary: summarize_review_text(heading_source, 72),
                original_summary: summarize_review_text(&entry.original_text, 180),
                current_summary: summarize_review_text(&entry.current_text, 180),
                selected: state.selected_patch_key.as_deref() == Some(entry.patch_key.as_str()),
            }
        })
        .collect();

    let scope_label = match state.scope {
        ReviewPanelScope::Page => format!("Current Page · {}", current_page + 1),
        ReviewPanelScope::Document => "Whole PDF".to_string(),
    };
    let meta_text = format!(
        "{} · {} shown / {} pending · rev {}",
        scope_label,
        visible_changes.len(),
        feed.pending_count,
        feed.revision
    );
    let empty_text = if !state.query.trim().is_empty() {
        "No review changes match the current filter.".to_string()
    } else {
        "No pending review changes.".to_string()
    };

    ReviewPanelView {
        panel_open: state.panel_open,
        scope: state.scope,
        query: state.query.clone(),
        selected_patch_key: state.selected_patch_key.clone(),
        revision: feed.revision,
        pending_count: feed.pending_count,
        meta_text,
        empty_text,
        visible_changes,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_and_formats_review_panel_view_by_scope_and_query() {
        let feed = ReviewFeedResult {
            revision: 3,
            pending_count: 2,
            changes: vec![
                ReviewChangeEntry {
                    patch_key: "p0:r1".into(),
                    page_index: 0,
                    region_id: "r1".into(),
                    source: "manual".into(),
                    kind: Some("paragraph-region".into()),
                    original_text: "Old summary".into(),
                    current_text: "New Rust summary".into(),
                },
                ReviewChangeEntry {
                    patch_key: "p1:r2".into(),
                    page_index: 1,
                    region_id: "r2".into(),
                    source: "ai".into(),
                    kind: Some("paragraph-region".into()),
                    original_text: "Page 2 old".into(),
                    current_text: "Page 2 updated".into(),
                },
            ],
        };

        let page_state = ReviewPanelState {
            panel_open: true,
            scope: ReviewPanelScope::Page,
            query: String::new(),
            selected_patch_key: Some("p0:r1".into()),
        };
        let page_view = build_review_panel_view(&feed, &page_state, 0);
        assert_eq!(page_view.visible_changes.len(), 1);
        assert!(page_view.visible_changes[0].selected);
        assert_eq!(
            page_view.meta_text,
            "Current Page · 1 · 1 shown / 2 pending · rev 3"
        );

        let doc_query_state = ReviewPanelState {
            panel_open: true,
            scope: ReviewPanelScope::Document,
            query: "updated".into(),
            selected_patch_key: None,
        };
        let doc_view = build_review_panel_view(&feed, &doc_query_state, 0);
        assert_eq!(doc_view.visible_changes.len(), 1);
        assert_eq!(doc_view.visible_changes[0].patch_key, "p1:r2");
    }
}

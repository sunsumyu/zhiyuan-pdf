// ─────────────────────────────────────────────────────────────────────────────
// Layer cache — base+detail layer reuse and frame-key retention.
//
// Holds the host present state (`HostPresentState`) with the active and recent
// base-layer / detail-tile entries, plus the frame-key retention state
// (`HostFrameCacheState`). Reuse decisions judge real on-screen stretch (see
// DetailTileCacheEntry::render_zoom) against the preview/settled budgets.
// Consumed by frame_cache / plan_builder / present_store / workflow.
// ─────────────────────────────────────────────────────────────────────────────

use serde::{Deserialize, Serialize};

const DETAIL_TILE_REUSE_MARGIN: f32 = 96.0;
const MAX_RECENT_BASE_LAYERS: usize = 4;
const MAX_RECENT_DETAIL_TILES: usize = 8;
const MAX_STORED_BASE_FRAME_KEYS: usize = 4;
const MAX_STORED_DETAIL_FRAME_KEYS: usize = 12;
const BASE_LAYER_PREVIEW_REUSE_RATIO: f32 = 0.18;
const BASE_LAYER_SETTLED_REUSE_RATIO: f32 = 0.02;
/// Detail reuse tolerance. Judged on RAW zooms (display vs the tile's actual
/// render zoom) — see DetailTileCacheEntry::render_zoom. 3.5% = the visible
/// blur budget (same as the settled ratio): in the direct-render world a
/// fresh viewport patch costs ~5ms, so tolerating a 12% stretched bitmap to
/// save one render only buys sustained visible blur (2026-10-07 tail hole).
const DETAIL_TILE_PREVIEW_REUSE_RATIO: f32 = 0.035;
const DETAIL_TILE_SETTLED_REUSE_RATIO: f32 = 0.035;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct BaseLayerCacheEntry {
    pub key: String,
    pub cache_zoom: f32,
    #[serde(default)]
    pub scene_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DetailTileCacheEntry {
    pub key: String,
    pub cache_zoom: f32,
    /// The zoom the bitmap was ACTUALLY rendered at (direct-render frames
    /// render at exact visual, not the quantized band). Reuse decisions must
    /// judge the real on-screen stretch against this value — comparing
    /// quantized bands hides up to a full band-step of real stretch (the
    /// 2026-10-07 tail hole: 5.278/4.6183 = 14.3% real stretch read as
    /// 5.22/4.68 = 11.5% quantized, inside the old 12% tolerance).
    #[serde(default)]
    pub render_zoom: f32,
    #[serde(default)]
    pub scene_key: String,
    pub tile_left: f32,
    pub tile_top: f32,
    pub tile_width: f32,
    pub tile_height: f32,
}

#[derive(Debug, Clone, Default)]
pub struct HostPresentState {
    pub active_base_layer: Option<BaseLayerCacheEntry>,
    pub active_detail_tile: Option<DetailTileCacheEntry>,
    pub recent_base_layers: Vec<BaseLayerCacheEntry>,
    pub recent_detail_tiles: Vec<DetailTileCacheEntry>,
}

#[derive(Debug, Clone, Default)]
pub struct HostFrameCacheState {
    pub stored_base_frame_keys: Vec<String>,
    pub stored_detail_frame_keys: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FrameCacheStoreResult {
    pub evicted_keys: Vec<String>,
}

pub fn build_base_cache_key(
    session_path: &str,
    session_page: u16,
    scene_key: &str,
    cache_zoom: f32,
    device_pixel_ratio: f32,
) -> String {
    format!(
        "{}|{}|{}|base|{:.4}|{:.4}",
        session_path, session_page, scene_key, cache_zoom, device_pixel_ratio
    )
}

pub fn build_detail_cache_key(
    session_path: &str,
    session_page: u16,
    scene_key: &str,
    cache_zoom: f32,
    device_pixel_ratio: f32,
    tile_left: f32,
    tile_top: f32,
    tile_width: f32,
    tile_height: f32,
) -> String {
    format!(
        "{}|{}|{}|detail|{:.4}|{:.4}|{}|{}|{}|{}",
        session_path,
        session_page,
        scene_key,
        cache_zoom,
        device_pixel_ratio,
        tile_left.round(),
        tile_top.round(),
        tile_width.round(),
        tile_height.round()
    )
}

pub fn find_reusable_base_layer(
    state: &HostPresentState,
    scene_key: &str,
    cache_zoom: f32,
    preview_settled: bool,
) -> Option<BaseLayerCacheEntry> {
    let exact = state
        .active_base_layer
        .as_ref()
        .filter(|layer| {
            layer.scene_key == scene_key && cache_zoom_matches(layer.cache_zoom, cache_zoom)
        })
        .cloned()
        .or_else(|| {
            state
                .recent_base_layers
                .iter()
                .find(|layer| {
                    layer.scene_key == scene_key && cache_zoom_matches(layer.cache_zoom, cache_zoom)
                })
                .cloned()
        });
    if exact.is_some() {
        return exact;
    }

    let allowed_ratio = if preview_settled {
        BASE_LAYER_SETTLED_REUSE_RATIO
    } else {
        BASE_LAYER_PREVIEW_REUSE_RATIO
    };

    best_matching_base_layer(
        &state.active_base_layer,
        &state.recent_base_layers,
        scene_key,
        cache_zoom,
        allowed_ratio,
    )
}

/// A reusable base-layer hit only means "no render needed" when the matched
/// layer is the one already on screen (`active_base_layer`). A hit from
/// `recent_base_layers` is just a cache candidate: nothing re-presents it, so
/// treating it as displayed skips the settle render and strands the previous
/// zoom's bitmap under a stale preview scale (persistent blur after zoom).
pub fn reusable_base_layer_is_displayed(
    reusable: Option<&BaseLayerCacheEntry>,
    active: Option<&BaseLayerCacheEntry>,
) -> bool {
    match (reusable, active) {
        (Some(reusable), Some(active)) => reusable.key == active.key,
        _ => false,
    }
}

/// The zoom a tile's bitmap was actually painted at. Entries rendered before
/// the raw-zoom bookkeeping (or deserialized without it) fall back to their
/// quantized band — the closest available approximation.
pub fn detail_tile_render_zoom(tile: &DetailTileCacheEntry) -> f32 {
    if tile.render_zoom.is_finite() && tile.render_zoom > 0.0 {
        tile.render_zoom
    } else {
        tile.cache_zoom
    }
}

pub fn find_reusable_detail_tile(
    state: &HostPresentState,
    scene_key: &str,
    cache_zoom: f32,
    display_zoom: f32,
    visible_left: f32,
    visible_top: f32,
    visible_right: f32,
    visible_bottom: f32,
    preview_settled: bool,
) -> Option<DetailTileCacheEntry> {
    let exact = state
        .active_detail_tile
        .as_ref()
        .filter(|tile| {
            tile.scene_key == scene_key
                && detail_tile_covers_viewport(
                    tile,
                    cache_zoom,
                    visible_left,
                    visible_top,
                    visible_right,
                    visible_bottom,
                )
        })
        .cloned()
        .or_else(|| {
            state
                .recent_detail_tiles
                .iter()
                .find(|tile| {
                    tile.scene_key == scene_key
                        && detail_tile_covers_viewport(
                            tile,
                            cache_zoom,
                            visible_left,
                            visible_top,
                            visible_right,
                            visible_bottom,
                        )
                })
                .cloned()
        });
    if exact.is_some() {
        return exact;
    }

    let allowed_ratio = if preview_settled {
        DETAIL_TILE_SETTLED_REUSE_RATIO
    } else {
        DETAIL_TILE_PREVIEW_REUSE_RATIO
    };

    best_matching_detail_tile(
        &state.active_detail_tile,
        &state.recent_detail_tiles,
        scene_key,
        display_zoom,
        visible_left,
        visible_top,
        visible_right,
        visible_bottom,
        allowed_ratio,
    )
}

pub fn remember_base_layer(state: &mut HostPresentState, layer: BaseLayerCacheEntry) {
    state.active_base_layer = Some(layer.clone());
    push_recent_base_layer(&mut state.recent_base_layers, layer);
}

pub fn remember_detail_tile(state: &mut HostPresentState, tile: DetailTileCacheEntry) {
    state.active_detail_tile = Some(tile.clone());
    push_recent_detail_tile(&mut state.recent_detail_tiles, tile);
}

pub fn clear_detail_tiles(state: &mut HostPresentState) {
    state.active_detail_tile = None;
    state.recent_detail_tiles.clear();
}

pub fn touch_frame_cache_key(state: &mut HostFrameCacheState, is_detail: bool, key: &str) -> bool {
    if key.is_empty() {
        return false;
    }

    let keys = if is_detail {
        &mut state.stored_detail_frame_keys
    } else {
        &mut state.stored_base_frame_keys
    };

    if let Some(position) = keys.iter().position(|existing| existing == key) {
        let existing = keys.remove(position);
        keys.insert(0, existing);
        true
    } else {
        false
    }
}

pub fn store_frame_cache_key(
    state: &mut HostFrameCacheState,
    is_detail: bool,
    key: String,
) -> FrameCacheStoreResult {
    if key.is_empty() {
        return FrameCacheStoreResult::default();
    }

    let (keys, max_keys) = if is_detail {
        (
            &mut state.stored_detail_frame_keys,
            MAX_STORED_DETAIL_FRAME_KEYS,
        )
    } else {
        (
            &mut state.stored_base_frame_keys,
            MAX_STORED_BASE_FRAME_KEYS,
        )
    };

    keys.retain(|existing| existing != &key);
    keys.insert(0, key);

    let mut evicted_keys = Vec::new();
    while keys.len() > max_keys {
        if let Some(evicted) = keys.pop() {
            evicted_keys.push(evicted);
        } else {
            break;
        }
    }

    FrameCacheStoreResult { evicted_keys }
}

pub fn clear_frame_cache_keys(state: &mut HostFrameCacheState) -> Vec<String> {
    let mut evicted_keys = Vec::new();
    evicted_keys.append(&mut state.stored_base_frame_keys);
    evicted_keys.append(&mut state.stored_detail_frame_keys);
    evicted_keys
}

fn detail_tile_covers_viewport(
    tile: &DetailTileCacheEntry,
    cache_zoom: f32,
    visible_left: f32,
    visible_top: f32,
    visible_right: f32,
    visible_bottom: f32,
) -> bool {
    if !cache_zoom_matches(tile.cache_zoom, cache_zoom) {
        return false;
    }

    let tile_right = tile.tile_left + tile.tile_width;
    let tile_bottom = tile.tile_top + tile.tile_height;
    visible_left >= tile.tile_left + DETAIL_TILE_REUSE_MARGIN
        && visible_top >= tile.tile_top + DETAIL_TILE_REUSE_MARGIN
        && visible_right <= tile_right - DETAIL_TILE_REUSE_MARGIN
        && visible_bottom <= tile_bottom - DETAIL_TILE_REUSE_MARGIN
}

fn cache_zoom_matches(left: f32, right: f32) -> bool {
    (left - right).abs() < 0.0001
}

fn cache_zoom_ratio_delta(left: f32, right: f32) -> f32 {
    let safe_left = left.max(0.0001);
    let safe_right = right.max(0.0001);
    ((safe_left / safe_right) - 1.0).abs()
}

fn best_matching_base_layer(
    active: &Option<BaseLayerCacheEntry>,
    recent: &[BaseLayerCacheEntry],
    scene_key: &str,
    target_zoom: f32,
    allowed_ratio: f32,
) -> Option<BaseLayerCacheEntry> {
    let mut candidates = Vec::new();
    if let Some(active) = active.as_ref() {
        candidates.push(active.clone());
    }
    candidates.extend(recent.iter().cloned());
    candidates
        .into_iter()
        .filter(|layer| {
            layer.scene_key == scene_key
                && cache_zoom_ratio_delta(layer.cache_zoom, target_zoom) <= allowed_ratio
        })
        .min_by(|left, right| {
            cache_zoom_ratio_delta(left.cache_zoom, target_zoom)
                .partial_cmp(&cache_zoom_ratio_delta(right.cache_zoom, target_zoom))
                .unwrap_or(std::cmp::Ordering::Equal)
        })
}

fn best_matching_detail_tile(
    active: &Option<DetailTileCacheEntry>,
    recent: &[DetailTileCacheEntry],
    scene_key: &str,
    display_zoom: f32,
    visible_left: f32,
    visible_top: f32,
    visible_right: f32,
    visible_bottom: f32,
    allowed_ratio: f32,
) -> Option<DetailTileCacheEntry> {
    // The stretch that matters is the one the user SEES: raw display zoom vs
    // the zoom the candidate bitmap was painted at. Quantized bands can hide
    // up to a band-step of real stretch behind an artificially small ratio.
    let real_stretch = |tile: &DetailTileCacheEntry| {
        cache_zoom_ratio_delta(detail_tile_render_zoom(tile), display_zoom)
    };
    let mut candidates = Vec::new();
    if let Some(active) = active.as_ref() {
        candidates.push(active.clone());
    }
    candidates.extend(recent.iter().cloned());
    candidates
        .into_iter()
        .filter(|tile| {
            tile.scene_key == scene_key
                && detail_tile_covers_viewport_geometry(
                    tile,
                    visible_left,
                    visible_top,
                    visible_right,
                    visible_bottom,
                )
                && real_stretch(tile) <= allowed_ratio
        })
        .min_by(|left, right| {
            real_stretch(left)
                .partial_cmp(&real_stretch(right))
                .unwrap_or(std::cmp::Ordering::Equal)
        })
}

fn push_recent_base_layer(layers: &mut Vec<BaseLayerCacheEntry>, layer: BaseLayerCacheEntry) {
    layers.retain(|existing| existing.key != layer.key);
    layers.insert(0, layer);
    if layers.len() > MAX_RECENT_BASE_LAYERS {
        layers.truncate(MAX_RECENT_BASE_LAYERS);
    }
}

fn push_recent_detail_tile(tiles: &mut Vec<DetailTileCacheEntry>, tile: DetailTileCacheEntry) {
    tiles.retain(|existing| existing.key != tile.key);
    tiles.insert(0, tile);
    if tiles.len() > MAX_RECENT_DETAIL_TILES {
        tiles.truncate(MAX_RECENT_DETAIL_TILES);
    }
}

fn detail_tile_covers_viewport_geometry(
    tile: &DetailTileCacheEntry,
    visible_left: f32,
    visible_top: f32,
    visible_right: f32,
    visible_bottom: f32,
) -> bool {
    let tile_right = tile.tile_left + tile.tile_width;
    let tile_bottom = tile.tile_top + tile.tile_height;
    visible_left >= tile.tile_left + DETAIL_TILE_REUSE_MARGIN
        && visible_top >= tile.tile_top + DETAIL_TILE_REUSE_MARGIN
        && visible_right <= tile_right - DETAIL_TILE_REUSE_MARGIN
        && visible_bottom <= tile_bottom - DETAIL_TILE_REUSE_MARGIN
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_layer(key: &str, cache_zoom: f32) -> BaseLayerCacheEntry {
        BaseLayerCacheEntry {
            key: key.to_string(),
            cache_zoom,
            scene_key: "scene-a".to_string(),
        }
    }

    #[test]
    fn recent_hit_that_is_not_the_active_layer_is_not_displayed() {
        // Zoom 1.0 -> 0.63 -> 1.0: the 0.99-bucket hit comes from
        // recent_base_layers while the screen still shows the 0.63 render.
        // Treating it as displayed would skip the settle render and strand the
        // 0.63 bitmap under a stale preview scale (persistent blur).
        let active = base_layer("doc.pdf|1|scene-a|base|0.6300|1.2500", 0.63);
        let reusable = base_layer("doc.pdf|1|scene-a|base|0.9900|1.2500", 0.99);
        assert!(!reusable_base_layer_is_displayed(
            Some(&reusable),
            Some(&active)
        ));
    }

    #[test]
    fn hit_matching_the_active_layer_is_displayed() {
        let active = base_layer("doc.pdf|1|scene-a|base|0.9900|1.2500", 0.99);
        let reusable = base_layer("doc.pdf|1|scene-a|base|0.9900|1.2500", 0.99);
        assert!(reusable_base_layer_is_displayed(
            Some(&reusable),
            Some(&active)
        ));
    }

    #[test]
    fn display_requires_both_reusable_and_active_layers() {
        let layer = base_layer("doc.pdf|1|scene-a|base|0.9900|1.2500", 0.99);
        assert!(!reusable_base_layer_is_displayed(None, Some(&layer)));
        assert!(!reusable_base_layer_is_displayed(Some(&layer), None));
        assert!(!reusable_base_layer_is_displayed(None, None));
    }

    #[test]
    fn identity_is_the_cache_key_not_zoom_proximity() {
        // Same quantized zoom but different keys (different scene) must not
        // count as the displayed layer.
        let active = base_layer("doc.pdf|1|scene-b|base|0.9900|1.2500", 0.99);
        let reusable = base_layer("doc.pdf|1|scene-a|base|0.9900|1.2500", 0.99);
        assert!(!reusable_base_layer_is_displayed(
            Some(&reusable),
            Some(&active)
        ));
    }

    fn detail_tile(key: &str, cache_zoom: f32, render_zoom: f32) -> DetailTileCacheEntry {
        DetailTileCacheEntry {
            key: key.to_string(),
            cache_zoom,
            render_zoom,
            scene_key: "scene-a".to_string(),
            // 200px overscan on every side so a (200..1900, 200..2500) visible
            // rect clears the 96px DETAIL_TILE_REUSE_MARGIN inset.
            tile_left: 0.0,
            tile_top: 0.0,
            tile_width: 2200.0,
            tile_height: 2800.0,
        }
    }

    /// The 2026-10-07 tail hole: the active tile was painted at raw 4.6183,
    /// the visual converged to 5.278 (real stretch 14.3%) while the quantized
    /// bands (4.68 vs 5.22) sat within the old 12% tolerance. The raw-zoom
    /// reuse check must decline and force a fresh render.
    #[test]
    fn raw_stretch_beyond_budget_declines_quantized_band_reuse() {
        let state = HostPresentState {
            active_detail_tile: Some(detail_tile(
                "doc.pdf|1|scene-a|detail|4.6800|1.2500|0|0|2000|2600",
                4.68,
                4.6183,
            )),
            ..Default::default()
        };
        // Quantized ratio 5.22/4.68 = 11.5% (old policy: reuse); raw ratio
        // 5.278/4.6183 = 14.3% (must render).
        let found = find_reusable_detail_tile(
            &state,
            "scene-a",
            5.22,
            5.278,
            200.0,
            200.0,
            1900.0,
            2500.0,
            false,
        );
        assert!(found.is_none(), "14.3% raw stretch must not be reused");
    }

    /// Within the visible-blur budget the active tile is still reusable —
    /// the tolerance keeps legitimate same-band drift from render-storming.
    #[test]
    fn raw_stretch_within_budget_reuses_active_tile() {
        let state = HostPresentState {
            active_detail_tile: Some(detail_tile(
                "doc.pdf|1|scene-a|detail|5.2200|1.2500|0|0|2000|2600",
                5.22,
                5.15,
            )),
            ..Default::default()
        };
        let found = find_reusable_detail_tile(
            &state,
            "scene-a",
            5.22,
            5.278,
            200.0,
            200.0,
            1900.0,
            2500.0,
            false,
        );
        assert!(found.is_some(), "2.5% raw stretch is inside the budget");
    }

    /// Legacy entries deserialized without render_zoom fall back to their
    /// quantized band instead of being treated as rendered at 0.
    #[test]
    fn missing_render_zoom_falls_back_to_cache_zoom() {
        let tile = detail_tile("k", 4.68, 0.0);
        assert!((detail_tile_render_zoom(&tile) - 4.68).abs() < 0.0001);
    }
}

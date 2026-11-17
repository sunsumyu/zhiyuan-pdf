//! Vector store: a portable JSON file with brute-force cosine search.
//!
//! This is intentionally dependency-free. It is fine for thousands of chunks;
//! for larger corpora, swap the search behind the same `Store` shape for
//! `sqlite-vec`, LanceDB or Qdrant without touching the rest of the pipeline.

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::path::Path;

use pdf_viewer_core::rag::Chunk;

/// Chunk metadata carried alongside each stored vector.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChunkMeta {
    pub page: u16,
    pub region_id: String,
    pub left: f32,
    pub right: f32,
    pub top: f32,
    pub bottom: f32,
    pub font_size: f32,
    pub is_heading: bool,
}

/// One stored record: the vector, its text and its source metadata.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub id: usize,
    pub text: String,
    pub vector: Vec<f32>,
    pub meta: ChunkMeta,
}

/// The on-disk store.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Store {
    /// Format version, so future migrations can detect old files.
    pub version: u32,
    /// Embedding dimension; every vector must match this length.
    pub dim: usize,
    /// Source document path (informational).
    pub source: String,
    pub chunks: Vec<Record>,
}

impl Store {
    pub fn new(dim: usize, source: String) -> Self {
        Self {
            version: 1,
            dim,
            source,
            chunks: Vec::new(),
        }
    }

    /// Append a chunk with its vector. `id` is the caller's stable index.
    pub fn add(&mut self, chunk: &Chunk, vector: Vec<f32>, id: usize) {
        self.chunks.push(Record {
            id,
            text: chunk.text.clone(),
            vector,
            meta: ChunkMeta {
                page: chunk.page_index,
                region_id: chunk.region_id.clone(),
                left: chunk.left,
                right: chunk.right,
                top: chunk.top,
                bottom: chunk.bottom,
                font_size: chunk.font_size,
                is_heading: chunk.is_heading,
            },
        });
    }

    pub fn save(&self, path: &Path) -> Result<()> {
        let json = serde_json::to_string_pretty(self)?;
        std::fs::write(path, json)
            .with_context(|| format!("failed to write {}", path.display()))?;
        Ok(())
    }

    pub fn load(path: &Path) -> Result<Self> {
        let json = std::fs::read_to_string(path)
            .with_context(|| format!("failed to read {}", path.display()))?;
        let store: Store = serde_json::from_str(&json)
            .with_context(|| format!("failed to parse {}", path.display()))?;
        Ok(store)
    }
}

/// Cosine similarity. Vectors are L2-normalized upstream, but we divide by the
/// norms anyway so the function is safe on arbitrary input.
pub fn cosine(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    let dot: f32 = a.iter().zip(b).map(|(x, y)| x * y).sum();
    let na: f32 = a.iter().map(|x| x * x).sum::<f32>().sqrt();
    let nb: f32 = b.iter().map(|x| x * x).sum::<f32>().sqrt();
    if na == 0.0 || nb == 0.0 {
        0.0
    } else {
        dot / (na * nb)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cosine_identity_is_one_and_orthogonal_is_zero() {
        assert!((cosine(&[1.0, 0.0], &[1.0, 0.0]) - 1.0).abs() < 1e-6);
        assert!(cosine(&[1.0, 0.0], &[0.0, 1.0]).abs() < 1e-6);
    }

    #[test]
    fn store_roundtrips_through_json() {
        let mut store = Store::new(2, "doc.pdf".to_string());
        let chunk = Chunk {
            page_index: 1,
            chunk_index: 0,
            region_id: "p1-r0".to_string(),
            text: "hello".to_string(),
            left: 0.0,
            right: 1.0,
            top: 0.0,
            bottom: 1.0,
            font_size: 12.0,
            is_heading: false,
        };
        store.add(&chunk, vec![0.6, 0.8], 0);
        let dir = std::env::temp_dir().join("rag_store_test.json");
        store.save(&dir).unwrap();
        let loaded = Store::load(&dir).unwrap();
        assert_eq!(loaded.dim, 2);
        assert_eq!(loaded.chunks.len(), 1);
        assert_eq!(loaded.chunks[0].text, "hello");
        let _ = std::fs::remove_file(&dir);
    }
}

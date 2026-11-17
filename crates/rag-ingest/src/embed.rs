//! Embedding backends.
//!
//! The pipeline embeds through the [`Embedder`] trait, so the vector source is
//! swappable without touching extraction, chunking or storage. The default
//! [`HashEmbedder`] is dependency-free and deterministic, letting the whole
//! pipeline run offline (and in tests). It is a *lexical* hashing embedder
//! (character n-grams) — good for smoke tests and small demos, not a semantic
//! model.
//!
//! To plug in a real backend (Zhipu AI / Gemini / a local ONNX model), implement
//! [`Embedder`] and call it from `cmd_ingest`/`cmd_query` — see the crate README
//! section in `main.rs`. Keeping the HTTP client out of this crate is deliberate:
//! the default build stays offline and dependency-light.

/// Anything that turns text into a fixed-dimension embedding.
pub trait Embedder {
    /// Embedding dimension. Must be stable across ingest and query.
    fn dim(&self) -> usize;

    /// Embed `text` into a vector of length [`Embedder::dim`].
    fn embed(&self, text: &str) -> anyhow::Result<Vec<f32>>;
}

/// Deterministic, dependency-free embedder: character n-grams hashed into a
/// fixed-dimension, L2-normalized vector.
pub struct HashEmbedder {
    dim: usize,
}

impl HashEmbedder {
    pub fn new(dim: usize) -> Self {
        Self { dim: dim.max(1) }
    }
}

impl Embedder for HashEmbedder {
    fn dim(&self) -> usize {
        self.dim
    }

    fn embed(&self, text: &str) -> anyhow::Result<Vec<f32>> {
        let mut v = vec![0.0f32; self.dim];
        let chars: Vec<char> = text.chars().collect();
        if chars.is_empty() {
            return Ok(v);
        }
        // Character 2-grams and 3-grams capture both CJK and latin morphology.
        for n in [2usize, 3] {
            if chars.len() < n {
                continue;
            }
            for window in chars.windows(n) {
                let mut h: u64 = 1469598103934665603; // FNV offset basis
                for &c in window {
                    h ^= c as u64;
                    h = h.wrapping_mul(1099511628211); // FNV prime
                }
                let idx = (h as usize) % self.dim;
                v[idx] += 1.0;
            }
        }
        l2_normalize(&mut v);
        Ok(v)
    }
}

fn l2_normalize(v: &mut [f32]) {
    let norm = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if norm > 0.0 {
        for x in v.iter_mut() {
            *x /= norm;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embed_is_deterministic_and_normalized() {
        let e = HashEmbedder::new(64);
        let a = e.embed("智能合约 anchor").unwrap();
        let b = e.embed("智能合约 anchor").unwrap();
        assert_eq!(a, b);
        assert_eq!(a.len(), 64);
        let norm = a.iter().map(|x| x * x).sum::<f32>().sqrt();
        assert!((norm - 1.0).abs() < 1e-5, "expected unit norm, got {norm}");
    }

    #[test]
    fn similar_text_scores_higher_than_unrelated() {
        let e = HashEmbedder::new(256);
        let q = e.embed("solana anchor framework").unwrap();
        let near = e.embed("anchor framework on solana").unwrap();
        let far = e.embed("今天天气很好").unwrap();
        assert!(crate::store::cosine(&q, &near) > crate::store::cosine(&q, &far));
    }
}

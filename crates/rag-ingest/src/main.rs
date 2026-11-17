//! rag-ingest — offline-first PDF → RAG ingestion pipeline.
//!
//! Stages: extract → chunk → embed → store → query.
//!
//! * Extraction reuses `lopdf` (the same lenient parser the app uses).
//! * Chunking delegates to `pdf-viewer-core::rag` (pure computation).
//! * Embedding defaults to a dependency-free local hash embedder; the
//!   `remote` feature adds a real API backend.
//! * The store is a portable JSON file with brute-force cosine search, so the
//!   whole pipeline runs with **no extra services and no new dependencies**.
//!
//! Usage:
//!   rag-ingest ingest <file.pdf> [--out rag.json] [--max-chars 800] [--dim 256]
//!   rag-ingest query  <rag.json> "<question>" [--top-k 5]
//!
//! Swapping the embedder: the pipeline depends on the `embed::Embedder` trait,
//! not on a concrete backend. To use a real model, implement `Embedder` (e.g. a
//! Zhipu AI / Gemini HTTP client, or a local ONNX model) and construct it in
//! place of `HashEmbedder`. Keep `dim` identical between ingest and query.

mod embed;
mod extract;
mod store;

use anyhow::{bail, Result};
use std::path::Path;

use embed::{Embedder, HashEmbedder};
use pdf_viewer_core::rag::ChunkOptions;
use store::Store;

fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("ingest") => cmd_ingest(&args[1..]),
        Some("query") => cmd_query(&args[1..]),
        _ => {
            eprintln!("{USAGE}");
            std::process::exit(2);
        }
    }
}

const USAGE: &str = "\
usage:
  rag-ingest ingest <file.pdf> [--out rag.json] [--max-chars 800] [--dim 256]
  rag-ingest query  <rag.json> \"<question>\" [--top-k 5]";

/// Minimal `--flag value` reader.
fn flag(args: &[String], name: &str) -> Option<String> {
    args.iter()
        .position(|a| a == name)
        .and_then(|i| args.get(i + 1).cloned())
}

fn cmd_ingest(args: &[String]) -> Result<()> {
    let Some(pdf) = args.first().filter(|a| !a.starts_with("--")) else {
        bail!("ingest: missing <file.pdf>\n{USAGE}");
    };
    let out = flag(args, "--out").unwrap_or_else(|| "rag.json".to_string());
    let max_chars: usize = flag(args, "--max-chars")
        .map(|v| v.parse())
        .transpose()?
        .unwrap_or(800);
    let dim: usize = flag(args, "--dim")
        .map(|v| v.parse())
        .transpose()?
        .unwrap_or(256);

    println!("[1/4] extracting {pdf} (style-aware: content-stream font sizes)");
    let pages = extract::extract_pages_rich(pdf)?;
    println!("      {} page(s)", pages.len());

    println!("[2/4] chunking (max_chars={max_chars})");
    let opts = ChunkOptions {
        max_chars,
        ..ChunkOptions::default()
    };
    let chunks = pdf_viewer_core::rag::chunk_document(&pages, &opts);
    println!("      {} chunk(s)", chunks.len());

    println!("[3/4] embedding (local hash embedder, dim={dim})");
    let embedder = HashEmbedder::new(dim);
    let mut store = Store::new(embedder.dim(), pdf.clone());
    for (i, chunk) in chunks.iter().enumerate() {
        let vector = embedder.embed(&chunk.text)?;
        store.add(chunk, vector, i);
    }

    println!("[4/4] writing {out}");
    store.save(Path::new(&out))?;
    println!("done: {} chunk(s) -> {out}", store.chunks.len());
    Ok(())
}

fn cmd_query(args: &[String]) -> Result<()> {
    let Some(path) = args.first().filter(|a| !a.starts_with("--")) else {
        bail!("query: missing <rag.json>\n{USAGE}");
    };
    let Some(question) = args.get(1).filter(|a| !a.starts_with("--")) else {
        bail!("query: missing \"<question>\"\n{USAGE}");
    };
    let top_k: usize = flag(args, "--top-k")
        .map(|v| v.parse())
        .transpose()?
        .unwrap_or(5);

    let store = Store::load(Path::new(path))?;
    let embedder = HashEmbedder::new(store.dim);
    let qv = embedder.embed(question)?;
    if qv.len() != store.dim {
        bail!(
            "query vector dim {} does not match store dim {}",
            qv.len(),
            store.dim
        );
    }

    let mut scored: Vec<(f32, usize)> = store
        .chunks
        .iter()
        .map(|c| (store::cosine(&qv, &c.vector), c.id))
        .collect();
    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));

    println!("top {} for: {question}\n", top_k.min(scored.len()));
    for (rank, (score, id)) in scored.iter().take(top_k).enumerate() {
        let c = store.chunks.iter().find(|c| c.id == *id).unwrap();
        let snippet: String = c.text.chars().take(120).collect();
        println!(
            "#{rank}  score={score:.4}  page={}  region={}  heading={}",
            c.meta.page, c.meta.region_id, c.meta.is_heading
        );
        println!("    {snippet}\n");
    }
    Ok(())
}

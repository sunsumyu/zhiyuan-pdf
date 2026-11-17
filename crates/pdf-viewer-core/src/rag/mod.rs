//! RAG (Retrieval-Augmented Generation) ingestion primitives.
//!
//! Pure computation only (AGENTS.md §二): this module turns the already-parsed
//! [`PageRegionContextOutput`](crate::document::page_region_models::PageRegionContextOutput)
//! into retrieval-ready [`Chunk`]s with source metadata. It performs **no** I/O,
//! no embedding calls and holds no global state — those live in the native shell.

pub mod chunker;

pub use chunker::{chunk_document, chunk_page, median_font_size, Chunk, ChunkOptions};

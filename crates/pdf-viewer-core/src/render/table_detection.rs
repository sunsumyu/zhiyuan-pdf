//! Pure-computation PDF table structure detection with circuit-breaker protection.
//!
//! Matches JiGuang PDF's `EnginePdfiumGetPageContent` safety threshold (`0x1388 = 5000`
//! objects per page): when a page holds 5,000 or more `VectorRenderObject`s, table
//! recognition is skipped immediately so dense vector pages never stall rendering.

use serde::{Deserialize, Serialize};

use crate::models::{BoundingBox, VectorPageModel, VectorRenderObject};

pub const MAX_TABLE_RECOGNITION_OBJECTS: usize = 5000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DetectedTableCell {
    pub row: usize,
    pub col: usize,
    pub bbox: BoundingBox,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DetectedTable {
    pub table_id: String,
    pub row_count: usize,
    pub column_count: usize,
    pub cells: Vec<DetectedTableCell>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TableDetectionResult {
    pub tables: Vec<DetectedTable>,
    pub page_object_count: usize,
    pub recognition_skipped: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skip_reason: Option<String>,
}

const AXIS_TOLERANCE: f32 = 1.0;
const CLUSTER_TOLERANCE: f32 = 2.0;
const MIN_LINE_SPAN: f32 = 12.0;

fn cluster_sorted_coords(mut values: Vec<f32>, tolerance: f32) -> Vec<f32> {
    if values.is_empty() {
        return values;
    }
    values.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mut clusters = vec![values[0]];
    for v in values.into_iter().skip(1) {
        if let Some(last) = clusters.last_mut() {
            if (v - *last).abs() <= tolerance {
                *last = (*last + v) * 0.5;
                continue;
            }
        }
        clusters.push(v);
    }
    clusters
}

/// Detect axis-aligned bordered tables on a normalized Y-Down `VectorPageModel`.
pub fn detect_tables_from_page(page: &VectorPageModel) -> TableDetectionResult {
    let page_object_count = page.objects.len();
    if page_object_count >= MAX_TABLE_RECOGNITION_OBJECTS {
        return TableDetectionResult {
            tables: Vec::new(),
            page_object_count,
            recognition_skipped: true,
            skip_reason: Some(
                "table recognition skipped because the page contains too many objects".to_string(),
            ),
        };
    }

    let mut h_ys: Vec<f32> = Vec::new();
    let mut v_xs: Vec<f32> = Vec::new();

    for obj in &page.objects {
        let VectorRenderObject::Path(path) = obj else {
            continue;
        };
        let mut cursor: Option<[f32; 2]> = None;
        for seg in &path.segments {
            match seg.command.as_str() {
                "move" => {
                    cursor = seg.points.first().copied();
                }
                "line" => {
                    if let (Some([x0, y0]), Some([x1, y1])) =
                        (cursor, seg.points.first().copied())
                    {
                        let dx = (x1 - x0).abs();
                        let dy = (y1 - y0).abs();
                        if dy <= AXIS_TOLERANCE && dx >= MIN_LINE_SPAN {
                            h_ys.push((y0 + y1) * 0.5);
                        } else if dx <= AXIS_TOLERANCE && dy >= MIN_LINE_SPAN {
                            v_xs.push((x0 + x1) * 0.5);
                        }
                        cursor = Some([x1, y1]);
                    }
                }
                "close" => {
                    cursor = None;
                }
                _ => {}
            }
        }
    }

    let row_edges = cluster_sorted_coords(h_ys, CLUSTER_TOLERANCE);
    let col_edges = cluster_sorted_coords(v_xs, CLUSTER_TOLERANCE);

    if row_edges.len() < 2 || col_edges.len() < 2 {
        return TableDetectionResult {
            tables: Vec::new(),
            page_object_count,
            recognition_skipped: false,
            skip_reason: None,
        };
    }

    let row_count = row_edges.len() - 1;
    let column_count = col_edges.len() - 1;
    if row_count * column_count < 2 {
        return TableDetectionResult {
            tables: Vec::new(),
            page_object_count,
            recognition_skipped: false,
            skip_reason: None,
        };
    }

    let mut cell_texts = vec![vec![String::new(); column_count]; row_count];
    for obj in &page.objects {
        let VectorRenderObject::Text(text_obj) = obj else {
            continue;
        };
        for run in &text_obj.runs {
            if run.text.trim().is_empty() {
                continue;
            }
            let cx = run.tx + run.width.max(0.0) * 0.5;
            let cy = run.ty - run.font_size.max(0.0) * 0.5;
            let row_idx = row_edges
                .windows(2)
                .position(|w| cy >= w[0] && cy <= w[1]);
            let col_idx = col_edges
                .windows(2)
                .position(|w| cx >= w[0] && cx <= w[1]);
            if let (Some(r), Some(c)) = (row_idx, col_idx) {
                if !cell_texts[r][c].is_empty() {
                    cell_texts[r][c].push(' ');
                }
                cell_texts[r][c].push_str(run.text.trim());
            }
        }
    }

    let mut cells = Vec::with_capacity(row_count * column_count);
    for (r, row_values) in cell_texts.into_iter().enumerate() {
        for (c, text) in row_values.into_iter().enumerate() {
            cells.push(DetectedTableCell {
                row: r,
                col: c,
                bbox: BoundingBox {
                    left: col_edges[c],
                    top: row_edges[r],
                    right: col_edges[c + 1],
                    bottom: row_edges[r + 1],
                },
                text,
            });
        }
    }

    TableDetectionResult {
        tables: vec![DetectedTable {
            table_id: format!("table_p{}_0", page.page_index),
            row_count,
            column_count,
            cells,
        }],
        page_object_count,
        recognition_skipped: false,
        skip_reason: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{StyledRun, VectorPathObject, VectorPathSegment, VectorTextObject};

    fn line_path(id: &str, x0: f32, y0: f32, x1: f32, y1: f32) -> VectorRenderObject {
        VectorRenderObject::Path(VectorPathObject {
            id: id.into(),
            segments: vec![
                VectorPathSegment {
                    command: "move".into(),
                    points: vec![[x0, y0]],
                },
                VectorPathSegment {
                    command: "line".into(),
                    points: vec![[x1, y1]],
                },
            ],
            stroke: true,
            ..Default::default()
        })
    }

    #[test]
    fn skips_table_recognition_at_5000_objects() {
        let mut objects = Vec::with_capacity(MAX_TABLE_RECOGNITION_OBJECTS);
        for i in 0..MAX_TABLE_RECOGNITION_OBJECTS {
            objects.push(line_path(&format!("p{i}"), 0.0, 0.0, 10.0, 0.0));
        }
        let page = VectorPageModel {
            page_index: 0,
            width: 595.0,
            height: 842.0,
            objects,
            ..Default::default()
        };

        let result = detect_tables_from_page(&page);
        assert!(result.recognition_skipped);
        assert_eq!(result.page_object_count, MAX_TABLE_RECOGNITION_OBJECTS);
        assert!(result.tables.is_empty());
        assert!(result.skip_reason.is_some());
    }

    #[test]
    fn detects_grid_table_and_assigns_cell_text() {
        let page = VectorPageModel {
            page_index: 0,
            width: 595.0,
            height: 842.0,
            objects: vec![
                // Horizontal borders: y = 100, 130, 160
                line_path("h0", 50.0, 100.0, 250.0, 100.0),
                line_path("h1", 50.0, 130.0, 250.0, 130.0),
                line_path("h2", 50.0, 160.0, 250.0, 160.0),
                // Vertical borders: x = 50, 150, 250
                line_path("v0", 50.0, 100.0, 50.0, 160.0),
                line_path("v1", 150.0, 100.0, 150.0, 160.0),
                line_path("v2", 250.0, 100.0, 250.0, 160.0),
                VectorRenderObject::Text(VectorTextObject {
                    id: "t0".into(),
                    runs: vec![
                        StyledRun {
                            text: "技能".into(),
                            tx: 80.0,
                            ty: 120.0,
                            width: 24.0,
                            font_size: 12.0,
                            ..Default::default()
                        },
                        StyledRun {
                            text: "经验".into(),
                            tx: 180.0,
                            ty: 120.0,
                            width: 24.0,
                            font_size: 12.0,
                            ..Default::default()
                        },
                        StyledRun {
                            text: "Rust".into(),
                            tx: 80.0,
                            ty: 150.0,
                            width: 24.0,
                            font_size: 12.0,
                            ..Default::default()
                        },
                        StyledRun {
                            text: "3年".into(),
                            tx: 180.0,
                            ty: 150.0,
                            width: 24.0,
                            font_size: 12.0,
                            ..Default::default()
                        },
                    ],
                    z_index: 10,
                    ..Default::default()
                }),
            ],
            ..Default::default()
        };

        let result = detect_tables_from_page(&page);
        assert!(!result.recognition_skipped);
        assert_eq!(result.tables.len(), 1);
        let t = &result.tables[0];
        assert_eq!(t.table_id, "table_p0_0");
        assert_eq!(t.row_count, 2);
        assert_eq!(t.column_count, 2);
        assert_eq!(t.cells[0].text, "技能");
        assert_eq!(t.cells[1].text, "经验");
        assert_eq!(t.cells[2].text, "Rust");
        assert_eq!(t.cells[3].text, "3年");
    }
}

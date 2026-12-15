//! Pure-computation `tableOps` validation and geometric reflow planning (ADR-0066).
//!
//! Enforces single-mode dispatch, singular-only operation names (rejecting LLM
//! plural hallucinations like `insertRows`), `count ∈ 1..=200`, and table bounds
//! before any PDF writeback occurs.

use serde::{Deserialize, Serialize};

use super::table_detection::DetectedTable;

pub const MAX_TABLE_OP_COUNT: usize = 200;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TableOpKind {
    InsertRow,
    DeleteRow,
    InsertColumn,
    DeleteColumn,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableOpRequest {
    pub table_id: String,
    pub op: String,
    pub at_index: usize,
    pub count: usize,
    #[serde(default)]
    pub validate_only: bool,
    #[serde(default)]
    pub mixed_with_text_ops: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TableOpValidationError {
    pub failure_code: String,
    pub retryable: bool,
    pub message: String,
    pub next_action: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TableReflowPlan {
    pub table_id: String,
    pub op: TableOpKind,
    pub new_row_count: usize,
    pub new_column_count: usize,
    pub delta_y: f32,
    pub delta_x: f32,
    pub validate_only: bool,
    pub status: String,
}

fn parse_table_op(op: &str) -> Result<TableOpKind, TableOpValidationError> {
    match op {
        "insertRow" => Ok(TableOpKind::InsertRow),
        "deleteRow" => Ok(TableOpKind::DeleteRow),
        "insertColumn" => Ok(TableOpKind::InsertColumn),
        "deleteColumn" => Ok(TableOpKind::DeleteColumn),
        "insertRows" | "deleteRows" | "insertColumns" | "deleteColumns" => {
            Err(TableOpValidationError {
                failure_code: "UNSUPPORTED_PLURAL_TABLE_OP".to_string(),
                retryable: true,
                message: "unsupported plural table operation; use singular insertRow/deleteRow/insertColumn/deleteColumn with count".to_string(),
                next_action: "rewrite-op-singular-with-count".to_string(),
            })
        }
        _ => Err(TableOpValidationError {
            failure_code: "UNSUPPORTED_TABLE_OP".to_string(),
            retryable: false,
            message: format!("unsupported table operation: {op}"),
            next_action: "check-table-op-schema".to_string(),
        }),
    }
}

/// Validate a `TableOpRequest` against detected tables and compute its `TableReflowPlan`.
pub fn plan_table_op(
    tables: &[DetectedTable],
    req: &TableOpRequest,
) -> Result<TableReflowPlan, TableOpValidationError> {
    if req.mixed_with_text_ops {
        return Err(TableOpValidationError {
            failure_code: "SINGLE_MODE_VIOLATION".to_string(),
            retryable: true,
            message: "all ops in one call must map to the same editMode".to_string(),
            next_action: "split-text-and-table-ops".to_string(),
        });
    }

    let kind = parse_table_op(req.op.trim())?;

    if req.count == 0 || req.count > MAX_TABLE_OP_COUNT {
        return Err(TableOpValidationError {
            failure_code: "INVALID_TABLE_OP_COUNT".to_string(),
            retryable: true,
            message: format!("table op count must be in 1..={MAX_TABLE_OP_COUNT}, got {}", req.count),
            next_action: "clamp-count-to-valid-range".to_string(),
        });
    }

    let Some(table) = tables.iter().find(|t| t.table_id == req.table_id) else {
        return Err(TableOpValidationError {
            failure_code: "TARGET_NOT_FOUND".to_string(),
            retryable: false,
            message: format!("table {} not found on current page", req.table_id),
            next_action: "refresh-page-content".to_string(),
        });
    };

    let (new_row_count, new_column_count, delta_y, delta_x) = match kind {
        TableOpKind::InsertRow => {
            if req.at_index > table.row_count {
                return Err(TableOpValidationError {
                    failure_code: "EDIT_DENIED".to_string(),
                    retryable: false,
                    message: format!("row index {} out of bounds (rows={})", req.at_index, table.row_count),
                    next_action: "refresh-page-content".to_string(),
                });
            }
            let sample_row_h = table
                .cells
                .iter()
                .find(|c| c.row == req.at_index.min(table.row_count.saturating_sub(1)))
                .map(|c| (c.bbox.bottom - c.bbox.top).max(16.0))
                .unwrap_or(24.0);
            (
                table.row_count + req.count,
                table.column_count,
                sample_row_h * req.count as f32,
                0.0,
            )
        }
        TableOpKind::DeleteRow => {
            if req.at_index.saturating_add(req.count) > table.row_count
                || table.row_count.saturating_sub(req.count) < 1
            {
                return Err(TableOpValidationError {
                    failure_code: "EDIT_DENIED".to_string(),
                    retryable: false,
                    message: "cannot delete rows leaving fewer than 1 row".to_string(),
                    next_action: "adjust-delete-count".to_string(),
                });
            }
            let total_deleted_h: f32 = (req.at_index..req.at_index + req.count)
                .map(|row_idx| {
                    table
                        .cells
                        .iter()
                        .find(|c| c.row == row_idx)
                        .map(|c| (c.bbox.bottom - c.bbox.top).max(16.0))
                        .unwrap_or(24.0)
                })
                .sum();
            (
                table.row_count - req.count,
                table.column_count,
                -total_deleted_h,
                0.0,
            )
        }
        TableOpKind::InsertColumn => {
            if req.at_index > table.column_count {
                return Err(TableOpValidationError {
                    failure_code: "EDIT_DENIED".to_string(),
                    retryable: false,
                    message: format!("column index {} out of bounds (cols={})", req.at_index, table.column_count),
                    next_action: "refresh-page-content".to_string(),
                });
            }
            let sample_col_w = table
                .cells
                .iter()
                .find(|c| c.col == req.at_index.min(table.column_count.saturating_sub(1)))
                .map(|c| (c.bbox.right - c.bbox.left).max(24.0))
                .unwrap_or(60.0);
            (
                table.row_count,
                table.column_count + req.count,
                0.0,
                sample_col_w * req.count as f32,
            )
        }
        TableOpKind::DeleteColumn => {
            if req.at_index.saturating_add(req.count) > table.column_count
                || table.column_count.saturating_sub(req.count) < 1
            {
                return Err(TableOpValidationError {
                    failure_code: "EDIT_DENIED".to_string(),
                    retryable: false,
                    message: "cannot delete columns leaving fewer than 1 column".to_string(),
                    next_action: "adjust-delete-count".to_string(),
                });
            }
            let total_deleted_w: f32 = (req.at_index..req.at_index + req.count)
                .map(|col_idx| {
                    table
                        .cells
                        .iter()
                        .find(|c| c.col == col_idx)
                        .map(|c| (c.bbox.right - c.bbox.left).max(24.0))
                        .unwrap_or(60.0)
                })
                .sum();
            (
                table.row_count,
                table.column_count - req.count,
                0.0,
                -total_deleted_w,
            )
        }
    };

    Ok(TableReflowPlan {
        table_id: table.table_id.clone(),
        op: kind,
        new_row_count,
        new_column_count,
        delta_y,
        delta_x,
        validate_only: req.validate_only,
        status: if req.validate_only {
            "validated".to_string()
        } else {
            "planned".to_string()
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::BoundingBox;
    use crate::render::table_detection::DetectedTableCell;

    fn sample_table() -> DetectedTable {
        DetectedTable {
            table_id: "table_p0_0".into(),
            row_count: 2,
            column_count: 2,
            cells: vec![
                DetectedTableCell {
                    row: 0,
                    col: 0,
                    bbox: BoundingBox { left: 50.0, top: 100.0, right: 150.0, bottom: 130.0 },
                    text: "A".into(),
                },
                DetectedTableCell {
                    row: 1,
                    col: 0,
                    bbox: BoundingBox { left: 50.0, top: 130.0, right: 150.0, bottom: 160.0 },
                    text: "B".into(),
                },
            ],
        }
    }

    #[test]
    fn rejects_plural_table_operations() {
        let err = plan_table_op(
            &[sample_table()],
            &TableOpRequest {
                table_id: "table_p0_0".into(),
                op: "insertRows".into(),
                at_index: 1,
                count: 2,
                validate_only: false,
                mixed_with_text_ops: false,
            },
        )
        .unwrap_err();
        assert_eq!(err.failure_code, "UNSUPPORTED_PLURAL_TABLE_OP");
        assert!(err.retryable);
    }

    #[test]
    fn rejects_mixed_mode_and_out_of_range_count() {
        let mixed = plan_table_op(
            &[sample_table()],
            &TableOpRequest {
                table_id: "table_p0_0".into(),
                op: "insertRow".into(),
                at_index: 0,
                count: 1,
                validate_only: false,
                mixed_with_text_ops: true,
            },
        )
        .unwrap_err();
        assert_eq!(mixed.failure_code, "SINGLE_MODE_VIOLATION");

        let zero = plan_table_op(
            &[sample_table()],
            &TableOpRequest {
                table_id: "table_p0_0".into(),
                op: "insertRow".into(),
                at_index: 0,
                count: 0,
                validate_only: false,
                mixed_with_text_ops: false,
            },
        )
        .unwrap_err();
        assert_eq!(zero.failure_code, "INVALID_TABLE_OP_COUNT");

        let over = plan_table_op(
            &[sample_table()],
            &TableOpRequest {
                table_id: "table_p0_0".into(),
                op: "insertRow".into(),
                at_index: 0,
                count: 201,
                validate_only: false,
                mixed_with_text_ops: false,
            },
        )
        .unwrap_err();
        assert_eq!(over.failure_code, "INVALID_TABLE_OP_COUNT");
    }

    #[test]
    fn rejects_deleting_all_rows_with_edit_denied() {
        let err = plan_table_op(
            &[sample_table()],
            &TableOpRequest {
                table_id: "table_p0_0".into(),
                op: "deleteRow".into(),
                at_index: 0,
                count: 2,
                validate_only: false,
                mixed_with_text_ops: false,
            },
        )
        .unwrap_err();
        assert_eq!(err.failure_code, "EDIT_DENIED");
        assert!(!err.retryable);
    }

    #[test]
    fn plans_insert_row_and_computes_positive_delta_y() {
        let plan = plan_table_op(
            &[sample_table()],
            &TableOpRequest {
                table_id: "table_p0_0".into(),
                op: "insertRow".into(),
                at_index: 1,
                count: 2,
                validate_only: true,
                mixed_with_text_ops: false,
            },
        )
        .expect("valid insertRow");
        assert_eq!(plan.new_row_count, 4);
        assert_eq!(plan.new_column_count, 2);
        assert!((plan.delta_y - 60.0).abs() < 0.01);
        assert_eq!(plan.status, "validated");
    }

    #[test]
    fn rejects_delete_row_extending_past_end() {
        let mut t = sample_table();
        t.row_count = 4;
        let err = plan_table_op(
            &[t],
            &TableOpRequest {
                table_id: "table_p0_0".into(),
                op: "deleteRow".into(),
                at_index: 3,
                count: 2,
                validate_only: false,
                mixed_with_text_ops: false,
            },
        )
        .unwrap_err();
        assert_eq!(err.failure_code, "EDIT_DENIED");
    }

    #[test]
    fn delete_row_sums_actual_deleted_row_heights() {
        let t = DetectedTable {
            table_id: "table_p0_0".into(),
            row_count: 3,
            column_count: 1,
            cells: vec![
                DetectedTableCell {
                    row: 0,
                    col: 0,
                    bbox: BoundingBox { left: 0.0, top: 0.0, right: 100.0, bottom: 20.0 },
                    text: "r0".into(),
                },
                DetectedTableCell {
                    row: 1,
                    col: 0,
                    bbox: BoundingBox { left: 0.0, top: 20.0, right: 100.0, bottom: 60.0 },
                    text: "r1".into(),
                },
                DetectedTableCell {
                    row: 2,
                    col: 0,
                    bbox: BoundingBox { left: 0.0, top: 60.0, right: 100.0, bottom: 90.0 },
                    text: "r2".into(),
                },
            ],
        };
        let plan = plan_table_op(
            &[t],
            &TableOpRequest {
                table_id: "table_p0_0".into(),
                op: "deleteRow".into(),
                at_index: 0,
                count: 2,
                validate_only: false,
                mixed_with_text_ops: false,
            },
        )
        .expect("delete rows 0..2");
        assert!((plan.delta_y - (-60.0)).abs() < 0.01, "expected -(20+40), got {}", plan.delta_y);
    }
}

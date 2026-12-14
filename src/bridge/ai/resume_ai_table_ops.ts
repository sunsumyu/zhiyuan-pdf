/**
 * Thin TS bridge for `tableOps` (ADR-0066 — Phase E Slice 3).
 *
 * Strictly delegates table detection, single-mode validation, plural-op
 * rejection, and `TableReflowPlan` computation to `DocumentSession` WASM APIs.
 */
import { getDocumentSession } from '../shared/session_singletons';

export interface DetectedTableCell {
  row: number;
  col: number;
  bbox: { left: number; top: number; right: number; bottom: number };
  text: string;
}

export interface DetectedTable {
  tableId: string;
  rowCount: number;
  columnCount: number;
  cells: DetectedTableCell[];
}

export interface PageTableDetectionResult {
  tables: DetectedTable[];
  pageObjectCount: number;
  recognitionSkipped: boolean;
  skipReason?: string;
}

export interface TableOpRequest {
  tableId: string;
  op: string;
  atIndex: number;
  count: number;
  validateOnly?: boolean;
  mixedWithTextOps?: boolean;
}

export interface TableReflowPlan {
  tableId: string;
  op: string;
  newRowCount: number;
  newColumnCount: number;
  deltaY: number;
  deltaX: number;
  validateOnly: boolean;
  status: string;
}

export interface TableOpValidationError {
  failureCode: string;
  retryable: boolean;
  message: string;
  nextAction: string;
}

export interface PlanTableOpResult {
  ok: boolean;
  plan?: TableReflowPlan;
  error?: TableOpValidationError;
}

export function readActivePageTables(): PageTableDetectionResult {
  const session = getDocumentSession() as
    | (ReturnType<typeof getDocumentSession> & { readPageTables?: () => unknown })
    | null;
  if (!session || typeof session.readPageTables !== 'function') {
    return {
      tables: [],
      pageObjectCount: 0,
      recognitionSkipped: false,
    };
  }
  try {
    const raw = session.readPageTables() as PageTableDetectionResult | null | undefined;
    if (!raw || typeof raw !== 'object') {
      return { tables: [], pageObjectCount: 0, recognitionSkipped: false };
    }
    return {
      tables: Array.isArray(raw.tables) ? raw.tables : [],
      pageObjectCount: typeof raw.pageObjectCount === 'number' ? raw.pageObjectCount : 0,
      recognitionSkipped: Boolean(raw.recognitionSkipped),
      ...(typeof raw.skipReason === 'string' ? { skipReason: raw.skipReason } : {}),
    };
  } catch {
    return { tables: [], pageObjectCount: 0, recognitionSkipped: false };
  }
}

export function planActivePageTableOp(request: TableOpRequest): PlanTableOpResult {
  const session = getDocumentSession() as
    | (ReturnType<typeof getDocumentSession> & { planTableOp?: (req: unknown) => unknown })
    | null;
  if (!session || typeof session.planTableOp !== 'function') {
    return {
      ok: false,
      error: {
        failureCode: 'WASM_NOT_READY',
        retryable: true,
        message: 'DocumentSession.planTableOp 尚未就绪',
        nextAction: 'retry-after-init',
      },
    };
  }
  const resp = session.planTableOp({
    tableId: request.tableId,
    op: request.op,
    atIndex: request.atIndex,
    count: request.count,
    validateOnly: Boolean(request.validateOnly),
    mixedWithTextOps: Boolean(request.mixedWithTextOps),
  }) as PlanTableOpResult | null | undefined;

  if (!resp || typeof resp.ok !== 'boolean') {
    return {
      ok: false,
      error: {
        failureCode: 'INVALID_WASM_RESPONSE',
        retryable: true,
        message: 'planTableOp 返回格式异常',
        nextAction: 'retry',
      },
    };
  }
  return resp;
}

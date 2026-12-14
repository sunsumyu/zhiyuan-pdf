/**
 * TDD contract tests for Phase E Slice 3 — TS AI `tableOps` bridge.
 * Strictly delegates validation & planning to `DocumentSession.readPageTables`
 * and `DocumentSession.planTableOp` per ADR-0066 (no TS edit-semantics duplication).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockReadPageTables = vi.fn();
const mockPlanTableOp = vi.fn();

vi.mock('../bridge/shared/session_singletons', () => ({
    getDocumentSession: () => ({
        readPageTables: (...args: unknown[]) => mockReadPageTables(...args),
        planTableOp: (...args: unknown[]) => mockPlanTableOp(...args),
    }),
    getReviewSession: () => null,
}));

import {
    planActivePageTableOp,
    readActivePageTables,
} from '../bridge/ai/resume_ai_table_ops';

describe('Phase E Slice 3 — AI tableOps TS bridge', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('reads detected tables and circuit-breaker flags from DocumentSession.readPageTables', () => {
        mockReadPageTables.mockReturnValueOnce({
            tables: [],
            pageObjectCount: 5200,
            recognitionSkipped: true,
            skipReason: 'table recognition skipped because the page contains too many objects',
        });

        const res = readActivePageTables();
        expect(mockReadPageTables).toHaveBeenCalledTimes(1);
        expect(res.recognitionSkipped).toBe(true);
        expect(res.pageObjectCount).toBe(5200);
    });

    it('delegates TableOpRequest to DocumentSession.planTableOp and forwards plan or error', () => {
        mockPlanTableOp.mockReturnValueOnce({
            ok: true,
            plan: {
                tableId: 'table_p0_0',
                op: 'insertRow',
                newRowCount: 3,
                newColumnCount: 2,
                deltaY: 24,
                deltaX: 0,
                validateOnly: true,
                status: 'validated',
            },
        });

        const okRes = planActivePageTableOp({
            tableId: 'table_p0_0',
            op: 'insertRow',
            atIndex: 1,
            count: 1,
            validateOnly: true,
        });
        expect(okRes.ok).toBe(true);
        expect(okRes.plan?.newRowCount).toBe(3);

        mockPlanTableOp.mockReturnValueOnce({
            ok: false,
            error: {
                failureCode: 'UNSUPPORTED_PLURAL_TABLE_OP',
                retryable: true,
                message: 'unsupported plural table operation',
                nextAction: 'rewrite-op-singular-with-count',
            },
        });

        const errRes = planActivePageTableOp({
            tableId: 'table_p0_0',
            op: 'insertRows',
            atIndex: 1,
            count: 2,
        });
        expect(errRes.ok).toBe(false);
        expect(errRes.error?.failureCode).toBe('UNSUPPORTED_PLURAL_TABLE_OP');
    });
});

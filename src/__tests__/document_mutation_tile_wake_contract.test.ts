/**
 * Document Mutation Tile Wake Contract (2026-11-14 B3)
 *
 * 文档变更刷新（refreshDocument）会失效向量渲染缓存并 bump revision，
 * main canvas 随之重绘新内容；但 tile 层（pdf-tile-layer）DOM 序在 main
 * canvas 之上，其 revision 失效检查运行在被动的 tick() 里——只有滚动/
 * resize/zoom 手势会唤醒它。documentMutation 路径不经过 render loop 的
 * onRenderCommitted（settle）唤醒点，导致旧瓦片永久遮蔽新帧（编辑提交后
 * 视觉永不更新，见 2026-11-14 postmortem B3）。
 *
 * 契约：refreshDocument 在调度渲染帧完成后必须唤醒 tile 层一次，
 * 且唤醒必须发生在 renderScheduledFrame resolve 之后（此时 revision 已
 * bump、新帧已 present，tile tick 的 revision 失效 + 重排才有效）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createDocumentEditApi } from '../bridge/document/document_edit_api';

function createDeps(overrides: Record<string, unknown> = {}): any {
    const callOrder: string[] = [];
    const renderScheduledFrame = vi.fn(async () => {
        callOrder.push('renderScheduledFrame');
    });
    const notifyTilesAfterMutation = vi.fn(() => {
        callOrder.push('notifyTilesAfterMutation');
    });
    const deps = {
        getWasmApi: () =>
            ({
                requestDocumentRefresh: () => ({ revision: 1, renderFrame: { frameToken: 1 } }),
            }) as any,
        getCurrentPath: () => 'doc.pdf',
        getCurrentPage: () => 0,
        getCurrentZoom: () => 1,
        buildRenderRequest: () => ({}) as any,
        renderScheduledFrame,
        invalidateRenderCache: () => {
            callOrder.push('invalidateRenderCache');
        },
        notifyTilesAfterMutation,
        ...overrides,
    } as any & { __callOrder: string[] };
    (deps as any).__callOrder = callOrder;
    return deps;
}

describe('Document Mutation Tile Wake Contract', () => {
    let deps: ReturnType<typeof createDeps>;

    beforeEach(() => {
        (globalThis as any).window = { ...(globalThis as any).window ?? {}, __PDF_DIAGNOSTICS_DISABLED: true };
        (globalThis as any).document = { getElementById: () => null };
        deps = createDeps();
    });

    it('CONTRACT 1: refreshDocument wakes the tile layer exactly once after the mutation frame is presented', async () => {
        const api = createDocumentEditApi(deps);
        await api.refreshDocument('document-mutation');

        expect(deps.notifyTilesAfterMutation).toHaveBeenCalledTimes(1);
    });

    it('CONTRACT 2: the wake happens after renderScheduledFrame resolves (revision bumped + frame presented first)', async () => {
        const api = createDocumentEditApi(deps);
        await api.refreshDocument('document-mutation');

        const order = (deps as any).__callOrder as string[];
        expect(order.indexOf('renderScheduledFrame')).toBeGreaterThanOrEqual(0);
        expect(order.indexOf('notifyTilesAfterMutation')).toBe(
            order.indexOf('renderScheduledFrame') + 1,
        );
    });
});

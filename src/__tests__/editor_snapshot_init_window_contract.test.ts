/**
 * Editor Snapshot Init-Window Contract (2026-11-14 B2)
 *
 * main.ts 有意不阻塞 UI：wasm 在后台并行初始化（"plugin.initialize() …
 * 用户点击打开时 openPdfFile 内部会自己 await ensureWasmInitialized()"）。
 * 但启动期 UI 同步链（renderCurrentPage → syncTextEditButton →
 * editorHost.isTextEditEnabled → readLegacySnapshot → getSession →
 * getWasmApi）会在初始化窗口内被调用，getWasmApi 抛错沿无容错的调用链
 * 变成 Uncaught (in promise)（高负载下 init 变慢时必现）。
 *
 * 契约：wasm 未初始化窗口内，readLegacySnapshot 必须返回 null（"编辑未启用"
 * 的既有语义，所有调用方已防御 null）而不是抛错——对齐 viewer_session.read
 * 的 fallback 先例。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const wasmState = vi.hoisted(() => ({ initialized: false, wasm: undefined as any }));

vi.mock('../bridge/shared/wasm_loader', () => ({
    getWasmApi: () => {
        if (!wasmState.initialized) {
            throw new Error('[V3-Sovereign] WASM not initialized yet.');
        }
        return wasmState.wasm;
    },
}));

import { readLegacySnapshot } from '../bridge/editor/api';

describe('Editor Snapshot Init-Window Contract', () => {
    beforeEach(() => {
        (globalThis as any).window = { ...(globalThis as any).window ?? {}, __PDF_DIAGNOSTICS_DISABLED: true };
        (globalThis as any).document = { getElementById: () => null };
    });

    it('CONTRACT: readLegacySnapshot returns null (not throw) during the wasm init window', () => {
        wasmState.initialized = false;
        expect(() => readLegacySnapshot(1.0)).not.toThrow();
        expect(readLegacySnapshot(1.0)).toBeNull();
    });

    it('CONTRACT: readLegacySnapshot still reaches the session once wasm is initialized', () => {
        wasmState.wasm = {
            EditorSession: class {
                readLegacySnapshot(_displayZoom: number) {
                    return { enabled: true, activeTarget: null };
                }
            },
        };
        wasmState.initialized = true;
        const snap = readLegacySnapshot(1.0) as any;
        expect(snap?.enabled).toBe(true);
    });
});

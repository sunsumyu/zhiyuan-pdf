/**
 * Hand Tool Real-Input Pan Contract (2026-11-14 B1)
 *
 * 真实输入链（CDP Input 域 / 物理鼠标）下，编辑器交互根
 * `#pdf-interaction-root-vector` 会对页面区域的 pointerdown 无条件
 * preventDefault + stopPropagation（editor/index.ts onRootPointerDown），
 * 按规范这会抑制后续兼容性 mousedown 的派发。
 *
 * 因此抓手拖拽平移必须由 pointer 事件驱动、且在 window capture 阶段接管
 * （capture 先于交互根的 target 阶段，stopPropagation 无法阻断），
 * 严禁依赖 scroller 上的兼容 mousedown 路径。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setHandToolActive, isHandToolActive } from '../bridge/viewer/pdf_hand_tool';

function createMockDomElement(id: string) {
    const classes = new Set<string>();
    const listeners = new Map<string, ((...args: any[]) => void)[]>();
    const el: any = {
        id,
        innerHTML: '',
        children: [] as any[],
        get childElementCount() {
            return el.children.length;
        },
        dataset: {} as Record<string, string>,
        style: {
            cursor: '',
            userSelect: '',
            pointerEvents: 'auto',
            opacity: '1',
            display: 'block',
        },
        scrollLeft: 100,
        scrollTop: 200,
        classList: {
            contains: (c: string) => classes.has(c),
            add: (c: string) => classes.add(c),
            remove: (c: string) => classes.delete(c),
            toggle: (c: string, force?: boolean) => {
                const next = force !== undefined ? force : !classes.has(c);
                if (next) classes.add(c); else classes.delete(c);
                return next;
            },
        },
        setAttribute: vi.fn(),
        removeAttribute: vi.fn(),
        appendChild: (child: any) => {
            el.children.push(child);
        },
        addEventListener: vi.fn((type: string, fn: any) => {
            const list = listeners.get(type) ?? [];
            list.push(fn);
            listeners.set(type, list);
        }),
        removeEventListener: vi.fn((type: string, fn: any) => {
            const list = listeners.get(type) ?? [];
            listeners.set(type, list.filter((item) => item !== fn));
        }),
        dispatchEvent: (event: any) => {
            const list = listeners.get(event.type) ?? [];
            for (const fn of [...list]) fn(event);
            return true;
        },
    };
    (el as any).__listeners = listeners;
    return el;
}

describe('Hand Tool Real-Input Pan Contract', () => {
    let domMap: Record<string, any>;
    let windowListeners: Map<string, ((...args: any[]) => void)[]>;

    beforeEach(() => {
        domMap = {
            'pdf-scroll-container': createMockDomElement('pdf-scroll-container'),
            'pdf-text-layer': createMockDomElement('pdf-text-layer'),
        };

        windowListeners = new Map();
        (globalThis as any).document = {
            getElementById: (id: string) => domMap[id] ?? null,
            createElement: (tag: string) => createMockDomElement(tag),
            activeElement: null,
        };
        (globalThis as any).window = {
            ...globalThis,
            addEventListener: vi.fn((type: string, fn: any) => {
                const list = windowListeners.get(type) ?? [];
                list.push(fn);
                windowListeners.set(type, list);
            }),
            removeEventListener: vi.fn((type: string, fn: any) => {
                const list = windowListeners.get(type) ?? [];
                windowListeners.set(type, list.filter((item) => item !== fn));
            }),
            dispatchEvent: (event: any) => {
                const list = windowListeners.get(event.type) ?? [];
                for (const fn of [...list]) fn(event);
                return true;
            },
            setTimeout: globalThis.setTimeout.bind(globalThis),
        };

        setHandToolActive(false);
    });

    it('CONTRACT A: activation registers a window pointerdown listener and the compatibility mousedown path on the scroller is gone', () => {
        const scroller = domMap['pdf-scroll-container'];
        setHandToolActive(true);
        expect(isHandToolActive()).toBe(true);

        // 真实输入链的唯一入口：window 上的 pointerdown（capture 阶段）
        expect((windowListeners.get('pointerdown') ?? []).length).toBeGreaterThanOrEqual(1);

        // 旧路径必须移除：被交互根吞掉的兼容 mousedown 不能再是平移入口
        const mousedownRegs = (scroller.addEventListener as any).mock.calls.filter(
            (c: any[]) => c[0] === 'mousedown',
        );
        expect(mousedownRegs.length).toBe(0);
    });

    it('CONTRACT B: pointerdown on the page area starts panning; pointermove translates scroll by -delta', () => {
        const scroller = domMap['pdf-scroll-container'];
        setHandToolActive(true);

        // 模拟真实输入：只有 pointerdown（兼容 mousedown 被交互根抑制，不会派发）
        (globalThis as any).window.dispatchEvent({
            type: 'pointerdown',
            button: 0,
            clientX: 300,
            clientY: 400,
            target: { closest: () => scroller },
            preventDefault: vi.fn(),
        });
        expect(scroller.style.cursor).toBe('grabbing');
        expect((windowListeners.get('pointermove') ?? []).length).toBe(1);
        expect((windowListeners.get('pointerup') ?? []).length).toBe(1);

        // 向左上拖拽 50/60px → 视口内容跟随（scroll 增大）
        (globalThis as any).window.dispatchEvent({ type: 'pointermove', clientX: 250, clientY: 340 });
        expect(scroller.scrollLeft).toBe(100 + 50);
        expect(scroller.scrollTop).toBe(200 + 60);
    });

    it('CONTRACT C: pointerup ends the drag; further pointermove must not pan', () => {
        const scroller = domMap['pdf-scroll-container'];
        setHandToolActive(true);

        (globalThis as any).window.dispatchEvent({
            type: 'pointerdown',
            button: 0,
            clientX: 300,
            clientY: 400,
            target: { closest: () => scroller },
            preventDefault: vi.fn(),
        });
        (globalThis as any).window.dispatchEvent({ type: 'pointermove', clientX: 250, clientY: 340 });
        const left = scroller.scrollLeft;
        const top = scroller.scrollTop;

        (globalThis as any).window.dispatchEvent({ type: 'pointerup', clientX: 250, clientY: 340 });
        expect(scroller.style.cursor).toBe('grab');
        expect((windowListeners.get('pointermove') ?? []).length).toBe(0);
        expect((windowListeners.get('pointerup') ?? []).length).toBe(0);

        (globalThis as any).window.dispatchEvent({ type: 'pointermove', clientX: 200, clientY: 300 });
        expect(scroller.scrollLeft).toBe(left);
        expect(scroller.scrollTop).toBe(top);
    });

    it('CONTRACT D: pointerdown outside the scroll container must not start panning', () => {
        const scroller = domMap['pdf-scroll-container'];
        setHandToolActive(true);

        (globalThis as any).window.dispatchEvent({
            type: 'pointerdown',
            button: 0,
            clientX: 50,
            clientY: 100,
            target: { closest: () => null },
            preventDefault: vi.fn(),
        });
        expect(scroller.style.cursor).toBe('grab');
        expect((windowListeners.get('pointermove') ?? []).length).toBe(0);
        expect((windowListeners.get('pointerup') ?? []).length).toBe(0);
    });
});

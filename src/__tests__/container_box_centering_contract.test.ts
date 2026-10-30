import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('Container Box Centering Contract (Zero Horizontal Overflow)', () => {
    const repoRoot = path.resolve(__dirname, '..', '..');

    it('raf_committed.rs must set container dimensions to display_width/display_height, NOT host_width/host_height', () => {
        const filePath = path.join(repoRoot, 'crates', 'pdf-viewer-ui', 'src', 'zoom', 'raf_committed.rs');
        const content = fs.readFileSync(filePath, 'utf-8');

        // 契约断言：dom.container 的 style.width 绝不能无条件赋 host_width
        // 之前错误实现：let _ = style.set_property("width", &format!("{}px", frame.host_width));
        // 正确实现：必须使用 display_width（以避免在页面居中时将右侧撑爆溢出整个视口）
        const hasHostWidthOnContainer = /style\.set_property\("width",\s*&format!\("\{\}px",\s*frame\.host_width\)\)/.test(content);
        expect(hasHostWidthOnContainer).toBe(false);
    });

    it('raf_loop.rs must set container dimensions to display_width/display_height, NOT host_width/host_height', () => {
        const filePath = path.join(repoRoot, 'crates', 'pdf-viewer-ui', 'src', 'zoom', 'raf_loop.rs');
        const content = fs.readFileSync(filePath, 'utf-8');

        const hasHostWidthOnContainer = /style\.set_property\("width",\s*&format!\("\{\}px",\s*host_width\)\)/.test(content);
        expect(hasHostWidthOnContainer).toBe(false);
    });
});

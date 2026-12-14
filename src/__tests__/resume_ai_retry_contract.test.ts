/**
 * Contract test: failed AI suggestions render a clear "重试应用" action button
 * and remain clickable (not disabled) so users can retry after fixing/refreshing.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const panelViewPath = resolve(
    __dirname,
    '../bridge/ai/resume_ai_panel_view.ts',
);

describe('AI suggestion retry UI contract', () => {
    it('renders "重试应用" on failed suggestions and keeps actionButton enabled', () => {
        const src = readFileSync(panelViewPath, 'utf8');
        expect(src).toContain("suggestion.state === 'failed'");
        expect(src).toContain("'重试应用'");
        expect(src).toContain("actionButton.disabled = suggestion.state === 'applied' || args.isBusy;");
    });
});

import { beforeAll, describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as wasmExports from '../../crates/pdf-viewer-ui/pkg/pdf_viewer_ui';
import { installWasmModuleForNodeTest } from '../bridge/shared/wasm_loader';
import { countDiffStats } from '../bridge/ai/resume_ai_diff_preview';

beforeAll(() => {
  const wasmBytes = readFileSync(
    resolve(__dirname, '../../crates/pdf-viewer-ui/pkg/pdf_viewer_ui_bg.wasm'),
  );
  wasmExports.initSync({ module: wasmBytes });
  installWasmModuleForNodeTest(wasmExports);
});

describe('diff preview (resume_ai_diff_preview backed by Rust core::text::diff)', () => {
  describe('countDiffStats', () => {
    it('reports zero added/removed for identical strings', () => {
      expect(countDiffStats('hello', 'hello')).toEqual({ added: 0, removed: 0 });
    });

    it('reports pure addition (empty original)', () => {
      // tokenize_for_diff groups consecutive ASCII alphanum into one token
      expect(countDiffStats('', 'abc')).toEqual({ added: 1, removed: 0 });
    });

    it('reports pure deletion (empty next)', () => {
      expect(countDiffStats('abc', '')).toEqual({ added: 0, removed: 1 });
    });

    it('counts single-token substitution as one removal + one addition', () => {
      expect(countDiffStats('abc', 'adc')).toEqual({ added: 1, removed: 1 });
    });

    it('treats CJK characters as atomic tokens (one per character)', () => {
      expect(countDiffStats('你好世界', '你好地球')).toEqual({ added: 2, removed: 2 });
    });

    it('ignores whitespace-only tokens in the count', () => {
      expect(countDiffStats('a b', 'a b')).toEqual({ added: 0, removed: 0 });
      // insertion of only spaces does not inflate added count
      expect(countDiffStats('a', 'a   ')).toEqual({ added: 0, removed: 0 });
    });

    it('handles both empty strings', () => {
      expect(countDiffStats('', '')).toEqual({ added: 0, removed: 0 });
    });

    it('handles a full replacement (all ASCII is one token)', () => {
      expect(countDiffStats('ABCD', 'EFGH')).toEqual({ added: 1, removed: 1 });
    });
  });
});

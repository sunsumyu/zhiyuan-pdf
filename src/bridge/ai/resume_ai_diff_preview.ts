import { getWasmApi } from '../shared/wasm_loader';

export type DiffToken = {
  text: string;
  type: 'unchanged' | 'removed' | 'added';
};

export type DiffStats = {
  added: number;
  removed: number;
};

export function countDiffStats(originalText: string, nextText: string): DiffStats {
  const stats = getWasmApi().countTextDiffStats?.(originalText, nextText) as DiffStats | null | undefined;
  return {
    added: Number(stats?.added ?? 0),
    removed: Number(stats?.removed ?? 0),
  };
}

export function createDiffPreview(originalText: string, nextText: string): HTMLDivElement {
  const container = document.createElement('div');
  container.className = 'pdf-ai-diff-preview';

  const tokens = (getWasmApi().computeTextDiff?.(originalText, nextText) as DiffToken[] | null | undefined) ?? [];
  tokens.forEach((token) => {
    const span = document.createElement('span');
    span.className = `pdf-ai-diff-token pdf-ai-diff-token-${token.type}`;
    span.textContent = token.text;
    container.appendChild(span);
  });

  return container;
}

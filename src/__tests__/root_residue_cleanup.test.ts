/**
 * Contract — zero-reference root residue must stay removed (refactor §四).
 *
 * The refactoring review (2026-10-06 §四 文档与仓库卫生) flags:
 *
 *   "跟踪残留：tools/msedgedriver/ 80MB（含 .bak147）；icon.jpg / test.pdf /
 *    ocr*.ps1 零引用。"
 *
 * `icon.jpg` (568 KB), `test.pdf` (597 B) and `ocr.ps1` / `ocr2.ps1` are tracked
 * files in the repo root with zero references anywhere (verified repo-wide: no
 * TS/Rust/HTML/JSON/TOML/config reference; `test.pdf` is not the E2E fixture —
 * that lives at `tests/e2e/fixtures/sample.pdf`; `icon.jpg` is not the Tauri
 * icon — that is `src-tauri/icons/*`). They are the same class of root junk the
 * constitution §四 already had cleaned (stale logs / tmp_repro_*.png).
 *
 * Source-scan sentinel. Written TDD-red before removal (files present → red).
 */
import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '../..');

const RETIRED_ROOT_FILES = ['icon.jpg', 'test.pdf', 'ocr.ps1', 'ocr2.ps1'];

describe('zero-reference root residue is removed (refactor §四)', () => {
    it('the flagged root residue files are gone', () => {
        const survivors = RETIRED_ROOT_FILES.filter((f) => existsSync(resolve(REPO_ROOT, f)));
        expect(survivors).toEqual([]);
    });
});

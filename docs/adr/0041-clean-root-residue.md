# ADR-0041: 清理零引用根目录残留（icon.jpg / test.pdf / ocr*.ps1）

## Status

Accepted

## Context

复核（`docs/refactoring-review-2026-10-06.md` §四 文档与仓库卫生）记录：

> 跟踪残留：tools/msedgedriver/ 80MB（含 .bak147）；icon.jpg / test.pdf /
> ocr*.ps1 零引用。

取证（2026-10-13）：四个根目录文件均 **git tracked 且全仓库零引用**：

| 文件 | 大小 | 取证 |
|---|---|---|
| `icon.jpg` | 568 KB | 非 Tauri 图标（图标在 `src-tauri/icons/*`，`tauri.conf.json` 只引 `icons/…`）；无任何引用 |
| `test.pdf` | 597 B | **非** E2E fixture（fixture 在 `tests/e2e/fixtures/{sample,multipage}.pdf`）；无任何引用 |
| `ocr.ps1` | 1.2 KB | 一次性取证脚本（OCR `C:\temp\frames\frame_*.png`），无文档/脚本引用 |
| `ocr2.ps1` | 1.6 KB | 同上（Windows.Media.Ocr 变体） |

`ocr*.ps1` 由 `5f679b1`（zoom anchor 修复）引入，属该次取证的临时产物，之后无
任何引用。它们与宪法 §四 已清理的「根目录 29 份陈旧 log + tmp_repro_*.png」同
一类——根目录陈旧残留。

（同条目的 `tools/msedgedriver/` 已于 2026-10-07 处置为 git untrack + .gitignore，
exe 留盘供本地 E2E，不在本轮范围。）

## Decision

1. `git rm icon.jpg test.pdf ocr.ps1 ocr2.ps1`（物理删除 + 取消跟踪）。
2. 补源码哨兵 `src/__tests__/root_residue_cleanup.test.ts`（1 例）：四个文件不
   存在——防回归。

### 行为等价性

- 纯删除零引用文件：无源码/配置/构建脚本引用（repo-wide grep 仅复核文档自身
  提及）。**wasm 产物哈希不变**（`-CFIZtD6r`）= 零运行时代码影响。
- 全量 E2E **19/19** 通过（无任何 spec 依赖这些文件）。

## Consequences

### Positive

- 根目录去掉 4 个零引用残留（含 568 KB 的 `icon.jpg`）；复核 §四「跟踪残留」
  条目的文件部分兑现。
- 哨兵防止它们（或同类）重新混入。

### Negative

- 无。纯删除零引用文件。

## 门禁与判读

- core 279 / clippy 双目标 0 warning / wasm 契约 25 / vitest **236**
  （235+1 哨兵）/ tsc 0 / TS 构建 0 / **全量 E2E 19/19**。
- 本循环未改 Rust/TS 源码（仅删非代码文件 + 加哨兵），wasm 产物哈希不变。

## 关联

- 复核条目：`docs/refactoring-review-2026-10-06.md` §四 文档与仓库卫生。
- 宪法 AGENTS.md §四（仓库卫生）。

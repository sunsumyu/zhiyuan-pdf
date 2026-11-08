# ADR-0064: 渲染帧模块诚实命名（scheduler/workflow → frame_state/frame_outputs/frame_settle）

## Status

Accepted

## Context

架构体检（`docs/architecture-review-2026-10-18.md` §D）记录（Fowler:
**Mysterious Name**），2026-11-08 复扫确认仍成立：

| 模块 | 实际内容 | 名字的问题 |
|---|---|---|
| `core/render/scheduler.rs`（62 行） | 纯数据结构：`HostRenderState`、信封/迁移泛型、`allocate_render_frame_token` | 真正的调度器是 `tile_scheduler.rs`；此名自诞生即在说谎（文件头注释自证 "Pure data structures"） |
| `core/render/workflow.rs`（77 行） | wasm 边界 DTO 组装 + 帧谓词，**零流程编排** | "workflow" 暗示编排，实际没有 |
| `ui/render/workflow.rs` | **`settle_render_frame_inner`** —— ADR-0022 幻影缓存条目契约的实质逻辑（~90 行）+ core 帧类型 re-export | 与 core 同名异物；"workflow" 名不副实 |
| `ui/render/workflow_tests.rs` | 上者的 ADR-0022 契约测试 | 随之失名 |

## Decision

1. `core/render/scheduler.rs` → **`frame_state.rs`**（帧 token 状态与信封协议
   原语）；`core/render/workflow.rs` → **`frame_outputs.rs`**（具体帧 DTO 组装
   与谓词）。`render/mod.rs` 两行声明同步。
2. `ui/render/workflow.rs` → **`frame_settle.rs`**（其唯一实质内容是 settle
   编排）；`workflow_tests.rs` → **`frame_settle_tests.rs`**。
3. UI 帧类型的 9 个消费方从 `crate::render::workflow::`（经由被改名模块）改走
   **canonical core 路径** `pdf_viewer_core::render::frame_outputs::`；
   `render_store.rs` 的 core re-export 指向 `frame_state`。
4. 红灯契约 `src/__tests__/frame_module_naming.test.ts`（5 例）：旧名 +
   `pub mod scheduler/workflow` 消失 / `frame_state.rs` 类型与 token 函数清点 /
   `frame_outputs.rs` 别名与谓词清点 / UI `render/` 下零 `workflow` 路径且
   `frame_settle.rs` 在位 / 消费方走 canonical core 路径。

### 取证纠正记录（诚实性）

初判曾把 `ui/render/workflow.rs` 当作 ADR-0033/0039 同族的**纯 re-export
shim**（依据：import 扫描只看到第 2 行的 `pub use …::*`）。`git rm` 后复查
完整内容发现它承载 `settle_render_frame_inner`（ADR-0022 契约实质）——
**立即恢复并按真实内容重命名**，同时修正契约测试的注释前提与其第 4 例断言
（从"shim 清退"改为"settle 模块诚实重命名"）。教训：删除测试必须读全文件，
不能凭 import 面采样。

### 行为等价性

- 纯改名：全部类型/函数逐字节不变（`cargo check` 全目标 + clippy 双目标 +
  core 289 + wasm 契约 31——其中 `frame_settle_tests` 即 ADR-0022 契约本体，
  全绿即行为恒等的编译级+契约级证明）。
- wasm 产物重建后哈希变化为预期（模块元数据变化）。

## 门禁与判读

- core **289** / clippy 双目标（core native+wasm32、ui wasm32、standalone
  native）**0 warning** / wasm 契约 **31** / vitest **330**（328+2? 计数含
  本哨兵 5 例）/ tsc 0 / TS 构建 0 / **E2E zoom glob 11/12 + 1 假失败**。
- 改 Rust → 先 `wasm:pdf-viewer-ui && e2e:build`（§六），均已执行。

### E2E 波动判读（AGENTS.md §六）——并发会话负载

- zoom glob 11/12，失败 `zoom_reknock_cadence`；单跑 3 次
  `settleLatency` = 790.9 / 784.8 / 726.8 ms（限值 ≤650），且**全部计时约
  2 倍变慢**（glob 6:00 vs 基线 2:53；单跑 17-21s vs 基线 9.6s）。
- 现场取证：**CPU 100%**，进程表存在并发会话的 `cargo.exe` + 15+ `node.exe`
  （即工作树中外部在制品的归属会话）。
- 判定：**环境性假失败**（并发构建/测试负载），非本次改动引入。依据：
  ① 纯改名类型恒等；② 确定性契约 11/12 全绿（帧契约/几何/tile 带均匀性/
  表面绘制）；③ 含 settle 契约的 wasm 套件 31 全绿。**建议**：并发会话结束
  后在干净负载下复跑 `zoom_reknock_cadence` 一次确认（详见 HANDOFF）。

## Consequences

### Positive

- §D 闭环：三个失名模块改为名副其实；`render/` 目录下不再有名为 workflow 的
  非 workflow 模块。
- 帧类型的 UI 消费方直达 canonical core 路径，少一层同名间接。
- 哨兵把诚实命名钉死。

### Negative

- 无行为变化；10 文件 import 行机械改写。

## 关联

- 立项：`docs/architecture-review-2026-10-18.md` §D（2026-11-08 闭环）。
- 同族：ADR-0032（tile_cache 改名 layer_cache）、ADR-0039（残余 shim 清退）。
- 契约本体：ADR-0022（settle 幻影缓存条目——`frame_settle.rs` 承载）。

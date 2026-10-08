# ADR-0029: 缩放写入口 crate-private 化——把 ADR-0001/0019 不变式交给编译器

## Status

Accepted

## Context

ADR-0001 把 `ZOOM_STATE` 立为缩放的唯一权威，ADR-0019 禁止渲染侧 actor
回写 `target_zoom`。这两条不变式目前**只由纪律（code review）维持**：
`crates/pdf-viewer-ui/src/zoom/zoom_store.rs` 里

```rust
pub static ZOOM_STATE: RefCell<HostZoomState> = ...;
pub fn with_zoom_state_mut<R>(...) -> R { ... }
pub fn reset_zoom_state(initial_zoom: f32) { ... }
```

全部声明为 `pub`。`pub` 意味着「权威」是可被任何未来 Rust 消费者触及的公开
面——一旦新增消费者，`target_zoom` 的旁路写不会触发任何编译错误，只会再次
依赖人来发现。

重构复核（`docs/refactoring-review-2026-10-06.md` §六 第三批）列出本条：
「ZOOM_STATE 写入口 pub(crate) 化」。

### 取证（2026-10-08）

`pdf-viewer-ui` 是 `crate-type = ["cdylib"]`，**无任何 Rust 消费者**：
workspace `default-members` 排除它，`src-tauri` 不依赖它，`crates/` 下无
其它 crate 引用。因此这些 `pub` 的唯一效果就是**把权威错误地摆上公开面**，
没有任何外部读者需要它。所有实际访问（`zoom_authority` / `raf_loop` /
`raf_committed` / `zoom_preview` / `zoom_frame` / `zoom_controller` /
`present_store` / `editor_controller` / `editor_api`）都在 crate 内。

## Decision

把 `zoom_store.rs` 的**全部自有项**收为 `pub(crate)`，形成单一可见性制度：

- 写入口 `ZOOM_STATE` / `with_zoom_state_mut` / `reset_zoom_state` →
  `pub(crate)`（本轮核心：关死权威的公开面）。
- 读口 `read_zoom_state` / `with_zoom_state` / `read_zoom_session_state` /
  core 数据再导出 → 一并 `pub(crate)`（读不是风险，但统一制度让「谁是
  公开面」不再需要逐项判断）。

**顺带删除 `ZoomSessionState::as_str`**：`pub(crate)` 化后 `dead_code` lint
立刻报出它**从未被调用**——`pub` 此前把它从 dead_code 视野里藏了起来。
复核本批次主题即死代码清退，故删除而非 `#[allow]` 抑制。

补源码哨兵 `src/__tests__/zoom_store_visibility.test.ts`（5 例）：静态、写口
×2、读口、无裸 `pub fn` 残留。

### 零运行时影响证明

可见性关键字不改变代码生成。同构建 A/B 取 wasm 二进制、解析 section 布局、
逐字节比较 **code section（section id 10）**：

- 改前（baseline，`git stash` 后重建）与改后 code section 均为 1,566,006
  字节，**逐字节同一**。
- 唯一差异（5 个单字节）落在 data section（`[1585252, 1676893)`）内，属
  元数据/名称段，与执行无关。

故本改动对缩放 RAF 节奏**零影响**——这对下面的门禁判读至关重要。

## Consequences

- **好处**：ADR-0001/0019 不变式从「纪律维持」升格为「编译期结构」——未来
  任何想从 crate 外触碰权威的代码都会编译失败，必须在 review 中显式改可见
  性才能通过。缩放权威的公开面归零。
- **代价**：无（无 Rust 消费者）。若将来 `src-tauri` 需要读缩放状态，应新增
  **窄读口**而非重开 `pub`。
- **附带收益**：暴露并清除了一个死方法（`as_str`）。

## 门禁与判读

- core 279（未触 core）/ wasm 契约 25 / vitest 189（184+5 哨兵）/ clippy
  双目标 0 warning / tsc 0 / **全量 E2E 19/19**。
- **E2E 壁钟 flake 判读**：`zoom_reknock_cadence.spec.ts` 断言三个**壁钟**
  量（`maxGap≤250ms`、`count≥20`、`tailEaseMedianRate≥16/s`）。本轮观察：
  全量套件后单跑该 spec 时 tailEaseMedianRate 波动 12.9–22.2/s、maxGap
  偶超 253ms，**而几何断言 `maxTailStretch` 恒绿（3.06–3.79% ≤6%）**。
  由于本改动**code section 与基线逐字节同一**（见上），运行时行为不可能
  改变——该波动纯属机况（同 ADR-0025/0027 的壁钟噪声类别）。最终全量套件
  19/19 转绿，tailEaseMedianRate=20.2/s。
- 未调 cadence 阈值（避免用放宽阈值掩盖机况；如需，应另立循环钉死基线）。

## 关联

- 复核条目：`docs/refactoring-review-2026-10-06.md` §六 第三批「ZOOM_STATE
  写入口 pub(crate) 化」。
- 前置不变式：ADR-0001（缩放单一权威）、ADR-0019（跟随渲染不得写权威）。
- 同批前序：ADR-0028（wasm 双 API 面清退 + 哨兵）。

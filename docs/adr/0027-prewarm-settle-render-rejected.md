# ADR-0027: pre-warm settle render——最后一 wheel 落地即以 target zoom 起渲（已否决回滚）

## Status

**Rejected（2026-10-07 实现后 A/B 否决回滚，同 ADR-0025 先例）**。
同日完成完整循环：红灯契约（E2E median 455ms > 350 上界，三轮
529/391/455；vitest 接线契约 3 红先行）→ 最小实现（Rust knock +
TS targetZoom handler + flag 回滚，clippy 双目标 0 / tsc 0 /
vitest 176 绿）→ 同构建 flag A/B → **否决**。源码零净变更，本 ADR
保留设计全文作为未来重试的前置条件记录。

## 修订注记（2026-10-07，实现后否决）

### A/B 证据（同构建 flag 注入，zoom 套件探针口径，16 tick × 120ms × 3 轮）

| 指标 | 红灯（实现前，旧构建） | flag-OFF（prewarm 激活） | flag-ON（禁用，同构建） |
|---|---|---|---|
| settleLatency 中位 | 455ms（529/391/455） | **498ms（498/300/530）** | 465ms（465/449/472） |
| maxStretch | 0.7/30.5/3.5% | **254.7/54.9/21.9%** | 3.5/13.1/3.5% |
| targetTrack（prewarm 签名） | 0/0/0 | 8/8/6 | 0/0/0 |
| postSettleRender | +92/+53/+63ms | +82/−104/+88ms | +73/+87/+84ms |

flag-ON ≈ 红灯世界 → 排除重建混淆；恶化确系 prewarm 代码。

### 否决理由（两条独立成立）

1. **手势清晰度灾难**：maxStretch 254.7/54.9/21.9% 对预算 ≤6%
   （`zoom_gesture_clarity` / cadence 契约口径）。机理：target-zoom
   渲染请求与 visual-tracking reknock 请求共用同一渲染调度槽
   （1 in-flight + 1 queued，latest-wins）——prewarm 帧占槽后 reknock
   流被饿死，lastR 冻结在手势前档位，屏幕内容被拉伸至 3.5×。
   单车道两主是**结构性冲突**：reknock 槽位是清晰度的存在前提
   （ADR-0026 成果），prewarm 占槽即破坏它。
2. **延迟零收益**：median 498 vs 465（禁用）——不改善反劣化。
   红灯分解证明剩余尾段 = 缓动尾（337–436ms，缓动本体 UX，候选①）
   + settle 渲染串行段仅 53–92ms（非立项估算的 ~250ms——10-07 raw
   复用修复后 settle 渲染多为 reuse-skip，串行段已缩水）。prewarm
   的理论收益上界即这 53–92ms，且实测未兑现（zoom-in 轮 settle
   渲染照旧执行）。

### 未来重试前置条件（全部满足才可重开）

1. 渲染调度器提供 **prewarm 专属通道**（不占 reknock 的 in-flight/
   queued 槽）——属渲染调度核心手术，需独立立项 + 红灯契约；
2. 或证明「手势结束检测」（wheel 静默去抖）能在不重新引入延迟的
   前提下只在尾段触发——需先探针证伪「慢手势（mouse wheel
   200–400ms 间隔）逐 tick 洪泛」；
3. A/B 验收必须**先证 stretch 不劣化**（≤6% 预算）再谈延迟收益；
4. 收益上界重估：以实测 53–92ms 串行段为顶，缓动尾（候选①）
   不在 prewarm 射程内。

### 保留的测量口径（供重试用）

红灯分解数据：tail（lastWheel→收敛）436/337/393ms；
postSettleRender（收敛→最后完成）+92/+53/+63ms；每手势渲染完成
32/19/21 次。E2E 探针 spec 已随回滚删除（ADR-0025 先例：否决机制
不留死探针），数据以本节为准。

---

以下为立项时的设计全文（保留供重试参考；其中「工作量守恒」论证
已被上述实测推翻——每次 wheel 的 prewarm 请求都会占槽，非守恒）。

## 立项设计（2026-10-07，已否决）

## Context

### 现状（2026-10-07 收敛尾提速落地后）

- settleLatency（自实际 lastWheel 起算）442–557ms，契约上界 650
  （`tests/e2e/specs/zoom_reknock_cadence.spec.ts`）。lastWheel 之后是
  一条**串行**链：
  1. 缓动尾段收敛——visual 追平 target（尾档 20/s，指数逼近）；
  2. `SETTLE_DRAWING_DELAY_MS = 30ms`（`raf_loop.rs` tick 第 4 步，
     settled 后先等满 delay 才 `dispatch_settle_envelope()`）；
  3. settle 渲染往返——settle 渲染是预算内全页渲（ADR-0016），往返
     140–213ms（ADR-0026 探针对照数据 roundMs），另加 commit/apply。
- **关键观察**：最后一 wheel 落地时 `target_zoom` 已由
  `resolve_wheel_zoom_request` 定格，但 settle 渲染要等 (1)(2) 走完才
  起渲。而渲染本体与缓动**无关**：渲染的是位图，呈现由统一公式接管
  （q → q × visualZoom，ADR-0009/0010/0024）。target zoom 的位图可以在
  缓动尾段**并行**预渲——落地即起渲，settle 到达时帧已在队，临界路径
  只剩 apply。

### 为什么成立（三个架构事实）

1. **渲染与呈现解耦**：手势中 committed frame 不入几何——
   `raf_committed.rs` 的 in_gesture 门挡住 apply（帧几何来自
   targetZoom，与 `on_wheel_event` 的虚拟布局不同 zoom，提前 apply 会
   跳），落队等待；settle 到达后 pop + apply，此时 visual≈target，
   无跳变。pre-warm 只把**渲染**提前，**apply 时机一字不动**。
2. **呈现公式天然覆盖尾段**：settle 前屏幕上是直渲帧（ADR-0026）+
   统一公式；settle 时预渲帧 1:1 呈现。无新伪影类别——预渲帧在
   in_gesture 期间根本不上屏。
3. **去重与 supersede 机制现成**：`render_store` 的 share_render_work
   / queued 槽使同一时刻至多一次 settle 级渲染 in flight；后续 wheel
   更新 target → 新请求 supersede 旧 pre-warm 帧（stale drop，ADR-0022
   DEBUG 级），committed 队列 latest-wins（`raf_committed.rs` 现状）。
   「最后一 wheel」无需检测——每个 wheel 都敲，只有最后一个的帧活到
   settle。

## Decision

1. **触发点**：`on_wheel_event`（`crates/pdf-viewer-ui/src/zoom/
   raf_loop.rs`）更新 target 后追加一次 `dispatch_settle_envelope()`——
   同一既有 knock 通道（knock 全局名以 `raf_dispatch.rs` 实源为准，本
   ADR 不钉字符串），TS 渲染循环照旧以当前 target_zoom 构 settle 请求。
   手势中 committed frame 照旧入队。
2. **present 交给统一公式**：不新增任何呈现写点。apply 门
   （GESTURE_THRESHOLD / in_gesture）与 settle pop 路径保持原状。
3. **30ms drawing delay 保留**：最小实现不动常量。settle 时的既有
   dispatch 变幂等——帧已 committed → 队列已有帧，apply 即返回；帧
   in flight → share 判定跳过。常态命中后再评估删常量（单独循环）。
4. **回滚开关**：flag 式（ADR-0016 `max_render_pixels<=0`、ADR-0026
   `__pdfGestureDirectRenderDisabled` 先例）——`__pdfPrewarmSettleDisabled`
   一行分支回退整条 pre-warm。

### 红线落点（逐条）

| 红线 | 落点 | 结论 |
|---|---|---|
| 单一渲染链（死门禁 1） | pre-warm 走既有 settle envelope → worker 渲染 → commit 路径，零新链 | 不破坏 |
| 单写者（死门禁 2） | apply 仍走 committed-frame 唯一路径；on_wheel_event 仍是手势期几何唯一写者 | 不破坏 |
| ADR-0019 权威只读 | knock 不写 ZOOM_STATE；请求以 target_zoom 构造（权威读） | 不破坏 |
| ADR-0022 abort 分类 | 被 supersede 的 pre-warm 帧走既有 queued/stale drop，DEBUG 级 | 不破坏 |
| ADR-0016 像素预算 | 同一 settle 渲染形状，只是起点提前 | 不破坏 |
| ADR-0023 条目⇔位图 | pre-warm 位图真实存在，缓存条目绑定合法；复用判定照旧（raw 缩放容差 0.035，2026-10-07 修订） | 不破坏 |
| ADR-0025 负载教训 | **工作量守恒**——不新增渲染总量，只是同一次 settle 渲染提前；worker 队列时序变化由既有 in-flight/share 仲裁；直渲在主线程、pre-warm 在 worker，不同上下文无竞争 | 可控 |
| 热路径洁净（死门禁 5） | knock 每 wheel 一次（非每帧），无新增无条件日志 | 不破坏 |

## Consequences

### Positive

- settleLatency 预期 442–557 → ~200–320ms（HANDOFF 估算可再砍 ~250ms =
  30ms delay + 全页渲往返 140–213ms + commit 移出临界路径）；settle
  渲染与缓动尾段并行。
- 零呈现语义变化：统一公式、单写者、apply 门全部原样；实现面极小
  （一处 knock + 一个 flag）。

### Negative / 风险

1. **收益落在 E2E 计时方差带内**：同配置 run 间方差大（<~500ms 差异
   不可解读，HANDOFF 2026-10-05 教训）——红灯契约不能只靠单轮延迟
   断言，须以次序断言为主、延迟上界为辅（见 Tests），标定用多轮中位数。
2. pre-warm 帧与 ADR-0026 直渲帧并存：直渲每帧渲 visual、pre-warm 渲
   target，二者执行上下文不同且渲染管线去重仲裁；维护者需理解
   「执行上下文 ≠ 渲染链」（ADR-0026 §6 同款注记）。
3. commit 路径的状态写点需实证：`last_rendered_zoom` 只应在 apply 时
   写（`raf_committed.rs` 现状）。实现期先探针确认 pre-warm 帧在
   in_gesture 期间不推进任何 ZOOM_STATE 字段；若发现渲染完成即推进
   状态的旁路，先修它再接 pre-warm（防 reknock 门被人为 blur 尖峰
   击穿）。

## Tests（红灯先行；实现另起会话）

### 1. E2E 红灯契约 `zoom_prewarm_settle.spec.ts`

模板 = `zoom_reknock_cadence.spec.ts`（同 fixture 同 wheel 驱动，复用
其测量机制：settleLatency 自实际 lastWheel 派发时刻起算）。

- **主断言（次序，方差免疫）**：存在一次 renderZoom≈targetZoom 的渲染
  完成，其完成时刻**早于**缓动 settled 时刻（settle apply 之前）。
  红灯 = 现状（settle 渲染只在 settled+30ms 后起渲，次序必然反向）。
  诊断字段可用性由实现期探针裁决（`__PDF_DIAGNOSTICS_HISTORY` 权威
  源，2026-10-07 page_presentation 修复先例——严禁 console patch 捕获）。
- **辅断言（延迟）**：`settleLatency ≤ PREWARM_SETTLE_MAX_LATENCY_MS`
  （初值 350ms：现状 442–557 红）。标定规则：实现后 3 轮中位数 +
  ≥100ms 余量重钉，重钉值记入本 ADR 修订注记；cadence 契约的 650
  上界**不动**（它守护的是不回退到 14/s 时代）。
- **变异校验（测试有牙）**：flag `__pdfPrewarmSettleDisabled=true`
  注入 → 红（次序断言失效 + 延迟回落 442+），同 ADR-0026 flag 注入
  实证先例。

### 2. Rust/单测

- `advance_zoom_animation_state` 纯函数不动（pre-warm 不触状态机）；
  既有 zoom 全套件 24/24 是回归底线。
- `render_store` share/drop 契约对 pre-warm 帧照旧：render_store_tests
  扩例「target_zoom 请求 vs in-flight settle 渲染」share 分支与
  supersede drop 分支。

## References

- HANDOFF 2026-10-07 下一循环候选 ②（~250ms 尾段估算出处）
- ADR-0026（直渲先例、worker/全页渲周期探针数据、回滚 flag 先例）
- ADR-0009/0010/0024（统一呈现公式——「present 交给统一公式」的兑现点）
- ADR-0016（像素预算）、ADR-0019（缩放权威只读）、ADR-0022（abort
  分类）、ADR-0023（条目⇔真实位图）、ADR-0025（负载-jank 教训）
- `crates/pdf-viewer-ui/src/zoom/raf_loop.rs`（on_wheel_event / tick
  settle 步骤 / SETTLE_DRAWING_DELAY_MS）
- `crates/pdf-viewer-ui/src/zoom/raf_committed.rs`（committed 队列
  latest-wins + in_gesture apply 门）
- `tests/e2e/specs/zoom_reknock_cadence.spec.ts`（红灯契约模板：
  lastWheel 锚定与 settleLatency 口径）

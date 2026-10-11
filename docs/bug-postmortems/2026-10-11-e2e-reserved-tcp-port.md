# E2E 全灭：Windows 保留 TCP 端口吞掉 tauri-driver 绑定（2026-10-11）

会话：ADR-0033 shim 清退循环的门禁阶段。**非代码回归**，纯环境漂移。

## 症状

改了 UI 侧 Rust（删 18 个纯再导出 shim）后按宪法 §6 重建 wasm + `e2e:build`，
全量 E2E **19/19 全灭**，每例报：

```
[0-0] can not listen to address: 127.0.0.1:5210
[0-0] ERROR webdriver: RequestError: connect ECONNREFUSED 127.0.0.1:5210
[0-0] Error: Failed to create session.
```

## 取证

1. `netstat -ano | grep 5210` → **无占用**（端口空闲却绑不上，典型保留端口症状）。
2. 手工复现：`tauri-driver.exe --port 5210 …` 直接打印
   `can not listen to address: 127.0.0.1:5210`（与 wdio 内一致）。
3. `netsh int ipv4 show excludedportrange protocol=tcp` →
   **排除范围 `5163–5262` 覆盖了 5210**（另有多段 5xxx 排除，Hyper-V/WSL
   动态保留的经典表现）。
4. 逐端口试探：5210 失败；4444 / 7000 / 9520 / 8111 均可绑定。

## 根因

`tests/e2e/wdio.conf.ts` 把 `tauriDriverPort` **写死为 5210**。Windows 的
Hyper-V/WSL 会在启动时**动态保留**一段 TCP 端口（本例 5163–5262），保留范围随
重启漂移——同一份配置昨天能跑（本轮 ADR-0032 早先 19/19 通过），今天端口被划入
保留段即全灭。配置注释里「4444/4445 and several nearby ranges can fall inside
Windows excluded TCP ranges」表明**历史上已因此从 4444 迁到 5210**，是复发。

## 修复

`tests/e2e/wdio.conf.ts` 不再写死端口：新增 `pickPortPair()`，探测
`netsh … excludedportrange`（排除段）+ `netstat -ano -p tcp`（现有监听），从
4444 起挑**一对连续空闲端口**给 tauri-driver / msedgedriver。`netsh`/`netstat`
不可用时优雅退化（视为无排除 / 无监听）。选中的端口本轮为 4444/4445。

## 验证

- `hello.spec.ts` 单跑：`[POST] http://127.0.0.1:4444/session` → 2 passing。
- 全量 E2E：**19/19 passed**。

## 教训（并入宪法 §四 踩坑速查候选）

- E2E 报 `can not listen to address` / `connect ECONNREFUSED` 且端口 `netstat`
  显示空闲 → **先查 `netsh int ipv4 show excludedportrange protocol=tcp`**，
  再怪代码。这是环境漂移，不是回归。
- 凡绑固定端口的本地基建，端口都应**运行时探测**而非写死；保留段随重启漂移。
- 与既有 §四 条目「TEMP 盘满 → session not created」并列：`session not created`
  有多种环境成因（TEMP 满、端口保留、孤儿 webview 进程），先做环境三连
  （清 scoped_dir / 杀孤儿进程 / 查保留端口）再定性。

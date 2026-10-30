# 2026-10-30 页面盒模型错位（横向非法撑爆 599px）与居中漂移故障排查及缩放实机闭环

## 一、问题背景

用户提供桌面端（Tauri + WebView2）真机截图（`media_1793258719453_37739cee.png`）：
在 2048x1089.60 分辨率窗口下，PDF 页面显示严重靠左不居中（左留白仅 186px，右侧留下超 1000px 巨幅空白），且产生多余横向滚动条。用户要求「分析并修复不居中的问题，并实际点击打开pdf测试」以及「直接进行pdf缩放测试」。

## 二、取证与数学归纳（铁证锁定）

1. **截图像素级分析**：
   - 窗口总分辨率：2048 x 1089.60。
   - 左侧边栏宽度：238px（`--sidebar-width: 240px`）。
   - 视口可用净宽：1810px。
   - A4 页面渲染宽度：588px（理论 595.28px）。
   - 页面左边缘绝对坐标：`X = 424px`，距边栏仅 `186px`（若真居中应为 `(1810 - 588) / 2 = 611px`，偏左达 425px）。
   - 数学归纳：`(960 - 588) / 2 = 186px`，`960px` 恰好是窗口默认宽度 1200 减去侧边栏 240。

2. **根因定位（两大致命缺陷）**：
   - **Root Cause 1（严重盒模型错位导致的横向撑爆与滚动偏移）**：
     在 `crates/pdf-viewer-ui/src/zoom/raf_committed.rs:126` 和 `raf_loop.rs:231` 中，代码错误地将外层宿主总宽度 `host_width`（1793px）赋给了内层页面容器 `dom.container`（`#pdf-page-container`，真实尺寸仅 595px）！
     同时赋予了 `left = content_left`（599px）！
     导致内层容器的右边界横跨到 `599 + 1793 = 2392px`，在 1793px 的视口内硬生生制造了 `599px` 的非法横向溢出（`scroller.scrollWidth = 2392, scroller.clientWidth = 1793`）。一旦用户或滚动条残留 `scrollLeft = 415px`，页面左边缘即被推至 `839 - 415 = 424px`，与真机截图完全一致！
   - **Root Cause 2（首帧出现垂直滚动条导致 clientWidth 缩窄的微偏）**：
     首帧未撑出内容前无垂直滚动条（视口宽 960px，算得 content_left 182.5px）；首帧渲染后撑出 15px 垂直滚动条，视口缩窄为 945px（应为 175px），但因滚动容器 `border-box` 未变，`ResizeObserver` 不会触发，导致 7.5px 偏位。
   - **Root Cause 3（桌面端 Hand Tool 与键盘垂直阅读滚动缺陷）**：
     - Hand Tool 按钮仅切换了 class 类名，未给 `#pdf-scroll-container` 注入抓手样式与拖拽事件监听；
     - `ArrowDown` / `ArrowUp` 无论页面是否垂直溢出均强制拦截并直接触发 `nextPage()` / `prevPage()`，导致放大阅读长页面时无法向下连续滚动阅读；
     - Save 操作完成后缺少即时 UI 反馈。

## 三、红灯契约与最小实现

1. **契约先行**：
   - `src/__tests__/container_box_centering_contract.test.ts`：验证容器尺寸与页面尺寸一致，无非法横向溢出。
   - `src/__tests__/desktop_ui_interactions_contract.test.ts`（扩展）：
     - 验证 `ArrowDown` 在页面有滚动空间时滚动 60px 而非强制翻页；
     - 验证 `setHandToolActive` 正确启停抓手样式与拖拽。
   - `tests/e2e/specs/desktop_open_and_centering.spec.ts`：全屏与大屏（2048px/1500px）居中误差 delta = 0px。
   - `tests/e2e/specs/comprehensive_zoom_suite.spec.ts`：工具栏步进缩放、下拉框直选（50%/150%/200%）、滚轮平滑收敛、缩放居中与极限保护 5 项实机全链路测试。
   - `tests/e2e/specs/comprehensive_bug_analysis.spec.ts`：Hand Tool、键盘滚动、保存反馈等交互用例。

2. **最小实现**：
   - `crates/pdf-viewer-core/src/render/plan_builder.rs`：在 `FramePlanResult` 导出 `#[serde(default)] pub display_width: f32, pub display_height: f32`。
   - `crates/pdf-viewer-ui/src/zoom/raf_committed.rs` & `raf_loop.rs`：修正容器尺寸为 `display_width` / `display_height`，外层宿主维持 `host_width` / `host_height`。
   - `src/bridge/document/pdf_document_runtime.ts`：首帧撑出滚动条后执行二次自适应重排对齐，打开成功后同步更新 `#file-path`。
   - `src/bridge/viewer/pdf_hand_tool.ts`：实现单责任 Hand Tool 平移与抓手交互。
   - `src/bridge/viewer/pdf_keyboard.ts`：优化 `ArrowDown` / `ArrowUp` 滚动优先逻辑。
   - `src/main.ts`：统一接通模式切换、保存操作反馈。

## 四、验证结果

1. `cargo test -p pdf-viewer-core`：289 passed
2. `npx wasm-pack test --node crates/pdf-viewer-ui`：29 passed
3. `npx vitest run src/__tests__/`：55 files, 286 passed
4. `cargo clippy`：0 warnings (native & wasm32)
5. `tests/e2e/specs/desktop_open_and_centering.spec.ts`：3/3 passed (delta = 0px)
6. `tests/e2e/specs/comprehensive_zoom_suite.spec.ts`：5/5 passed
7. `tests/e2e/specs/comprehensive_bug_analysis.spec.ts`：5/5 passed

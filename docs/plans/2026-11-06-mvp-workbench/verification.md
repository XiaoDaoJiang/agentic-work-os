# 工作台设计与实现验证

本记录只陈述实际执行。设计评分、浏览器注入测试、真实执行验收分别记录，不互相替代。

## 改造前基线（2026-11-06）

代码：`5296105`；Windows 本机。测试日志位于本机 `.scratch/mvp-workbench/`，不提交原始运行数据。

| 命令 | 实际结果 |
|---|---|
| `npm test` | 59 通过，0 失败，0 跳过；34.1 秒 |
| `npm run typecheck` | exit 0 |
| `npm run test:e2e -- tests/e2e/fmvp-01.spec.mjs tests/e2e/fmvp-05.spec.mjs tests/e2e/session-readiness.spec.mjs` | build 通过；19 通过，0 失败；约 1.7 分钟 |

浏览器测试显式设置 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=C:\Program Files\Google\Chrome\Application\chrome.exe`，使用现有 `tools/test-e2e.mjs`。只选普通测试文件，没有调用三项 gated 真实 Codex 用例。

`browser-harness --doctor` 显示本机 daemon 未连接；内置 CUA 报告本地浏览器受 Work settings 禁用。本轮不修改用户浏览器或权限设置。设计稿渲染与交互将使用本项目既有本地自动化测试环境；其结果只证明参考稿/产品 UI 行为。

## 设计参考稿验证

运行：设置上述浏览器路径后，执行 `node docs/plans/2026-11-06-mvp-workbench/verify-reference.mjs`。这是本地设计模拟测试，不调用产品服务、真实仓库或模型。

- 首轮 12 项通过；审稿新增历史仓库冻结/未选验证无封存事实断言后取得 2 项 RED（12/14 通过）。作者修复后 14 项通过。
- 强化窄屏用例：原先只编辑 Task，旧 Run 目标仍短，覆盖不足。改为实际新建示例 Run，确认 800 字符目标与 20 条长 DoD 真正显示后，取得页面宽度 2082px > 375px 的 RED。修复 DoD 连续长词换行后，原断言 GREEN。
- 中间强化测试 **14/14 通过，exit 0**。覆盖业务活动单例、mock 标识、取消待确认、失败验证接受后保持失败、历史输入、阶段/视图键盘焦点、草稿三选项、Task/Run 归属、筛选外全局锁、未选验证、44px 移动控件、长内容与三种尺寸渲染。
- 1440×1000、1024×768、375×812 以及长内容截图已生成；无页面 JavaScript 异常、无整页横向溢出。截图及结果在 `.scratch/mvp-workbench/design-*.png`、`design-interactions.json`，随最终轮次更新。中间 14/14 的工具输出已观察，但同名 `design-interactions-final.log` 被后续 17/18 测试覆盖，不再作为最终结果文件。RED 日志保留为 `design-interactions-second.log`、`design-interactions-long.log`。
- 该中间版本 `reference.html` SHA256：`0ebac74dde846867ce311397082119e3cfbaa8084514fd01b5ef4db0f058ba7f`，不代表最终修订。

### 最终集中复验

- 增加验证进行中无假成功断言后，取得 14/15 RED；修复独立验证结果后通过。继续增加全局失读跨导航与焦点断言，取得 15/17 RED（保存/放弃后焦点丢失、切换 Run 清除失读），修复后通过。日志分别为 `design-interactions-r8.log`、`design-interactions-r9.log`。
- 扩为 18 项后，首次 17/18；剩余失败来自测试直接 `selectOption` 却未聚焦下拉控件的前置遗漏。补充 `.focus()`，保留原保焦点断言；这次调整不是产品缺陷修复，不计作产品 RED→GREEN。
- 最终 **18/18 通过，exit 0**；日志 `design-interactions-18.log`，结构化结果 `design-interactions.json`。新增覆盖失读时 Start/Accept/Reject/Delivery 全部受限且 Cancel 可用、drift 可拒绝/missing 禁审、无效保存保稿、新任务显式验证、导航与决定焦点。三个尺寸及长内容截图随本轮重新生成。
- 最终 `reference.html` SHA256：`a601a759f27820cb7c67f6cf5fc4cbc4729fef61dd85a9cb75a1d4a4b6948c1d`。

独立评分与修订关闭情况见 [review.md](review.md)。以上测试不能代替人工审阅、产品实现或真实 G1/G2。

## 产品实施后验证

2026-12-12 在 Windows 本机使用已安装的 Chrome，运行产品服务与构建后的前端。基线浏览器复现两项缺陷：跨任务链接未提示归属错误，迟到的取消响应将已观察到的终态短暂改回运行中。后者的回归用例观察页面状态变化，能捕捉轮询修复前的短暂回退。

- `npm run build`、`npm run typecheck` 均成功。`npm test` 通过 59/59。
- `node tools/test-e2e.mjs workbench.spec` 通过 10/10。历史恢复用例通过产品 API 在临时 SQLite 中创建两项任务与同任务两次 mock Run。其余用例注入响应，覆盖归属、资源锁、草稿、取消与乱序返回。
- 最终合跑 `node tools/test-e2e.mjs workbench.spec fmvp-01.spec fmvp-05.spec session-readiness --workers=2` 通过 29/29，包括原有 19 项回归。日志见 `.scratch/mvp-workbench/w1-final.log`。
- 浏览器启动时通过 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` 指定现有 Chrome。取消刷新用例在用户关闭原生提示后直接检查原文档、URL 和输入，避免等待一次已被用户取消的加载。
- 1440×1000 和 375×812 均通过页面宽度检查。工作台截图随 W1 验收输出到 `.scratch/mvp-workbench/w1-acceptance/`。窄屏当前纵向排列任务列表和详情，完整窄屏操作验收属于 W3。

## 能力边界

本轮已只读执行现有 `readExecutionProfile` / `readReviewProfile`：历史清单 `workos-g1-WyREl3/g1.json` 与 `g2-3931a6e/g2.json` 当前均不匹配。逐项比较结果：执行源码/依赖身份无变化，Node 版本/路径/字节、OS、Helper、验证 Shell 匹配；历史清单绑定的 Codex 可执行文件字节不匹配。因此真实 Agent、Accept、Delivery 当前仍关闭；不能把历史验收或本轮普通 UI 测试当作重新激活依据。

该检查没有调用模型或启动真实 Agent。本轮不增加平台、Agent、外部发布或真实运行权限；若要再次运行 gated 真实 UI 测试，须先按原验证流程为当前 Codex 生成匹配证据，不改旧清单或跳过指纹。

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

## W2 本地验收（2026-12-12）

在 E 盘现有工作树以 W1 提交 `e62d0a6` 为基线，使用已安装的 Windows Chrome 和临时本地服务。浏览器 fixture 为每个 Run 提供独立的证据响应。

| 首轮用例 | W1 实测 |
|---|---|
| 正在验证，结果尚未生成 | 失败。主区已有等待提示，但“运行步骤”中没有可点击的验证按钮，用户无法打开阶段检查。 |
| 切换 Run 后才收到旧证据 | 通过。先显示旧 Run 的命令失败，切到新 Run 后才释放旧请求的超时结果。持续观察新 Run 的可见内容，未出现旧失败、退出码或超时结论。 |

首轮共 2 项，1 项失败、1 项通过。日志与 Playwright trace 在 `.scratch/mvp-workbench/w2-t4-baseline/`。

补测还复现了另一项缺陷。将已结束 Run 的证据请求挂起，W1 在响应返回前已显示“验证命令通过 · 捕获版本一致”。修复后先显示执行已结束，读到同一 Run 的通过结果与匹配版本后才更新结论。该基线现场保存在 `.scratch/mvp-workbench/w2-t4-matrix-baseline/results/`。该目录的后两个用例已读到 T5 构建，未计入 W1 基线。

W2 的浏览器用例覆盖了以下行为。

- 正在验证且结果为空时，验证卡和阶段检查均显示等待。迟到的旧响应、草稿里的命令都不会替换当前 Run 的证据。
- 通过且版本一致、失败且版本一致、通过但版本已变三种组合分别核对冻结命令、退出码和版本结论。失败用例另外展开验证 stdout、stderr，检查两条流的内容，并验证其中没有混入 Agent 的输出。
- 逐一选择五个阶段和五个证据视图，轮询更新结果时保留选择，导航产生的写请求数为零。
- 使用不同的捕获 Diff 和封包 Diff 核对来源。浏览器检查捕获文件名、完整原始内容、基线、HEAD、树和清单哈希，以及空捕获和封包不可读时的区别。
- 已接受的 Run 遇到全局资源或审核读取失败时，交付阶段与审核面板同时标记当前完整性无法确认，保留历史接受决定。读取恢复后才重新允许检查并下载。

本地环境为 Node 24.16.0、npm 11.13.0、已安装的 Windows Chrome。命令日志保存在 `.scratch/mvp-workbench/w2-local-acceptance/`。中间合跑 34/36，两项既有 mock 用例在 5 秒等待结束时仍观察到 running。模拟失败与显式取消用例随后按原断言连续独立复跑 2/2 通过。日志分别为 `browser-first.log` 和 `mock-terminal-repeat.log`。

加入交付阶段读取失败用例后，合跑 36/37，8 项 W2 均通过。剩余失败位于 W1 历史记录的准备步骤，浏览器尚未操作工作台，用例在轮询临时服务时再次遇到 5 秒超时。成功场景需要经过六次 650 ms 的模拟调度及持久化。该用例将准备阶段的等待上限调为 15 秒，仍要求两次 Run 各自达到 `succeeded`，再检查历史恢复和不可变输入。详见 `browser.log`。

随后的合跑中，W1 历史恢复已通过，FMVP-01 再次在 5 秒时看到“模拟运行中”，结果为 36/37。错误现场已看到第二条模拟 Agent 日志，尚未看到终态。对该用例的模拟失败、模拟取消两项终态断言采用同样的 15 秒上限，显式取消与日志断言照常执行。详见 `browser-final.log`。这两处调整只涉及测试等待。

### 最终结果

| 检查 | 结果 | 本地日志 |
|---|---|---|
| `npm run build` | 通过，退出码 0 | `build.log` |
| `npm run typecheck` | 通过，退出码 0 | `typecheck.log` |
| `npm test` | 59/59 通过，0 跳过，退出码 0 | `server.log` |
| `node tools/test-e2e.mjs workbench.spec fmvp-01.spec fmvp-05.spec session-readiness --workers=2` | 37/37 通过，退出码 0。包括 W2 的 8 项、W1 的 10 项、既有普通 UI 的 19 项 | `acceptance.log` |

浏览器使用 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` 指向本机 Chrome，最终报告和用例输出分别保存在验收目录的 `acceptance-html/` 和 `acceptance-results/`。其中 `workbench-W2-captured-file-63bcf-from-the-sealed-review-diff/w2-sealed-and-captured-diffs.png` 展示同一 Run 的封包身份、封存 Diff 与前后捕获。截图使用注入数据。

本轮交付本地只读证据导航与阶段检查。真实 Codex、Accept、Delivery 继续按原有 G1/G2 与服务端检查开放。未重新核验本机 G1/G2，未执行 `fmvp-02/03/04` 三项 gated 浏览器规格。W3 和 V1 留待各自切片。

## W3 本地验收（2026-12-12）

W3 从 E 盘现有分支的 W2 本地提交 `353429c` 开始。所有浏览器测试均使用本地 mock 服务或注入响应。

| W2 基线上的浏览器观察 | 证据 |
|---|---|
| 验证失败时，保存的标准错误藏在折叠区。Agent 先失败且冻结输入含验证命令时，默认打开验证页。 | `.scratch/mvp-workbench/w3-matrix/failure-red.log` |
| 验证已通过且捕获版本一致，随后封包重放检查失败。W2 展示机器原因码和笼统的失败状态，不能直接读出失败环节。 | `.scratch/mvp-workbench/w3-matrix/package-red.log` |
| 打开编辑器后首字段没有获得焦点。保存后编辑器仍展开，没有返回编辑入口。 | `.scratch/mvp-workbench/w3-accessibility/red-165156/results.log` |
| 已接受的历史 Run 没有交付预览入口。 | 同一键盘基线日志 |
| 375px 下长路径、Diff 局部滚动和错误文本已有覆盖并通过。系统请求减少动效时，按钮仍有背景过渡。 | 同一窄屏基线日志 |

四组保护在 W2 基线上已通过，W3 将它们固定为回归用例。全局读取失败后，切换任务或历史 Run 仍限制启动、审核和下载，运行中的 Run 仍能显式请求取消。查看已接受的历史记录时，另一个 Run 的锁仍可定位，交付物后来损坏也保留原决定。上次漂移允许显式重检；当前验证版本不匹配时只能拒绝；旧 G2 身份或不可读的封包关闭审核操作。记录在 `.scratch/mvp-workbench/w3-matrix/rules.log`。

首版实现的 11 项 W3 专项检查通过，既有 37 项浏览器回归也通过。复查又发现显式新建和草稿确认后的导航需要按目的 Task/Run 恢复焦点，补测的基线记录在 `.scratch/mvp-workbench/w3-accessibility/navigation-red-165815/results.log`。首次加载页面应保留原焦点，仅用户操作触发定位。

### W3 最终结果

| 检查 | 实测结果 |
|---|---|
| `npm run build`、`npm run typecheck` | 均通过，退出码 0 |
| `npm test` | 59/59 通过，0 跳过，退出码 0 |
| `node tools/test-e2e.mjs workbench.spec fmvp-01.spec fmvp-05.spec session-readiness --workers=2` | Windows Chrome 合跑 52/52 通过，退出码 0。包括既有 37 项及 W3 新增的 7 项状态与证据检查、8 项键盘与布局检查 |

日志与 HTML 报告在 `.scratch/mvp-workbench/w3-acceptance/`，其中 `browser.log` 对应最终合跑。三种宽度（375、1024、1440px）的截图位于该目录 `results/` 下的 `w3-evidence-*.png`。已验证长 Diff 容器可局部横向滚动，三种宽度的整页都未超出视口。

此轮新增本地只读预览和失败诊断，审核决定及下载继续通过原服务端检查。未重新核验本机 G1/G2，未运行 `fmvp-02/03/04` 的真实 Codex 浏览器规格。V1 的集成验收留待后续切片。

## V1 集成验收（2026-12-12）

本机为 Windows x64 10.0.19045、Node v24.16.0，工作目录为 E 盘现有功能分支。基线为已推送的 W3 提交 `b47bf01`。以下相对文件名位于 `.scratch/mvp-workbench/v1-acceptance/`。

### 离线审计时的本机执行能力（默认 Codex 0.175.0）

| 检查对象 | 结果 |
|---|---|
| 验收清单 | 当前进程未配置 G1/G2。用产品读取函数检查 `verification-output` 中的 10 份 G1 清单，匹配数为 0。另将迁移记录指向的 `fmvp-04/workos-g1-WyREl3/g1.json` 与 `ai-sdk-migration/g2-3931a6e/g2.json` 显式交给临时服务核验。 |
| 匹配的身份项 | 两份清单对应的 Windows、Node 路径及文件哈希、478 项执行依赖与源码指纹、Runner Helper 及验证 Shell 字节一致。完整指纹保存在 `profile.json`。 |
| 失配项 | 记录中的 Codex 为 `0.165.0-alpha.1.2`，绑定 SHA-256 前缀为 `0c09e45b`。同一路径目前的文件哈希前缀为 `c1ef067d`；当前解析的 Codex 路径也已改变，版本为 `0.175.0`，哈希前缀为 `69d0b858`。 |
| 服务端实际响应 | `GET /api/capabilities` 返回 G1/G2 都为 `closed`，`real_execution`、`verification_execution`、`accept`、`accepted_delivery` 均为 `false`。 |
| 未运行项 | `fmvp-02` 的真实执行/取消与 `fmvp-03` 的真实验证都缺少匹配 G1；`fmvp-04` 的真实审核/交付还要求匹配 G2。这三项未运行，本轮未生成新清单。 |

复核命令为 `node .scratch/mvp-workbench/v1-acceptance/check-profile.mjs`，退出码 0。检查只读取本机身份、Codex 版本与临时服务能力，没有启动真实 Agent 任务。

### 浏览器基线与修复

| W3 基线实测 | V1 修改及验证 |
|---|---|
| 第二次启动及切走再返回后，未重新勾选仍发送 `verify:true`。Task 从 v2 保存为 v3 后仍提交 v2。 | 验证选择绑定当前 Task、Run 选择与输入修订，成功启动后清除。检查实际 POST 载荷，所有启动都在浏览器 fixture 内截获。 |
| 首次 POST 返回 503 后，原有显式重试用例通过。 | 继续保留结果不明的请求 ID、执行方式和验证载荷。再次点击才重试，轮询不产生写入。 |
| Task 仍为 ready、最近一次 Run 却失败或中断时，“需处理”遗漏该任务。 | 根据各 Task 的最近一次 Run 筛选；新尝试恢复后退出该筛选，旧失败仍可从历史查看。 |
| 打开 Run A 请求取消，再切到 B 并返回 A。回执无论在离开前还是返回后抵达，A 都会重新出现旧的本页提示。 | 取消反馈只属于发起操作的详情实例。返回同一 Run 时由服务端 Run 与资源事实重建视图。 |

验证选择的基线为 3 项失败、1 项通过，详见 `choice-baseline/browser.log`。筛选及取消的 3 项均在基线失败，日志和 trace 在 `.scratch/mvp-workbench/v1-journeys/red-173225/`。实现见 `apps/web/src/main.tsx`，回归见 `tests/e2e/workbench.spec.mjs` 及 `tests/e2e/fmvp-05.spec.mjs`。

### 最终回归

| 命令 | 实测结果 | 本地记录 |
|---|---|---|
| `npm run build`、`npm run typecheck` | 均通过，退出码 0 | `build.log`、`typecheck.log` |
| `npm test` | 服务端 59/59，0 跳过，退出码 0 | `server.log` |
| `node tools/test-e2e.mjs workbench.spec fmvp-01.spec fmvp-05.spec session-readiness --workers=2` | 普通浏览器用例 59/59，退出码 0，包含 W3 基线 52 项和 V1 新增 7 项 | `browser.log`、`html/index.html` |
| `node tools/test-e2e.mjs workbench.spec fmvp-05.spec -g V1 --workers=2` | 7/7，退出码 0。补强重试场景后重跑了全部 V1 用例：首次 503、切走再返回、显式重试遇到会话 403、再次显式重试成功，三次出站请求的 ID 和载荷一致 | `final-journeys/browser.log`、`final-journeys/html/index.html` |

浏览器使用本机 Chrome，由 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` 指定。三档证据区截图位于 `results/fmvp-05-W3-accessibility-375px-和减少动效下可读取完整长路径、Diff-和错误/w3-evidence-{375,1024,1440}.png`。单独的空任务页布局探针用默认 Chromium 时因本机缺少对应二进制文件而退出 1；指定同一 Chrome 后退出 0，实测尺寸在 `mobile-layout.json`。

离线审计时，可用能力为本地任务与 mock Run、只读历史和证据浏览。单次验证勾选、失败任务筛选、取消反馈归属均有离线浏览器证据。该服务会话的真实执行、真实验证、接受与交付均关闭。设计差项与未验场景逐章列在[实现记录](implementation.md#v1-设计合同核对)。

## Codex 0.177.3 真实验收

2026-12-12，按用户要求改用最新稳定版。验收时 npm 官方 `latest` 为 `0.177.3`。将此版本单独安装在 E 盘 `verification-output/codex-0.177.3/runtime/`，把原生 Windows x64 可执行文件的绝对路径交给原 G1 工具。该文件的 SHA-256 为 `93964f27dbf1e66e88abb933a8dc31e8e8985228ed3a12d001edff8753d082c2`。原 PATH 命令仍为 0.175.0。[npm 官方发行记录](https://registry.npmjs.org/@openai/codex/0.177.3)

验收使用当前工作树、Windows x64、Node v24.16.0、既有 Codex Provider 和 `gpt-6.1-sol`。仓库基线提交为 `b47bf01`；浏览器使用包含 V1 修复的本地构建。一次性仓库、锁、取消和封包检查沿用项目既有工具。下列日志路径均相对于 `verification-output/codex-0.177.3/`。

- G1 实测 18/18，退出码 0。真实 Codex 在一次性仓库完成指定文件修改；已验证真实子进程的取消与超时、双流排空、所有者丢失时持锁、HTTP 启动幂等和冻结验证流程。清单为 `verification-output/fmvp-04/workos-g1-A1DVgR/g1.json`，日志为 `g1-attempt1.log`。
- G2 实测 18/18，退出码 0。交付物检查覆盖同包决定、删除工作副本后重放、对象损坏、版本漂移及恢复。工具将新清单 `g2/g2.json` 绑定到上述 G1。
- 产品的 `readExecutionProfile`、`readReviewProfile` 均接受这对清单。另起临时本地服务并显式提供两份清单，实测 `GET /api/capabilities` 返回 `real_execution`、`verification_execution`、`accept`、`accepted_delivery` 全部为 `true`。可执行文件身份与四项响应见 `candidate.json`、`capabilities.json`。
- 仅配置新 G1 时，真实浏览器 `fmvp-02`、`fmvp-03` 共 2/2 通过，退出码 0。已覆盖真实输出、重开、取消与 owner-loss 持锁，以及冻结命令、前后版本和验证流。报告和截图在 `ui-g1-first-html/`、`ui-g1-first-results/`。
- 同时配置新 G1/G2 时，`fmvp-04` 首轮在读取 Run 状态的 GET 上出现 `ECONNRESET`，退出码 1。当时 SQLite 记录停在 `running/test`，尚未提交审核决定；没有确定连接重置的根因。日志及失败截图在 `ui-g2-first.log`、`ui-g2-first-results/`。使用相同构建、用例及超时，在新的一次性仓库复跑，1/1 通过，退出码 0。已验证服务重开后封包身份相同、删除工作副本后下载字节哈希匹配、源仓离线/恢复、交付物缺失/损坏时保留历史决定。报告与四张截图在 `ui-g2-second-html/`、`ui-g2-second-results/`。

三项真实浏览器用例最终全部通过，0 跳过。这里接受和下载的是一次性测试任务的封包。Founder 候选仍待人工决定。本次仅增加版本验收记录并更新启动说明，沿用前节已通过的服务端及普通浏览器回归，未单独重跑这两套全量测试。

在此工作树启动已验收版本时，可在启动服务的 PowerShell 会话设置以下两项。清单引用此 E 盘安装的确切文件；服务启动及执行仍按原有身份和资源条件检查。

```powershell
$env:WORKOS_G1_EVIDENCE = (Resolve-Path 'verification-output/fmvp-04/workos-g1-A1DVgR/g1.json').Path
$env:WORKOS_G2_EVIDENCE = (Resolve-Path 'verification-output/codex-0.177.3/g2/g2.json').Path
npm start
```

## V1 提交前复核（2026-12-12）

在 E 盘现有工作树重新运行 `npm run build`、`npm run typecheck` 和 `npm test`，退出码均为 0。服务端 59/59 通过，0 跳过。使用本机 Chrome 重跑前述四组普通浏览器规格（`--workers=2`），59/59 通过，含最终版本的 7 项 V1 回归，耗时 3.0 分钟。浏览器日志与报告保存在本机 `.scratch/mvp-workbench/v1-pr-check-d831a3df67e64c20a0920f5928d0c302/`。

本次收尾复用上一节 Codex 0.177.3 的一次性仓库证据，未重跑真实 G1/G2 或三项真实浏览器规格。Founder 真实任务的人工审核已延期，历史候选仍为 `waiting_review`。

## PR #51 审查修复

基线为 `6d077f0`。三条问题均先用旧构建复现，再在修复后的构建上复跑。

| 审查问题 | 回归验证 |
|---|---|
| 首次启动的响应迟到，正在编辑的草稿被卸载 | 挂起 mock 启动响应后修改目标。留在原任务时，页面保留草稿并提供三种离开选项；“保存并继续”只发一次 PATCH，新 Run 仍显示启动时的冻结目标。切到另一任务编辑后，旧响应也不会把页面拉回。 |
| 明确拒绝启动后，模式和单次验证仍锁定 | 首次会话拒绝允许重新选择。收到 503 后手动重试使用同一 ID 和载荷；仓库准备失败或服务端拒绝冻结验证草稿时，可以改用 mock 或重新启动。如果重试仅被会话校验拒绝，仍保留首次请求的 ID 和载荷。 |
| 已封存的包在重放失败后被显示为不存在 | 从阶段检查、概览和交付页读取同一 Run 的封包 ID、哈希与失败原因。原验证结果仍可见，页面只读。另模拟封包记录读取失败、随后恢复且确实没有封包，核对两种提示与写请求数。 |

2026-12-13 最终复核：`npm run build`、`npm run typecheck` 通过，`npm test` 服务端 59/59 通过。使用本机 Chrome 运行 `node tools/test-e2e.mjs workbench.spec fmvp-01.spec fmvp-05.spec session-readiness --workers=2`，普通浏览器 65/65 通过，耗时 3.1 分钟。相对审查基线新增 6 项用例，并扩充了原有的封包重放失败用例。最终 HTML 报告保存在本机 `.scratch/mvp-workbench/pr51-fixes/final-html/`。

在临时服务中显式加载既有 0.177.3 清单，产品身份检查通过，`GET /api/capabilities` 返回真实执行、逐次验证、接受和下载四项均为 `true`。本次只读复核了清单和能力响应。真实 G1/G2、三项真实 Codex 浏览器规格沿用前次验收，Founder 候选仍待人工审核。

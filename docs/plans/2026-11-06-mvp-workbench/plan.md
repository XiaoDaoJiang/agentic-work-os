# MVP 工作台实施计划

**Goal:** 在现有 MVP 上融合任务、执行、证据、审核和恢复体验，交付可日常使用的单用户本地工作台。

**Architecture:** React UI 读取现有 Task/Run/Evidence/Review API；Node 继续负责固定流程，Rust Runner 负责进程事实。Task/Run Schema、执行依赖、同包审核和本机能力条件保持现有合同。只在出现真实复用时提取展示组件。

**Tech Stack:** 已安装 React 19、TypeScript、CSS、Node/SQLite、Playwright 1.52 `.mjs` runner；本次默认不加依赖。

**前置:** 独立设计评审完成并记录十项评分；用户已授权评审优化后继续实施，不重复增加审批。不得把待评审设计标成产品已验收。执行时遵循先可观察 RED→最小实现→GREEN；不自动 commit/push/merge。

## 影响面

- 产品：`apps/web/src/main.tsx`、`apps/web/src/style.css`。视必要性新增一个纯展示模块，不修改执行核心来适应 UI。
- 测试：新增 `tests/e2e/workbench.spec.mjs`，复用 `tools/test-service.mjs`；适配现有 `fmvp-01.spec.mjs`、`fmvp-05.spec.mjs`、`session-readiness.spec.mjs` 的定位只在真实交互迁移必要时进行，保留行为断言。
- 文档：本目录新增 `implementation.md` 记录实际结果；用户现有未提交文档不覆盖。
- 配置/依赖/导出：默认无变更；不新增包、不新增 Schema、不更新历史 Gate。

## 共同检查命令

```powershell
npm run build
node tools/test-e2e.mjs tests/e2e/workbench.spec.mjs
npm run typecheck
npm test
node tools/test-e2e.mjs tests/e2e/fmvp-01.spec.mjs tests/e2e/fmvp-05.spec.mjs tests/e2e/session-readiness.spec.mjs
```

Playwright 浏览器路径使用现有 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` 支持；先确认安装，不复制旧机器路径。普通验证只使用上述显式 spec 列表，不使用无参数 `test:e2e` 或 `npm check` 作为纯模拟检查，因为 runner 继承环境，已设置 G1/G2 时全量命令可能启动真实 Codex。测试数据用 disposable 目录，结束时清理自己的 helper，不碰用户服务或仓库。

真实用例单独执行：`fmvp-02.spec.mjs` 使用匹配 G1；`fmvp-03.spec.mjs` 使用匹配 G1 且 G2 环境变量必须不设置（该用例检验尚未开放 Review）；`fmvp-04.spec.mjs` 需要同时匹配 G1/G2。仅对子进程提供对应环境，不修改用户持久环境。启动前按当前身份读清单，条件不符就记录未运行，不修改旧 manifest。2026-11-06 本轮父 Agent 已查得 Codex 文件字节与历史证据不匹配，真实能力仍关闭；具体见 `verification.md`。

## W1 — 统一工作台垂直切片

### T1. 固定新工作路径的可观察验收

文件：创建 `tests/e2e/workbench.spec.mjs`；只读参考 `fmvp-05.spec.mjs` 的 route fixture、`startTestService`。

1. 用现有 API 创建两个仓库上下文下的 Task，并启动同一 Task 的两次 mock；不启动真实 CLI。
2. 新增用例：仓库/目标筛选保留正确 Task；选择历史 Run 后 URL/冻结目标/历史状态一致；页面刷新仍选择原 Run；手改跨 Task/Run URL 不串证据且禁止写；筛选外持锁对象仍可见。
3. 新增 fixture 用例：waiting_review 同屏有目标、当前阶段、验证、下一步、同包审核；即便 resource-lock=null，waiting_review 仍占用全局活动 Run，不能启动第二次；切到 interrupted 显示当前锁并禁止 Start/Accept/Delivery；Cancel 的既有可用规则不被误伤。
4. 运行 `npm run build` 后运行新文件；记录因新 UI 缺失造成的 RED，不把环境启动失败当 RED。

关键断言样例（按最终可访问名称调整，不能删去语义）：

```javascript
await page.getByLabel('搜索任务').fill('snapshot');
await page.getByRole('button', { name: /查看 Task .*snapshot/ }).click();
await page.getByLabel('运行尝试').selectOption(oldRun.id);
await expect(page.getByTestId('frozen-goal')).toHaveText(oldRun.input_snapshot.task.goal);
await page.reload();
await expect(page.getByTestId('run-id')).toHaveText(oldRun.id);
await expect(page.getByRole('region', { name: '运行结果' })).toBeVisible();
```

### T2. 实现任务工作台与 Run 上下文

文件：`main.tsx`、`style.css`。

1. 保留 `api/readSession` 和所有现有异步保护；用现有 Task 数组派生仓库选项与筛选。
2. 将营销式 intro 收为紧凑工具栏；任务列表和主内容两区，资源状态始终可见；新建/编辑保持原表单校验和快照文案。
3. 增加显式运行尝试选择；继续使用 `#task=...&run=...`。验证 Task 与 Run 归属，错误组合显示说明与正确对象入口。筛选不得自动切走已打开的历史 Run；给“清除筛选”入口，全局锁不随筛选隐藏。
4. 将现有 RunDetail / ReviewPanel 组织进命名结果区域；顶部直接回答目标、状态、下一步，日志/原始事实按需展开。
5. 给脏表单导航加“保存并继续 / 放弃修改 / 留在当前任务”，保存失败保留草稿；新增三个分支、浏览器前进/后退和刷新提示的观察用例。草稿不进入旧 Run 快照。
6. 运行新用例与 `typecheck`；修复到 GREEN。拍 1440 与 375px 截图用于人工检查。

### T3. 保持所有既有安全动作与刷新语义

文件：同上；回归 `fmvp-01/05/session-readiness`。

1. 运行普通 UI 回归，重点检查显式取消、写超时不自动重放、过期读取禁用、迟到历史响应、Task 编辑与不可变快照。补充取消 RED：延迟 POST 时只有本页 pending；POST 200 返回 running 后仍持锁；随后 GET cancelled 才显示确认；GET interrupted 保持锁；请求失败允许显式重试且不自动 POST；自然退出竞态展示服务端结果；刷新后不恢复虚构取消请求历史。
2. 若页面结构变化，改 locator 指向同一用户行为，不弱化状态/版本/写次数断言。
3. 草稿 RED 明确断言：切任务选择“留在”保持输入和 URL；“放弃”才切换且无 PATCH；“保存并继续”只有 PATCH 成功后导航，失败仍保留原输入；浏览器 back/forward 同样保护；刷新触发 beforeunload。手改 `task=A&run=B` 时不显示 B 的证据于 A、不发写请求，修复链接后才恢复；仓库筛选外全局锁仍可定位。
4. 完成 W1 报告，逐项记录新路径已覆盖与真实能力仍受 Gate 约束。

## W2 — 证据阅读和阶段检查

### T4. 写证据身份与不完整状态用例

文件：`workbench.spec.mjs`。

1. fixture 覆盖验证通过/失败/版本 changed/无结果、before/after capture、空 Diff、特殊文件名和未知内容；明确断言 `state=running, phase=test, verification=null` 时主验证区与阶段检查区都显示等待结果，不能出现 exit 0/passed/version match。
2. 断言选中阶段只切换检查内容，不产生 POST；切换 Run 清空旧证据；未读取不能显示绿色完成。
3. 断言最终 Diff 来自同一 ReviewContext，不能用当前工作副本替代；记录 RED。

### T5. 实现阶段检查、变更与验证阅读

文件：`main.tsx`、`style.css`；必要时新增纯展示组件文件，保持 API 处理在现有边界。

1. 五阶段是只读导航：阶段输入来自 frozen snapshot，输出来自 stages/captures/verification/logs 的已取得事实。
2. 构建证据导航（概览/变更/验证/输出/交付）；用户选择持久于当前 Run，轮询不抢视图。用 button + `aria-current` 或完整 ARIA tabs。
3. 用捕获 entries 展示文件清单，同时提供完整原始 Diff。仅在可靠解析完成且有异常输入测试时增加按文件定位；不识别内容必须仍可读取。
4. 验证卡分别显示命令、结果、退出、版本；Review 保留原封包检查与幂等决定。
5. 跑 T4 + W1 用例并记录 GREEN。

## W3 — 异常、恢复和可访问性

### T6. 收口完整状态矩阵

文件：`workbench.spec.mjs`、`main.tsx`、`style.css`。

1. 增加/复用 tests/e2e/fmvp-05 的 stale/unknown/owner-loss/drift/损坏/旧 profile 场景；先核对旧用例已覆盖什么，只补缺口。
2. 新增“历史已接受 + 当前损坏”、“选择历史时另一个 Run 持锁”、“Reject 与 Accept 不同禁用条件”的 UI 断言；全局读取失联后跨 Task/历史导航仍关闭 Start/Review/Delivery，仅新的成功读取恢复，显式 Cancel 保持可用。保存表单、放弃修改和关闭交付预览后焦点必须落在仍连接 DOM 的预期按钮。
3. 失败优先呈现相关证据，保留错误文字和恢复路径；不增加解锁/强制接受按钮。
4. 执行键盘全路径、焦点返回、375px 长内容、减少动效检查。默认不新增快捷键，避免与输入冲突。
5. 跑全部普通 UI 回归、类型检查、服务端测试、构建；只在新增变化或失败时重复检查。

## V1 — 集成验收与交付记录

### T7. 核对当前能力和真实用例的适用范围

文件：新增本目录 `implementation.md`，只读 `docs/mvp/07-ai-sdk-migration.md` 和现有验证脚本。

1. 按当前精确代码/依赖/Node/Codex/Helper 身份确认本机 G1/G2 是否仍匹配；不把历史日志当当前有效。UI-only 变更不主动改执行身份合同。
2. 满足既有前置时，按现有工具执行受影响真实 UI 验收；否则记录具体未运行原因，保留关闭能力，不通过 mock 假装真实 PASS。
3. 汇总文件、测试数与真实退出码、截图路径、未运行项、能力状态和已知限制。复核 git diff，保留原用户脏文件。
4. 对照 `design.md` 全量完成审计与路线图逐项标记；外部发布/合并/人类接受真实候选均不自动执行。

## 停止与回退

发现安全条件丢失、假成功、跨 Run 证据混用时先修复，再推进下一切片。UI 改动可按功能分支差异回退，不迁移/删除数据。任何真实执行资源 unknown 继续持锁，不因测试/开发便利强制清理用户资源。

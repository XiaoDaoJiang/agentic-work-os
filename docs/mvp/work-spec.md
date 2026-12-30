# 普通工作可执行规格

测试入口与真实模型使用条件见[测试分层与 Agent 验收](agent-testing.md)。

| 场景 | 测试 |
| --- | --- |
| 成果封存与重放 | [封存](../../apps/server/test/artifact-store.test.mjs) · [版本采集](../../apps/server/test/git-result-tree.test.mjs) · [独立重放](../../apps/server/test/change-package-replay.test.mjs) · [验收完整性](../../apps/server/test/delivery-integrity-change-package.test.mjs) |
| Web 入口和执行边界 | [运行约定](web-runtime.md) · [目录访问](../../apps/server/test/directory-picker.test.mjs) · [Node Runner](../../tools/node-runner.test.mjs) |
| 从新建到重开 | [本机请求](../../apps/server/test/work-journey.test.mjs) |
| 状态、接续版本与可用操作 | [领域规则](../../apps/server/test/work-domain.test.mjs) |
| 重试、改稿、历史、验收与交付 | [工作服务](../../apps/server/test/work-service.test.mjs) |
| 请求已经写入，回包前重启 | [各断点重开两次，核对起稿版本、材料、决定和资源锁](../../apps/server/test/work-recovery.test.mjs) · [核对原提交和确认成果](../../tests/e2e/studio-input.spec.mjs) |
| 更换执行驱动后，哪些规则仍由工作台决定 | [Codex 合成服务与中性驱动的共用用例](../../apps/server/test/work-driver-contract.test.mjs) · [进度和回答](../../apps/server/test/work-output.test.mjs) |
| PC Web 核对待处理的报价 | [只读查询](../../apps/server/test/api.test.mjs) · [断线前后不重复开工](../../apps/server/test/work-recovery.test.mjs) · [按项目和版次辨认原稿](../../tests/e2e/studio-input.spec.mjs) |
| PC Web 查找与组合材料 | [金额显示与查找](../../tests/e2e/studio-find.spec.mjs) · [两种选用顺序都按同一项目核对](../../tests/e2e/studio-practices.spec.mjs) |
| 同时待验收与执行占用 | [执行位置](../../apps/server/test/work-slots.test.mjs) |
| 查明原提交、起稿与验收决定 | [独立轨迹查询、v1 续读与冲突](../../apps/server/test/work-handoff.test.mjs) · [并发提问、重开、撤权与观察故障](../../apps/server/test/work-recovery.test.mjs) |
| 交接与撤权 | [版本](../../apps/server/test/work-handoff.test.mjs) · [授权](../../apps/server/test/work-link.test.mjs) |
| 用一份文字成果开始新工作 | [同文异源、权限与改稿](../../apps/server/test/work-service.test.mjs) · [受控驱动接收与断线](../../apps/server/test/work-driver-contract.test.mjs) · [选用、移除、改写](../../tests/e2e/studio-find.spec.mjs) · [跨页变更和重试](../../tests/e2e/studio-input.spec.mjs) |
| 归属、提问与做法 | [组织](../../apps/server/test/work-organization.test.mjs) · [交互](../../apps/server/test/work-interactions.test.mjs) · [评估](../../apps/server/test/work-evaluation.test.mjs) |
| 主目录、Local 和 Worktree | [执行位置与工作树](../../apps/server/test/real-preflight.test.mjs) · [单一输入、目录与草稿](../../tests/e2e/studio-placement.spec.mjs) · [目录分组与重试](../../tests/e2e/studio-project.spec.mjs) |
| 页面、键盘与跨页冲突 | [浏览器用例](../../tests/e2e/) |

## 开发定位

[工作、尝试、成果与决定](../../apps/server/src/work-contract.ts) · [状态与操作](../../apps/server/src/work-domain.ts) · [交接](../../apps/server/src/work-handoff.ts) · [工作轨迹与活动](../../apps/server/src/work-trace.ts) · [归属与引用](../../apps/server/src/work-organization.ts) · [提问与授权](../../apps/server/src/work-interactions.ts) · [做法](../../apps/server/src/work-practices.ts)

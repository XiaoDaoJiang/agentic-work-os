# Agentic Work OS

README 只介绍项目和当前特性。操作场景写入行为规格或验收文档。

用自然中文说明用户能看到的变化、实测结果和未验证项。以当前任务为限，保留用户改动和历史验收证据。

真实执行和交付只按本机匹配的验收证据开放。未经明确授权，不动用户原目录，不发布。开发分支的 PR 目标为 `mvp/founder-foundation`，不直接写 main，不自动合并。

## 测试

- 改代码前先写清可观察结果，修缺陷先复现。按改动选层，跨层取并集。T0 验规则，T1 验 Web/API，T2 用合成任务验真实进程、Git 和交付，T3 用协议替身验 SDK。用 `node tools/test-levels.mjs --list` 查入口。
- 日常只跑离线测试。改完跑 `npm run check:changed`，交付候选跑 `npm run check`。只有文档改动时核对链接和命令即可。
- 新增用例、选择 Mock 边界、排查跳过或涉及 G1/G2、真实 Agent、体验评测时，先读[分层与验收规则](docs/mvp/agent-testing.md)。真实调用需要用户明确授权，先跑 `node tools/test-levels.mjs preflight`，只在一次性目录执行获准场景。
- 交接时列出执行的层、通过和失败、跳过原因、是否调用真实模型。未验证的能力保留关闭状态。

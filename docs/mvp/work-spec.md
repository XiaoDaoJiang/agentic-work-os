# 普通工作可执行规格

| 场景 | 测试 |
| --- | --- |
| 从新建到重开 | [本机请求](../../apps/server/test/work-journey.test.mjs) |
| 状态、接续版本与可用操作 | [领域规则](../../apps/server/test/work-domain.test.mjs) |
| 重试、改稿、历史、验收与交付 | [工作服务](../../apps/server/test/work-service.test.mjs) |
| 同时待验收与执行占用 | [执行位置](../../apps/server/test/work-slots.test.mjs) |
| 交接与撤权 | [版本](../../apps/server/test/work-handoff.test.mjs) · [授权](../../apps/server/test/work-link.test.mjs) |
| 归属、提问与做法 | [组织](../../apps/server/test/work-organization.test.mjs) · [交互](../../apps/server/test/work-interactions.test.mjs) · [评估](../../apps/server/test/work-evaluation.test.mjs) |
| 页面、键盘与跨页冲突 | [浏览器用例](../../tests/e2e/) |

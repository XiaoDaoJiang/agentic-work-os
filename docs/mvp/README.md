# 工作台

[使用说明](../../README.md) · [工作台术语](../../GLOSSARY.md) · [可执行规格](work-spec.md) · [开发检查](../development-quality.md) · [能力开放范围](00-founder-mvp-scope.md)

[实施与验收](../plans/2026-12-26-workbench-v2/implementation.md) · [工作台复核](../plans/2026-12-27-mvp2-review.md)

[2.0 验收优化 · Local 与 Worktree](../plans/2026-12-28-local-worktree.md) 支持在新工作里选择文件夹与执行位置。标注入口只演示流程，真实启动和交付按本机构建的验证记录开放。

## 3.2 · PC Web 工作台

[并排推进会话，沿工作图查回每条引用](mvp32-spec.md) · 原始规格，正式工作台整合和人工验收待完成。

[交互规则](work-interaction.md) · [原型源文件](session-layout/index.html) · [整合交接快照](mvp32-workbench-handoff.md)

原型基于本仓库的会话布局样例，结合 apps/web/src 下的 prototype-session 样式与交互。交接文档中的路径和分支反映合并前的状态，重建原型已无需外部 AWOS Home 目录。正式首页尚未切换。

- 安装依赖后在独立工作树运行 `npm run prototype`，打开 [四区并看](http://127.0.0.1:4326/?layout=four)。底部可切换读书会、软件维护、游戏开发和七天旅行。
- 离线复核需本机 Chrome。运行 `node tools/build-prototype.mjs` 后运行 `node docs/mvp/session-layout/verify.mjs`。双击 `apps/web/dist/AWOS-prototype.html` 可离线体验，刷新会重置。
- 原型与正常构建共用输出目录。切回正式页面前运行 `npm run build`。

## 3.1 · PC Web 工作台

设计、评审界面或编写验收用例时，先看[用户何时需要知道什么](work-interaction.md)。

[工作模型与协作边界](work-model.md) · [事件、追踪与实现替换](work-tracing.md) · [3.1 计划](../plans/2026-12-29-mvp31.md) · [3.1 离线复核](../plans/2026-12-30-mvp31-review.md) · [3.0 已验证范围](../plans/2026-12-29-mvp3-review.md)

## 原始切片验收快照

> 更新：2026-10-30
> 授权：FOUNDER_MVP_DEVELOPMENT_ALLOWED  
> 实现状态：FMVP-01 至 FMVP-06 DONE，限定已验收 Windows 本机 profile
> 后续：人工审核本次真实候选，再由下一项真实工作决定迭代；真实 Accept / Delivery 仅当前 G1/G2 同时匹配时开放
> 执行栈：已迁移 AI SDK + Codex App Server；新 profile 的验收、启动与旧候选只读边界见[迁移记录](./07-ai-sdk-migration.md)。

| 项目 | 状态 |
|---|---|
| 写产品 UI / 本地可迁移模型 / WWA / 切片实施计划 | ALLOWED |
| Task + mock Run 产品实现 | DONE；启动方式见根 README，证据见 FMVP-01 验收记录 |
| 真实 Codex 产品接入 | DONE；当前 Windows profile 的 G1 与应用/真实 UI 已验收，见 [FMVP-02](./02-fmvp-02-implementation.md) |
| 单次 Verification 与版本明确的 Diff | DONE；真实命令、前后捕获、异常与重开读取已验收，见 [FMVP-03](./03-fmvp-03-implementation.md) |
| 对用户开放真实 Agent / Verification | GATED；默认关闭，仅匹配当前本地 G1 manifest 时开放当前 profile，验证还需逐次明确选择 |
| 封存交付物与 Human Review | DONE；[FMVP-04](./04-fmvp-04-implementation.md)含完整G2与真实浏览器证据 |
| 对用户开放真实 Accept / Accepted Delivery | GATED；默认关闭，当前G1/G2同时匹配才开放；不外推其他平台 |
| 重开恢复与历史解释 | DONE；[FMVP-05](./05-fmvp-05-implementation.md)包含18项UI回归、真实恢复及交付损坏检查 |
| Founder 真实任务与摩擦修正 | DONE；[FMVP-06](./06-fmvp-06-implementation.md)包含真实四次尝试、最终4项验证与可审核封包，尚无人类接受或第二项任务 |
| 外部发布 | NOT_AUTHORIZED；不是本次分支准备范围 |

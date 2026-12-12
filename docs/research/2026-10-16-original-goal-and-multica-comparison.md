# Agentic Work OS 最初目标与 Multica 对照

日期：2026-10-16。用途：决定后续开发投入；不修改既有 MVP 授权、Gate、历史记录或能力开关。

结论：两者在问题、产品对象和核心使用路径上高度重合。Multica 已是原始设计中明确列出的参考项目。继续自建应由具体使用缺口支撑，不能只靠“项目原生”“可观察”“人工审核”等共同主张。当前可进一步验证的方向是轻量本地使用、权限默认策略，以及审核与可重放交付物之间的严格绑定；这些尚不构成已验证的产品优势。

## 最初目标与后续收敛

2026-08-24 的[项目上下文](../pm/00-project-context.md)定义了三个相连的平面：Project/Task 保存意图与状态，Workflow 组织确定性流程，Agent Runtime 执行推理工作。执行事件、产物、审批和经验再沉淀回项目。发起问题是需求、Issue、Git、CLI Session、测试与结果回写分散，人要反复携带上下文、观察进度和核对结果。

第一用户是使用现有本地 Coding Agent、脚本和项目工具的个人开发者或技术负责人。原始目标还包括可插拔 Agent、人工干预、审计，以及将经验转成 Context、Decision、Skill、Workflow 等可复用资产。后者是长期方向，并非首版必须完整实现。

该文件第 10 节已经把 Multica 列为最接近“Agent 团队工作与执行控制面”的参考，明确列出 Project/Issue/Task/Run、Local/Remote Daemon、Runtime Adapter、Session Resume、Leader/Child Issue 和 Agent 长期成员身份。因此，这次比较是在重新检查最初参考项目的替代程度。

[2026-08-25 PRD](../pm/20-mvp-prd.md)把 Core Job 收敛为：将真实代码任务交给 Coding Agent，稍后回来准确知道做了什么、是否完成、是否值得接受。固定流程为 `prepare → agent → test → review → complete`，通用 Workflow 暂缓。

[Founder MVP 范围修订](../mvp/00-founder-mvp-scope.md)继续缩小投入：单用户、本地 Web、一个 Codex Adapter、全局一个活动 Run。Project 先作为仓库上下文；暂不建设多人、多 Runtime、Remote Runner、Memory、Collaboration、自主调度和通用 Workflow。目标是发起者处理一个真实任务后，愿意继续处理下一项。

这条演变保留了原始目标中的一次工作闭环，但将团队协作、流程平台和能力沉淀延后。当前工程中的进程归属、drain、seal/replay 等是可靠完成这条路径的约束；其实现难度不能自行证明用户愿意使用。

## 相似度对照

Multica 源码参考固定为 [`9f82479231b2d34544cd1193cd0b4fd386f6e7bc`](https://github.com/multica-ai/multica/tree/9f82479231b2d34544cd1193cd0b4fd386f6e7bc)，提交时间 2026-10-16T07:01:27Z。官网文档可能继续变化。

| 维度 | 本项目原始或当前目标 | Multica 公开资料 | 判断 |
|---|---|---|---|
| 解决的问题 | 串起意图、执行、结果和决定，减少上下文重建 | 同样强调从孤立终端和会话转到关联的工作历史 | 高度重合 |
| 工作对象 | Project、Task、Run、Event、Artifact | Project、Issue、Agent、Run、评论与附件 | 高度重合；名称不同不构成差异 |
| 执行方式 | 复用本机 CLI 与登录态，首个 Codex | Daemon 驱动现有 CLI，包含 Codex | 高度重合；本地执行不是独有 |
| 观察和干预 | 输出、状态、取消、历史，后续按能力开放 | 流式 transcript、停止、重试、运行历史 | 高度重合；保证强度须另测 |
| 审核 | 同 Run 的封存 Package，绑定 ID/hash 后 Accept | Issue review、评论、交付附件、Git PR 流程 | 都有人审，具体接受契约不同 |
| 部署负担 | 当前 Node/React/SQLite 单机应用 | Go 后端、PostgreSQL、Web/桌面与 Daemon，可自托管 | 当前 MVP 更小，尚未实测安装和维护成本 |
| 团队和多 Agent | 原始长期方向；当前明确延后 | Agent 团队身份、Squad、多人、多个 Runtime | Multica 更接近原始广义愿景 |
| 经验沉淀 | 长期希望形成知识、Skill、Workflow | 有 Skills 与共享项目上下文，Vision 强调历史延续 | 方向重合，不能直接当差异化 |

外部依据：[README](https://github.com/multica-ai/multica/blob/9f82479231b2d34544cd1193cd0b4fd386f6e7bc/README.md)、[Vision](https://github.com/multica-ai/multica/blob/9f82479231b2d34544cd1193cd0b4fd386f6e7bc/VISION.md)、[Issues](https://multica.ai/docs/issues)、[Runs](https://multica.ai/docs/tasks)。Vision 自身说明它描述未来方向，不能当作现有功能清单。

不提供“相似度百分比”：没有可复现的权重或测量方法。可以确定的是，它是直接替代候选；不能用少量模型名称或技术栈差别降低这种重合。

## 可能影响选择的差异

### 权限默认策略

Multica 的[安全模型](https://multica.ai/docs/security-model)明确说明，默认使用 Daemon 所属 OS 用户权限，自动批准，通常不启用文件系统沙箱。Codex 默认 `danger-full-access`；Windows 显式配置原生 sandbox 时可保留 `workspace-write`。它建议将隔离边界放在专用用户、容器或 VM 外层。

本项目的 [G1 范围](../mvp/00-founder-mvp-scope.md)要求保留 Agent 原生权限限制，禁止危险的默认全权限绕过；[诊断 Adapter](../../apps/server/src/codex-adapter.ts)当前固定 `workspace-write`。两者都不能把独立 working directory 当作 Sandbox。该差别涉及开箱即用的权限选择，不等于本项目已证明全面安全。

### 审核与交付的绑定

本项目要求 Review 指向同 Run 的 sealed Change Package，验证 hash、base revision、result tree 和 replay；源 Workspace 删除后仍能重建结果。未知资源、损坏或 unresolved drift 阻止 Accept。历史接受和当前交付完整性分开记录。相应候选已在 [change-package](../../experiments/milestone-0/src/change-package.mjs)、[replay](../../experiments/milestone-0/src/change-package-replay.mjs)和 [delivery-integrity](../../experiments/milestone-0/src/delivery-integrity.mjs)中存在，产品 G2 尚未开放。

Multica 的 Issues 文档允许成员和 Agent 直接变更状态，没有固定状态流；通常由人确认 done，也可根据关联 PR merge 更新。其已检查的 Issue、附件和交付文件路径中，未确认存在与上述同等的 sealed/hash/drift/replay Accept 门槛。这个有限检查结果不能扩展成“Multica 没有可靠交付”，Git commit/PR 本身也能承载持久交付。

对应源码：[Issue 状态约定](https://github.com/multica-ai/multica/blob/9f82479231b2d34544cd1193cd0b4fd386f6e7bc/apps/docs/content/docs/issues.mdx#L64-L72)、[运行提示词](https://github.com/multica-ai/multica/blob/9f82479231b2d34544cd1193cd0b4fd386f6e7bc/server/internal/daemon/execenv/runtime_config_sections.go#L595-L615)、[交付附件整理](https://github.com/multica-ai/multica/blob/9f82479231b2d34544cd1193cd0b4fd386f6e7bc/packages/core/attachments/deliverables.ts)。

### 取消与恢复

本项目要求未确认进程边界停止和输出 drain 时保持 interrupted/持锁，禁止自动重试。Multica 已有停止、恢复和重试机制；Codex 实现中也有 interrupt、cleanup confirmation 及未确认清理时不重试的处理。因此“有可靠取消”不能直接当作独有卖点。当前只支持合同和源码层面对照，谁在具体 Windows 故障场景中更可靠，需要同条件实际验证。

对应源码：[Codex 取消与清理](https://github.com/multica-ai/multica/blob/9f82479231b2d34544cd1193cd0b4fd386f6e7bc/server/pkg/agent/codex.go#L1370-L1541)、[Codex App Server 启动](https://github.com/multica-ai/multica/blob/9f82479231b2d34544cd1193cd0b4fd386f6e7bc/server/pkg/agent/codex.go#L375-L403)、[沙箱策略选择](https://github.com/multica-ai/multica/blob/9f82479231b2d34544cd1193cd0b4fd386f6e7bc/server/internal/daemon/execenv/codex_sandbox.go#L153-L194)。其 helper command 的进程树工具不能自动证明所有 Agent 进程有相同边界。

### 使用现成系统与继续建设

若主要需求是“任务分配给现有 CLI、看进度、回来审核”，Multica 应优先作为试用候选。若实际使用表明其服务组件、权限默认策略或交付语义带来无法接受的成本，才有更具体的自建理由。团队协作和多 Agent 若重新成为首要目标，应先评估采用或扩展 Multica，避免继续补齐相同平台功能。

## 后续投入建议

下一步建议先做一次同任务替代验证，而不是立即扩大开发。以下是建议，尚未执行或得到安装授权。

1. 选择一项原本就要处理、包含代码修改和验收命令的真实任务，在一次性工作副本中评估 Multica。
2. 观察离开再返回后，能否只靠界面判断目标、当前状态、实际变更、测试结果、未决问题和下一步。
3. 记录上下文录入、运行配置、Review、手工交付和维护部署的实际成本。区分功能缺失、配置可解决和必须修改源码。
4. 将必要的取消、重启、失联与交付物恢复场景单独验证；正常路径成功不能代替这些结论。
5. 仅当具体缺口影响真实使用，且独立最小应用比配置或扩展现成项目更划算时，继续对应 MVP 切片。若现成项目满足主要目标，采用它也符合最初减少协调成本的目的。

可用于后续核对的一句话目标：让个人开发者把真实代码任务交给现有本地 Agent，稍后回来能理解进度、检查证据并取得被接受的交付物，以可接受的配置和维护成本继续下一项任务。这是本次分析的归纳，不替换已接受范围。

## 采用代码前的许可证条件

固定版本的 [LICENSE](https://github.com/multica-ai/multica/blob/9f82479231b2d34544cd1193cd0b4fd386f6e7bc/LICENSE)由 Apache 2.0 正文和附加条件共同构成，不能按纯 Apache 2.0 使用：单组织内部使用不要求商业许可；面向第三方提供托管服务或商业产品嵌入受商业许可条件限制；界面品牌和无界面使用的署名也有要求。个人试用、公开 fork、商业嵌入不是同一类动作，后续采用须按具体用途核对全文。

## 当前证据边界

本项目核对基线为 `ad64b49c2ee15445b351276dca363e43909a5ec9`。本轮读取了当前范围、原始目标、PRD、交接与实现状态，并核查服务端能力开关：目前产品开放 Task 和 mock Run；真实执行、Verification、Accept 和 Accepted Delivery 仍关闭。历史验收记录未在本轮重跑。

本轮只新增本研究笔记，不改产品、依赖、Gate 或历史记录。不安装或运行 Multica，不调用真实 Agent，不作性能、跨平台或安全保证结论。

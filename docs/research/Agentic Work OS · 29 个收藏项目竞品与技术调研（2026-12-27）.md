调研日期：2026-12-27（北京时间）｜范围：[GitHub Star 清单](https://github.com/stars/XiaoDaoJiang/lists/agentic-work-os) 全部 29 个项目｜AWOS 对照基线：[main · cbf3916](https://github.com/XiaoDaoJiang/agentic-work-os/commit/cbf3916b0ee9bf3b8d2f3c145508b7c1476fee53)。

# 一、执行摘要与战略判断

**建议继续发展 Agentic Work OS，但把产品竞争轴从“能够调用多少个 Agent”收紧为“可以稳定地承担多少项真实项目任务，并留下可检验的交付和知识”。** 当前多 Agent 入口、跨设备会话和通用 Agent 框架已经非常拥挤。AWOS 应当把这些看作可选择的运行能力，而非最终产品本身。

收藏清单包含四类东西：交付与开发工作台、Agent Runtime/Harness 和研究方法、通用 Agent 应用框架、项目与协作体验。它们的市场定位并不相同。将所有项目放在一条星数榜或追求所有功能，容易导致同时复刻 IDE、项目管理、消息系统、Agent 框架和分布式平台。

优先关注五个问题：任务从何处产生、Run 如何恢复、执行环境如何控制、交付如何审核、结果如何积累并复用。让不同框架和应用各自承担合适的职责；不要将 provider 或会话状态当作项目事实的唯一来源。

# 二、AWOS 的当前产品基线

在固定主线 cbf3916，AWOS 是项目原生的人机协作控制面，Node/TypeScript 本地 Web monorepo（server/web），Windows 为最先验收环境。Task 记录目标和完成标准；Run 记录一次独立冻结输入；现有 Rust Runner 控制子进程，Node driver 经 AI SDK 和 Codex App Server 调用真实 Agent；独立 Git 工作副本、Verification、sealed Change Package 和人工 Accept 组成同次证据链。历史证据、当前能力许可、Task 完成和推送发布是不同事实。[产品原则](https://github.com/XiaoDaoJiang/agentic-work-os/blob/cbf3916b0ee9bf3b8d2f3c145508b7c1476fee53/docs/project-principles.md) · [MVP 合同](https://github.com/XiaoDaoJiang/agentic-work-os/blob/cbf3916b0ee9bf3b8d2f3c145508b7c1476fee53/docs/mvp/00-founder-mvp-scope.md) · [AI SDK 迁移记录](https://github.com/XiaoDaoJiang/agentic-work-os/blob/cbf3916b0ee9bf3b8d2f3c145508b7c1476fee53/docs/mvp/07-ai-sdk-migration.md)。

12 月 24 日已有一个真实 Founder 自用闭环：在 375px 窄屏修复两个创建按钮，人工下载并接受对应封包；报告记载结果树与回放一致（#54）。这使“没有一次真实验收”的历史判断过时，但尚不证明独立开发者复用、跨平台或 Product Gate。随后 #56 引入保留式工作副本清理；该当前头未重新取得真实 Windows G1/G2。[自用记录](https://github.com/XiaoDaoJiang/agentic-work-os/blob/7de2cffbf89b578cbe327ce9612ddc2636efbfd5/docs/plans/2026-11-06-mvp-workbench/2026-12-24-windows-self-use.md) · [#54](https://github.com/XiaoDaoJiang/agentic-work-os/pull/54) · [#56](https://github.com/XiaoDaoJiang/agentic-work-os/pull/56)。

研究与采用是两个不同决策：现有范围为单用户、本地、一个真实 Adapter、全局一个活动 Run、固定工作路径。G1 是真实执行条件、G2 是接受及交付条件，G3 才是外部发布许可。以下候选不会自动改变这些规则。

# 三、评价方法

每项按同样的决策问题展开：项目类型、公开功能/机制、部署和替换成本、具体借鉴点和不宜照搬的能力。优先级定义：P0＝立即作为研究或设计决策输入（不代表依赖或新增功能）；P1＝当前能力验证后值得做隔离技术试验；P2＝出现对应使用痛点再深入；P3＝暂作观察或学习资料。星数为收藏页面在调研时的快照，仅表关注度，不参与质量、可靠性或采纳打分。所有外部项目均为文档/源码证据的案头研究，本轮没有下载安装、运行 Agent、跨平台压测或评估许可证合规。

# 四、直接竞品：开发工作台与多 Agent 控制（7 项）

这些项目最接近 AWOS 的使用场景。T3 Code、Paseo、Orca 强在多会话/多工作区和远程控制；PiDone、LoopForge 更接近任务到交付的工作组织。前者是体验与 Runtime 调度标杆，后者是产品定位压力最大的候选。

## 01. T3 Code｜会话与运行时架构标杆 · P0

[pingdotgg/t3code](https://github.com/pingdotgg/t3code) · 113,627 Stars · MIT。跨桌面/手机/网页的 coding-agent 控制面，复用原生 CLI 与 ACP，支持独立 Git 工作树、跨 Agent 交接、Diff 和 Git/PR 操作。官方架构说明 server 管理 workspace、provider、Git、checkpoint；provider-capability 解耦 client；事件和投影、command receipt、outbox 事务绑定，外部副作用另执行；区分一次 turn 结束和 checkpoint/PR 状态收敛。Windows/macOS/Linux 桌面为官方支持方向。\
**可借鉴：** Run 事件去重、命令幂等回执、失联不可伪装恢复、可回滚会话与 Git 版本的联合判定。借鉴原理而不整体引入事件溯源架构。AWOS 仍以 Task、独立验证、人工接受与封存包为主，不把线程或 PR 状态当作交付完成。→ [架构](https://github.com/pingdotgg/t3code/blob/main/docs/internals/01_architecture.md)。

## 02. PiDone｜任务原生的轻量直接竞品 · P0

[pphboy/pidone](https://github.com/pphboy/pidone) · 106 Stars · Apache-2.0。Node 24、React/Vite、Fastify、SQLite/Drizzle、Pi Agent、OpenSpec。Main 澄清需求并形成提案，经人工批准后 TaskLead 分配 Worker；每任务独立 worktree，独立验证、修复再检查、Git 与任务材料可追踪。文档列 Windows x64、Linux、macOS，服务重启标记中断，工作树不是沙箱。小规模项目，演示截图不等于真实交付证据。\
**可借鉴：** Project/Proposal/Task/验收材料对应关系、角色职责而非强绑定模型、保留原始需求上下文。AWOS 无需强制 OpenSpec 或迁移到 Pi；关键比较是相同真实需求下谁能更低成本形成有效、可接受的交付。→ [依赖清单](https://github.com/pphboy/pidone/blob/main/package.json)。

## 03. LoopForge｜需求到工程交付的流程竞品 · P0

[Tencent/LoopForge](https://github.com/Tencent/LoopForge) · 7,165 Stars · MIT。Main Bot 探索、LOOP 固化交付、版本化角色与人审；支持 Agent/Script/Human gate/Sub-LOOP/Preview 节点、条件合流、回退重试、工件、审批收件箱与 Git PR/MR 跟踪。Go 服务、Web、MySQL、Docker；当前 README 说明 LoopForge Local CLI 已弃用，宿主 Docker socket 模式适合可信团队而非敌对多租户，原生 Windows 运行未确认。\
**可借鉴：** 把探索产生的需求变为可审查的交付、版本化执行角色、确定性脚本节点与人工门禁、失败回退及工件记录。现阶段不要上完整 DAG 编辑器、多服务部署、自动合并，也不要将角色执行成功等同人工接受。→ [验证说明](https://github.com/Tencent/LoopForge/blob/main/docs/validation.md) · [交付模型测试](https://github.com/Tencent/LoopForge/blob/main/e2e/api/45-delivery-model.test.mjs)。

## 04. Paseo｜原生 Agent 编排与跨设备 · P0

[getpaseo/paseo](https://github.com/getpaseo/paseo) · 29,003 Stars · Apache-2.0。以本地/远端 daemon 统一桌面、移动、Web、CLI，复用用户本机 Agent CLI/订阅，通过工作树管理任务、启动跨 provider 子 Agent，集成终端、浏览器、Diff、移动审批、SDK/MCP 与 Hub。官网稳定版提供 Windows x64/ARM64 下载；新 GPUI preview 的平台覆盖不同。Docker 文档说明 base 镜像不预装 Agent CLI，并分离凭据和状态。\
**可借鉴：** 公共 SDK 契约、以 workspace/session 标识组织连接、交接能力、外部 CLI 复用。先保持 loopback 和受控权限，不急于远端 Hub、跨设备或任意插件。→ [下载与平台](https://paseo.sh/download) · [Docker](https://github.com/getpaseo/paseo/blob/main/docs/docker.md)。

## 05. Orca｜Agent 舰队与进程生命周期 · P0（技术）/P1（产品）

[stablyai/orca](https://github.com/stablyai/orca) · 215,900 Stars · MIT。多 coding agent、worktree/SSH/WSL/远端 VM、终端、任务系统集成、Bots、计划触发、Markdown 记忆、CLI 和插件；官方列 Windows、macOS、Linux 与移动端。Electron/无头 orcad 共享 runtime/RPC；终端 daemon、Rust PTY host 与 fallback、Windows named pipe；process-host 统一处理输出边界、取消、参数与进程树。\
**可借鉴：** 进程所有权、输出背压、真实取消、断线重连、UI 的工作区与运行异常总览。AWOS 刚经历真实背压问题，优先读实现并用现有 Runner 夹具对照，不必重做 PTY 舰队管理、远程服务器和 bots。→ [架构](https://github.com/stablyai/orca/blob/main/docs/ARCHITECTURE.md)。

## 06. Kettu｜多会话和审批体验 · P1

[KettuAI/Kettu](https://github.com/KettuAI/Kettu) · 2,819 Stars · AGPL-3.0（含 affectUI 特殊条款，plugin-api MIT，需核对范围）。本机多 Agent/ACP、并列 pane、worktree、结构化问题与权限审批卡、工件、工作流和会话交接；移动设备配对、加密 relay。官方 Windows x64/Arm64 安装器标为 unsigned；不同文档的 Agent数量及移动发布状态有版本差异。\
**可借鉴：** 高密度但易扫视的任务总览，等待审批、失败和可恢复状态，证据与问题卡片。不要用可接入 Agent 数量衡量产品进展；不要未经许可审查复制 AGPL 代码。→ [演进计划](https://github.com/KettuAI/Kettu/blob/main/ROADMAP.md)。

## 07. myFlowForge｜国内协作与原生 CLI 组合 · P2

[flowForges/myFlowForge](https://github.com/flowForges/myFlowForge) · 70 Stars · MIT。原生 Claude Code/Codex 等会话，多项目与 Git worktree，支持多模型只读讨论、自定义需求、方案、开发、测试、评审阶段、钉钉/飞书等入口。Electron/Node，Linux headless daemon 共用方法，Windows 安装器未签名；Computer Use 文档限定 macOS，Browser Use 另依赖扩展。\
**可借鉴：** 多模型讨论与审批设计、未来国内信息入口（只在真实工作需要时接入），本地与远程共享契约。谨防自动绕过 Agent 权限，勿将远程控制或大量协议当作已稳定能力。→ [Linux 部署](https://github.com/flowForges/myFlowForge/blob/main/docs/linux-deploy.md)。

# 五、Runtime、Harness 与递归自改进（6 项）

Runtime/Harness 管理模型与工具循环、会话、权限和上下文；AWOS 负责项目工作、真实运行与交付事实。研究框架及论文可以提升评估方法，但不是现成交付服务。

## 08. goose｜ACP 与可组合 Agent 运行时 · P1

[aaif-goose/goose](https://github.com/aaif-goose/goose) · 58,269 Stars · Apache-2.0。AAIF 旗下通用 Agent，有 CLI/桌面、多模型、MCP。Rust oi-kit 以可组合状态机管理推理、上下文、工具、审批、存储；ACP 子进程通过标准 I/O 向客户端发送增量与权限请求，官方给出 TS 集成路径。goose 成熟度和 alpha oi-kit 需分别看，Windows 为文档支持平台。\
**可借鉴：** 能力发现、会话与子进程分离、统一事件和审批回调。用合成任务验证启动、取消、退出、权限、续接，对照现有 Codex；不重写 Rust 运行时，ACP 不等于操作系统安全边界。→ [oi-kit 概念](https://goose-docs.ai/docs/oi-kit/concepts/) · [ACP](https://goose-docs.ai/docs/oi-kit/acp/)。

## 09. DeepSeek Harness｜插件式 Harness 的架构基准 · P0

[deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) · 300,911 Stars · MIT。TypeScript，本地 Web/Electron、TS/Python SDK。通过 Cordis 将 Agent loop、模型适配、工具注册、会话和 prompt 组合拆为服务插件；Profile、Bundle、有序配置补丁形成可组合运行配置，插件卸载可以撤销注册行为；持久 Session 事实、运行生命周期、扩展 Capability 事件分开。当前 developer preview 存在破坏性变更风险。\
**可借鉴：** typed events、配置冻结、能力注册、依赖注入；先对一个重复痛点证明可换性。避免一开始把所有模块插件化，安全锁、独立验证、Accept 仍由 AWOS 控制。→ [架构](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/architecture.md)。

## 10. Google AX｜声明式分布式执行基础设施 · P2

[google/ax](https://github.com/google/ax) · 15,423 Stars · Apache-2.0。以 Task、Workspace、Model、Gateway 声明期望任务、代码和工具、模型、出站网络/凭据；gRPC 控制、PostgreSQL 资源与锁、Agent Substrate 底层 Actor/隔离，当前 API 为 v1alpha1。本地也需要 Kind/Kubernetes 等环境，不是 Windows 轻量桌面替代方案。\
**可借鉴：** RunSpec/WorkspaceSpec、期望状态和实际状态分离、受控网络、运行环境身份冻结。未来有真实远端需求再评估；不引入 Kubernetes、多节点锁或过早建设调度器。→ [设计](https://github.com/google/ax/blob/main/DESIGN.md)。

## 11. Prime Agent｜持久会话与受预算自治 · P2

[PrimeIntellect-ai/prime-agent](https://github.com/PrimeIntellect-ai/prime-agent) · 23,326 Stars · MIT。Rust 工程、持久 Python REPL，以 RLM 将上下文变为可操作对象，支持子 Agent、后台服务、断线续接、计划、时间/轮次/Token 约束。/refine 从轨迹形成可回滚的记忆、补充提示和技能，基础系统 prompt 不随意重写。官方 Windows x64 安装路径；Worker 与 Kernel 隔离并非安全沙箱。\
**可借鉴：** Session 生命周期独立于 Run；把失败和经验变成带来源的改进提案，并以新任务验证，而不是把自主持续运行当作正确交付。→ [研究论文](https://arxiv.org/abs/2608.23552)。

## 12. Harness²｜独立的 Harness 优化实验 · P2

[google-research/harness2](https://github.com/google-research/harness2) · 33,649 Stars · Apache-2.0。研究框架，固定模型、调整提示与约束、记忆、技能、工具指导、子 Agent 等；任务内递归探索候选 Harness，再通过被采纳的版本与可追踪经验改进后续任务，支持并行和顺序搜索。依赖 Linux/Python 3.12，部分场景需要额外工具或模型。实验默认网络和 Codex 沙箱设置不能直接用于真实工作；不把论文基准成绩外推为 AWOS 的收益。\
**可借鉴：** Java Quality Lab 里采用固定任务、独立评分和未参加优化的测试集、单位被接受任务成本、改进回滚记录。不可由执行 Agent 重写验收标准；不直接接入生产运行。→ [实验指南](https://github.com/google-research/harness2/blob/main/docs/EXPERIMENTS.md) · [论文](https://arxiv.org/abs/2610.14224)。

## 13. Awesome RSI｜分辨自改进证据的研究索引 · P0（方法）

[lobehub/awesome-rsi](https://github.com/lobehub/awesome-rsi) · 1,366 Stars · CC0-1.0。覆盖模型、Agent、Harness、自动化研发、基准与安全的整理项目，不是 Runtime。将一次任务重试成功、持久策略改动改善后续独立任务、优化机制自身改善三个层次区分。\
**可借鉴：** 提案版本、对照基线、跨任务复现、人工决策、单位成本与回滚机制；单次 Agent 反思或保存记忆并不能证明递归自改进。→ [证据比较](https://github.com/lobehub/awesome-rsi/blob/main/docs/evidence-comparison.md)。

# 六、Agent 框架与应用平台（9 项）

TS 框架的局部能力更容易复用，而 Python/JVM 框架提供有价值的机制和专业模块。尤其需要辨别 model API 与原生 Coding Agent Harness：能调用模型不意味着可以直接复用本地 Codex/Claude 订阅、命令执行或会话。

## 14. Vercel AI SDK｜现有依赖的下一代 Harness 接口 · P0

[vercel/ai](https://github.com/vercel/ai) · 28,744 Stars · Apache-2.0。AI SDK Core 支持模型/工具/结构化输出/流式事件，UI SDK 与 ToolLoopAgent 覆盖前端和循环；v7 实验性 HarnessV2/HarnessAgent 统一外部会话、事件、工具、使用量和生命周期。官方 Codex adapter 在 sandbox 启动 app-server，宿主 stdio 通信；示例涉及网络沙箱及 API/Gateway 认证，并不证明现有本机 Windows/原生用户订阅等价可用。\
**可借鉴：** AWOS 已采用 AI SDK + 社区 Codex provider，这是最值得评估的潜在减少自维护补丁路径。对照启动/权限、完全退出、输出 drain、失败、freeze、replay；只做局部原型，保持现有 Rust Runner 与安全边界。→ [Harness adapters](https://ai-sdk.dev/docs/ai-sdk-harnesses/harness-adapters) · [Codex](https://ai-sdk.dev/providers/ai-sdk-harnesses/codex)。

## 15. CrewAI｜角色协作与显式 Flow · P2

[crewAIInc/crewAI](https://github.com/crewAIInc/crewAI) · 62,290 Stars · MIT。Python 核心以 Crew 管理角色与任务，Flow 负责事件、状态、分支、循环、checkpoint、人审及追踪；商业 AMP 控制面与开源核心需分别看。\
**可借鉴：** Role 与 Executor 分离、确定性流程控制、审批与监听器。现阶段固定 TS 状态机已能满足单任务交付；未来确有跨角色复杂需求才考虑独立 workflow adapter，不因 role-playing 就交给 Agent 全权决定工作流。→ [Flow](https://docs.crewai.com/en/concepts/flows)。

## 16. Agno｜最重要的新型控制面竞品 · P0

[agno-agi/agno](https://github.com/agno-agi/agno) · 43,630 Stars · Apache-2.0。已演化成 AgentOS runtime、Super Agent（建 Agent/委派）、CompanyOS（Goal、Sources、Routines、Project、Task）与 Control Plane（Session、Trace、Review、权限）。Task 包含 brief、executor、多个执行尝试、证据、结果和 review，支持配置 Codex/Claude 执行。核心 Python，广义部署常涉及 API/数据库和控制台，和 AWOS 的本地产品不同。\
**可借鉴：** 从 Goal/Routine 产生候选任务而非直接执行、Executor Registry、任务与多次独立 Run、Review decision 作为一等记录。未来最值得对标产品域，但不导入完整公司级自主平台或默认 PostgreSQL/云。→ [CompanyOS](https://docs.agno.com/features/company-os/overview) · [Project 与 Task](https://docs.agno.com/features/company-os/projects-and-tasks)。

## 17. Mastra｜TS 工作流与持久化恢复 · P1

[mastra-ai/mastra](https://github.com/mastra-ai/mastra) · 30,389 Stars · 核心 Apache-2.0，企业目录需单独核对许可。Agent、typed workflow（then/branch/parallel）、suspend/resume、memory、MCP、trace、eval 与 Studio，能内嵌 Node 或独立服务。\
**可借鉴：** 工作流输入/恢复 schema、节点 checkpoint、Studio 调试体验。用一次实际需要暂停人工的复杂任务比较手写固定路径与 Mastra；不把 workflow resume 当作 OS 进程恢复，也未证明原生 Codex app-server 登录适配。→ [Suspend/Resume](https://mastra.ai/docs/workflows/suspend-and-resume)。

## 18. Letta｜可持久化与版本化的 Agent 记忆 · P1/P2

[letta-ai/letta](https://github.com/letta-ai/letta) · 25,836 Stars。旧仓库当前说明活跃源码已迁往 [letta-code](https://github.com/letta-ai/letta-code)；新 TS Harness/TUI/App Server 使用 Apache-2.0（部分资产/品牌例外），旧 V1 API 存档。支持持久记忆、Git 记忆仓库、子 Agent、计划与 dreaming；Windows x64 CLI 有文档支持，但自动客户端 dreaming 在原生 Windows 默认禁用。\
**可借鉴：** 项目级记忆与 Git 版本、Session/Agent 身份分离，经验建议经人审后写入。记忆不可覆写历史证据、批准策略，禁止隐式外传；作为可选 Context/Memory provider，而非重置 AWOS 的事实存储。→ [SDK](https://docs.letta.com/letta-agent-sdk/overview)。

## 19. VoltAgent｜断线流恢复与可观测性 · P1

[VoltAgent/voltagent](https://github.com/VoltAgent/voltagent) · 11,243 Stars · MIT。TS Agent、workflow、Supervisor/subagent、Zod 工具、MCP、memory/RAG、eval、VoltOps Console。官方可恢复流方案持久化 chunk，由 userId+conversationId 定位 stream，重连续读；生产示例用 Redis，也有本地 libSQL。工作流用 typed resume schema 表达等待审批。\
**可借鉴：** 持久 Run eventId/seq、重连去重、审批 schema、流与任务详情解耦。恢复消息并非恢复 OS 执行或 Git 状态；尽量用现有本地存储而不引 Redis/远端监控控制面。→ [流恢复](https://voltagent.dev/docs/agents/resumable-streaming/) · [Workflow](https://voltagent.dev/docs/workflows/overview/)。

## 20. Haystack｜上下文工程而非交付控制台 · P2

[deepset-ai/haystack](https://github.com/deepset-ai/haystack) · 27,331 Stars · Apache-2.0。Python，RAG 与有类型连接的 Pipeline 图、分支、有限循环和并行、检索/排序/过滤、Agent hooks 和 metrics、Hayhooks API/MCP。其异步语义提示同步线程可能在取消后继续产生副作用。\
**可借鉴：** 独立 ContextProvider：检索→筛选→排序→来源/版本记录；取消须以真实后代进程停止为准。未出现跨项目复杂检索需求时不引入 Python 服务或向量库。→ [Pipeline](https://docs.haystack.deepset.ai/docs/pipelines)。

## 21. JetBrains Koog｜JVM Agent 与图持久化 · P2

[JetBrains/koog](https://github.com/JetBrains/koog) · 4,698 Stars · Apache-2.0。Kotlin/Java 多平台框架，graph DSL、checkpoint、retry、history compression、MCP/ACP、OpenTelemetry 和 Spring Boot/Ktor。JVM 最低 JDK17，不适用于已有 Java8 应用直接内嵌。\
**可借鉴：** 节点输入/输出/版本与 checkpoint 绑定、失败后可恢复的条件、未来 JVM sidecar 适配。不要迁移 AWOS TS 核心或假设 checkpoint 能撤销外部数据库副作用。→ [Agent persistence](https://docs.koog.ai/features/agent-persistence/)。

## 22. AutoGPT｜通用自主工作产品 · P2/P3

[Significant-Gravitas/AutoGPT](https://github.com/Significant-Gravitas/AutoGPT) · 188,756 Stars。平台已从经典自主 Agent 演化至 Otto、专家委派、例行任务、审核/授权/预算与低代码 blocks/市场。Classic 等 MIT，Platform 为 Polyform Shield，须核对竞争性服务等限制，不能假定统一开源许可。自托管单容器仍包含多项服务（Postgres、Valkey、RabbitMQ、FalkorDB、nginx），不是真正轻量单机。\
**可借鉴：** brief→委派→审核→例行化的体验、预算和活动视图。暂不引入完整低代码平台或受限源码，避免有限 Founder 阶段变成通用自主助理。→ [单容器自托管](https://agpt.co/docs/platform/self-hosting/single-container)。

# 七、项目管理、协作、体验与方法论（7 项）

此组也有两个相邻的多 Agent 产品，但其重点分别为跨应用个人助理、Host 型桌面 Agent；另外几项为项目组织和前端设计参考。从这些作品中学习界面及信息组织，不必复制服务架构。

## 23. Plane｜现代项目管理与任务体验 · P0（UX）

[makeplane/plane](https://github.com/makeplane/plane) · 64,718 Stars · AGPL-3.0。Work Item、Cycle、Module、筛选与保存视图、Pages、分析；React Router 前端、Django/Node，云及 Docker/K8s 自托管。\
**可借鉴：** 工作项列表与详情、项目视图、快速筛选和文档转任务。先外链或适量导入，不复刻 Sprint 和全量 PM；AWOS 的任务 Done 与人工接受绑定，不能用普通 PM 的 issue 状态替代。→ [自托管](https://developers.plane.so/self-hosting/methods/docker-compose)。

## 24. Huly｜综合项目协作的架构史料 · P3

[hcengineering/platform](https://github.com/hcengineering/platform) · 28,391 Stars · EPL-2.0。项目管理、聊天、文档/CRM/HR 的全场景平台，30+ 微服务架构，Transactor/事件、CockroachDB、Redpanda、Elastic、MinIO、Redis、Y.js。官方首页明确仓库冻结且 hosted 平台关闭；旧自托管 Docker 仍有资料，维护分叉未核实。\
**可借鉴：** 项目内的任务、讨论和知识关联，统一事件与导出备份。仅作架构和产品研究；无需复制微服务或 CRDT，本地 SQLite/文件已够支撑初期信息管理。→ [架构概览](https://github.com/hcengineering/platform/blob/main/ARCHITECTURE_OVERVIEW.md)。

## 25. Buzz｜人与 Agent 同处的协作事件系统 · P1

[block/buzz](https://github.com/block/buzz) · 38,235 Stars · Apache-2.0。Rust，可自托管 relay，以 Nostr 签名事件统一消息、Git 与工作流，独立身份、频道范围、WebSocket、单 relay 权威。YAML 触发工作流和 ACP Agent CLI 等官方标为可用；审批门禁接线和移动端等仍在建设。生产 Compose 涉及 Postgres、Redis、MinIO 等。\
**可借鉴：** Actor/source 的审计记录、人类与 Agent 的事件时间线、重复触发幂等防护。签名只证明身份和消息完整性，不代替审批权限；无需引入 Nostr 或做 Slack clone。→ [架构](https://github.com/block/buzz/blob/main/ARCHITECTURE.md)。

## 26. Amadeus｜Host 权威的桌面 Agent OS · P0

[Code-Amadeus/Amadeus](https://github.com/Code-Amadeus/Amadeus) · 636 Stars · AGPL-3.0，外部角色/模型资产许可另计。0.18 Alpha 源码预览；Electron/React UI、Python local Host，Windows reference，macOS/Linux 有文档。Host 持有 identity、state、permission、persistence、recovery；主 Chat 与 Work Provider/AUIP 区分，支持 Pi/Codex App Server 等、Project/Draft/WorkItem/Attempt、工件引用、Diff、续接/重试与具体调用权限。\
**可借鉴：** Host 必须拥有工作和安全事实、Provider 不直接改写业务状态、Artifact URI 与 Session scope、局部进度和接管。AWOS 可用现有 TS/Node 实现，不额外引入 Python daemon 或角色、语音、皮肤等周边模块。→ [Alpha 指南](https://github.com/Code-Amadeus/Amadeus/blob/main/docs/alpha-0.18.0-alpha.1.md)。

## 27. CopilotKit｜结构化 Agent UI 与 AG-UI · P1

[CopilotKit/CopilotKit](https://github.com/CopilotKit/CopilotKit) · 39,419 Stars · MIT。Agent 前端 SDK 与 Copilot Runtime；AG-UI 标准化流式事件、共享状态、客户端工具、人机交互；A2UI/MCP Apps 负责声明式 UI。React/Angular/Vue 等生态，非 coding-runtime，也不必替换现有前端。\
**可借鉴：** Run 状态、Diff、验证结果、审批卡使用 typed view；优先做只读 AG-UI 边缘事件映射或独立组件试验。后端为唯一事实源，模型不能任意定义审批权限或执行按钮。→ [AG-UI](https://docs.copilotkit.ai/agentic-protocols/ag-ui)。

## 28. 阿里云 AI Agent Handbook｜工程问题与实践 · P1

[aliyun/ai-agent-handbook](https://github.com/aliyun/ai-agent-handbook) · 4,543 Stars · Apache-2.0。工程手册而非框架，覆盖架构、构建、运行、治理、调优和应用实践，有独立难题库与交互实验，包含断点恢复、记忆边界和成本。\
**可借鉴：** 从故障复现到固定夹具，再到恢复、边界回归的学习路径；结合自己的 Java Quality Lab 和 AWOS 遇到的真实问题做专题；无需引入云产品/新部署。→ [工程难题库](https://aliyun.github.io/ai-agent-handbook/problems/) · [恢复实验](https://aliyun.github.io/ai-agent-handbook/challenges/02-resume/)。

## 29. Cindy｜跨 Harness 的个人多 Agent 产品 · P0

[makecindy/cindy](https://github.com/makecindy/cindy) · 11,635 Stars · Apache-2.0 客户端仓库。Electron desktop、Expo React Native、pnpm monorepo，原生 Codex/Claude/Pi 与 ACP，Lead/Worker/独立 reviewer/tester、可选 worker worktree、PR follow-up、计划与远程桌面。跨 Harness 会话交接重建上下文，不是同一套内部状态共享。公开 monorepo 不包含完整服务端；免账号本机模式与云/跨设备能力有边界，worker 默认共享 lead cwd 的配置也应区别于独立工作副本。\
**可借鉴：** Provider 握手、角色与执行器选择、持久化 handoff（任务目标/约束/证据/变更/原会话引用）、只读 PR 状态和独立评审。AWOS 应默认保持工作区边界，不照搬通用助手、自动修 CI、凭据共享与跨设备控制。→ [FAQ](https://github.com/makecindy/cindy/blob/main/docs/faq.md)。

# 八、竞品全局对比与可复用组件选择

## 核心对标组：谁解决当前最接近的工作？

| 对标项目 | 主要竞争轴 | 值得优先比较的实际任务 |
| - | - | - |
| T3 Code | 会话和工作区、运行稳定性 | Agent 断开/超时之后查看状态、定位并恢复 |
| PiDone | 需求、任务、Agent 分工与交付 | 单任务形成提案、验收、回看证据 |
| LoopForge | 交付工作流、审批与工件 | 包含确定性检查、人审的可重复工程任务 |
| Paseo | 跨原生 Agent、工作区连接 | 选定同一仓库，在不同已安装 Agent 之间交接 |
| Orca | 多工作区、进程和远端生命周期 | 断线/输出背压/取消，状态可解释、资源无遗留 |
| Agno CompanyOS | 目标、项目、任务、主动发现与控制 | 从持续目标形成候选任务，执行并留下 Review |
| Amadeus / Cindy | 本地 Host 权威、多 Harness 交接 | 保留原会话、独立工作副本与结果，切换执行器 |

**真正的差异还没有被市场验证。** PiDone、LoopForge、Agno、Amadeus 已覆盖相近产品语义，不能声称 AWOS 是唯一的任务型工作台。优势假设是它能在 Windows、原生订阅和现有 Git 工作流下，以更少的基础设施和明确的独立验证，让一次真实工作在第二天仍可理解并有据可接受。应对同一条真实任务链做对比，而不是查阅功能表就认定优势。

## 按能力选组件，而不是按框架名选整套底座

| 能力 | 首选研究或候选 | 采用判断 |
| - | - | - |
| Provider/Harness 适配 | AI SDK HarnessV2；ACP（goose、T3/Paseo） | 已有 Codex 路径保留；发现替换价值后做隔离 spike |
| 准确的运行、停止与恢复 | Orca、T3 Code、AX | 借鉴进程边界、事件和故障状态；不替换安全合同 |
| 任务与交付编排 | PiDone、LoopForge、Agno | 借域模型、提案和审批；暂不引通用流程引擎 |
| 流式 UI 与恢复 | VoltAgent、CopilotKit、Kettu | 后端持久事件与前端投影先做清楚；无须重建全量 UI |
| 知识与经验 | Letta、Haystack、Prime Agent | 有真实连续任务后按需检索，不默认引向量库 |
| 独立质量评估 | Harness²、Awesome RSI、AI Agent Handbook | 本地离线固定夹具；不自动修改验收规则 |
| 项目管理体验 | Plane、Huly、Buzz | 任务列表、关联、时间线与信息分层；先借交互 |

# 九、建议的可替换架构

原则：**产品事实和安全合同不可外包给 Agent 框架；可替换对象是运行、工具、上下文和局部协调能力。** 不把 AWOS 重写成一个通用模型框架，也不要一次性冻结长期 SPI。以下是演进草图，不是当前已有接口或实施授权。

```mermaid
flowchart TD
 U[人 / 项目工作台] --> C[Project · Task · Run 控制面]
 C --> W[工作流协调与人工判断]
 W --> R[Runtime Adapter]
 R --> A[现有 Codex App Server]
 R -.候选.-> B[ACP / HarnessV2 / 其他 Agent]
 R --> X[Runner 与独立 Workspace]
 X --> V[独立 Verification]
 V --> E[Evidence 与 sealed Change Package]
 E --> H[Human Review / Accept]
 H --> D[可重放 Delivery]
 H -.有用经验提案.-> M[项目知识与改进记录]
 M -.审查后的上下文.-> C
```

## 必须长期保持的语义

- Project 是持续工作背景，不是单一 Git 仓库或一段聊天。Task 是意图与 DoD；Run 是某次尝试、输入快照及所有状态。

- Session 归运行适配层，用来和实际 Agent 交互；不以其 completed 代替 Run 完成；客户端重连也不等于 OS 执行恢复。

- Workspace 是可定位、可冻结的工作副本，Sandbox 是隔离能力，两者不能互换；真实取消需要进程停止、输出消费完毕和资源事实明确。

- Verification 针对确切候选树/命令；Evidence/Artifact 不可变。Review 记录人在何时接受哪份封包；Delivery 证明封包可重放。外部 merge/push/release 是另外的结果。

- Memory 只能辅助未来任务，不能静默修改历史事实、权限与验收标准。

## 可替换端口与标准协议的职责

| 建议端口 | 最小职责 | 来源参考 |
| - | - | - |
| RuntimeAdapter | 能力发现、启动、通信、请求停止、事件与会话引用 | AI SDK / ACP / Goose |
| ExecutionHost | 拥有进程边界、工作副本、资源状态与清理 | 现有 Rust Runner / Orca / AX |
| WorkflowCoordinator | 决定阶段推进、人审与下一次 Run | 当前固定流程 / LoopForge / Mastra |
| Verifier / ArtifactStore | 独立验证、封包完整性、重放、证据保存 | 现有 G1/G2 / Harness² |
| ContextProvider（后续） | 版本化检索、来源和范围，输出只读上下文材料 | Letta / Haystack |
| PresentationAdapter（后续） | 根据事件投影出可读 UI，不承担业务权限 | AG-UI / VoltAgent |

ACP 适合控制外部 Agent 会话，MCP 用来提供工具或上下文资源，AG-UI 表达 UI 与 Agent 事件；Codex App Server 属具体 Runtime 通道。它们不是同一个抽象层，协议支持也不证明 Windows 进程控制、工作区隔离或原生订阅可安全替换。新 adapter 先声明 capabilities；只有该实现通过相应 profile 验收才启用执行或 Accept。

## 安全与供应链底线

对所有引用源码先核实 license 和组件范围；MIT、Apache、EPL、AGPL、Polyform Shield 及企业目录的义务不同。选择许可证清楚、版本可锁定、可审查、升级可回退的依赖。对于用户本机真实工作，不默认传输源码、日志或凭据；不自动启用插件、网络、跨设备 relay 或远程执行。将未知退出和资源存活作为阻塞事实，不自动重试；不引入模型自评替代独立验证。以上同样适用于 AI SDK 新 adapter 或第三方 ACP。

# 十、分阶段行动计划

## 阶段 A：以真实自用建立竞争基线（现在）

1. 保持现有单用户 Windows、单活动 Run。优先恢复当前 main 的 G1/G2 可用证据（若选择真实运行），辨认工作副本 live/cleanup/recovery/missing，独立核对封包可下载/回放。

2. 连续选择 2–3 项新的实际开发待办：例如一个小修复、一个有失败/重试的任务、一个跨天回看或评审任务。一次只增加一个可验收能力。

3. 用同一记录模板比对现有常用 Codex 工作流与 T3 Code / PiDone / LoopForge 的公开方案；必要时真实对比其中一个最接近的产品，而非同时安装 29 项。

4. 从 Plane 等完善 Task 列表/筛选、直接找到需要人工的事项、可见失败原因；以实际节省的操作和回看成本为准。

退出条件：至少有新任务的完整独立证据链、接受后的结果可核对，以及下一个任务自发复用或明确说明为何不用。此阶段不宣称外部 Product Gate 通过。

## 阶段 B：运行时可替换性与小规模自动化（有真实需求后）

优先做 AI SDK HarnessV2 隔离试验：基于 synthetic repo 比较原 adapter 和候选（真实 Windows、配置/凭据边界、权限请求、正常退出/非零/取消/超时/背压/owner-loss、相同封包重放）。如候选不能保留原生登录或受控进程契约，停止替换，仅采用接口设计。第二优先是 goose ACP；Orca/T3 的 process-host 与事件模式可作为测试设计对照。工作流方面只增加能被复用的少数明确节点，不因多个 Agent 支持便引入任意拓扑。

退出条件：两个适配方案可用同一组冻结契约判定 PASS/FAIL/NOT_RUN，并且真正改善维护或使用成本；每个新 profile 独立满足 G1/G2 才能开放。审批、人工接受及 sealed package 规则不降级。

## 阶段 C：可恢复工作流、任务上下文与经验复用

当跨任务重复步骤存在时，比较 LoopForge/Mastra 的声明方式，先保存有类型的版本化模板（不必可视化 DAG）。需求来源可从现有任务或文档提出工作草案，参照 Agno；只在人确认范围后执行。Letta/Haystack 方案先验证对本机项目知识的检索和来源权限；按实际需要增设可选插件而非第二套状态库。

改进机制使用独立的 Harness²/RSI 实验：失败轨迹→候选改进→固定基线和独立验证→未参与优化任务对照→人工接受或拒绝→可回滚版本。禁止自我改变验收测试以得到看似更高通过率。先用现有 Java Quality Lab 练习，避免架设新的分布式自进化系统。

## 阶段 D：远程/团队、外部产品验证（条件性）

只有真实的跨设备、并发或团队需求重复出现，才比较 Paseo/Orca/Buzz 的 relay、AX 的资源模型，以及企业流程入口；先评估权限、凭据、网络、隔离及授权，再决定是否增加 Remote Runner、多人或并发。独立用户而非本人或执行 Agent 的自评，才是外部采用的有效证据。

# 十一、后续竞品实测模板

同一任务、同一仓库固定 base、同一可用模型/预算、同一冻结独立校验器、相同用户环境；分别记录实际版本、test tree、Run ID、Agent 交互次数、人工介入、失败状态、费用（可得时）、验收和封包回放。不以 Agent 表示完成、功能宣传或截图代替实测。对目标分支移动或 reviewer 修改候选的情形，重新绑定到最终集成树。

| 维度 | 权重 | 可观察证据 |
| - | -: | - |
| 交付正确性与可复现 | 25 | 同一候选的独立测试、封包重放与人工接受 |
| 故障与恢复 | 20 | 取消、重启、owner-loss、历史证据一致 |
| 日常任务效率 | 20 | 到正确交付的总时长、操作与人工返工 |
| 本地集成与易维护 | 15 | Windows、原生登录、部署数、依赖升级、退出成本 |
| 任务与上下文体验 | 10 | 跨天能定位需求、证据、下一步 |
| 可替换性与安全 | 10 | Adapter 边界、授权、凭据、可回退 |

权重总计 100，这是一份待实测的评价方案而非已计算的竞品评分。每项按 0–5 给证据分，结果为相应权重 × 分值/5；未运行或证据不足标 NOT_RUN 而非 0 分，不用不完整总分排名；若正确性、边界或人工接受被破坏，直接标不适用，即使其他维度较高。跨 Agent 成本以所有尝试与评审开销 / 独立接受的有效任务数计，避免只看一次成功调用成本。

# 十二、最优先的阅读与决策清单

若只投入一周的业余研究时间，我建议只选六个专题，而不是把收藏清单再扩大：

1. [PiDone](https://github.com/pphboy/pidone) / [LoopForge](https://github.com/Tencent/LoopForge)：读 Task/Proposal/交付与 Human Gate。产出一张与 AWOS 现有域模型的差异图，决定哪里真的需要调整。

2. [T3 Code 架构](https://github.com/pingdotgg/t3code/blob/main/docs/internals/01_architecture.md) / [Orca 架构](https://github.com/stablyai/orca/blob/main/docs/ARCHITECTURE.md)：读事件/副作用和进程生命周期。产出一份可复用的失败状态及测试覆盖清单。

3. [AI SDK Harness](https://ai-sdk.dev/docs/ai-sdk-harnesses/harness-adapters)：读原生 Harness 协议及 Codex adapter；产出仅针对现有 runtime 痛点的替换可行性判断。

4. [Agno CompanyOS](https://docs.agno.com/features/company-os/overview) / [Amadeus](https://github.com/Code-Amadeus/Amadeus)：只研究目标、任务、Run、Host 与 Review 的职责，选择未来最小产品域。

5. [Plane](https://github.com/makeplane/plane) / [CopilotKit](https://github.com/CopilotKit/CopilotKit)：以一条工作任务复盘设计更舒服的阅读、筛选、状态反馈和审批体验。

6. [Harness²](https://github.com/google-research/harness2) / [Awesome RSI](https://github.com/lobehub/awesome-rsi)：用质量实验建立何时采纳工作经验的准则。

**最终选择：不替换现有主架构。** 优先用一次真实任务的摩擦决定下一个切片；复用能通过同样验收的现成能力，避免把项目做成多 Agent 启动器、多服务应用生态或仅有界面展示的实验平台。长期灵活性来自清晰职责和证据，而非预先支持所有框架。

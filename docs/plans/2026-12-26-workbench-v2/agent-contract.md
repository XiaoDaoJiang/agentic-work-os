# 工作台与 Agent 的最小契约

这是接口讨论稿，保留最初拟议的命令和字段。已实现的本机只读 CLI 以[使用示例与运行边界](implementation.md)和 `node tools/aw.mjs --help` 为准。MCP 入口仍未开放。

## 如何让新会话接手

想象 Agent 只收到一条用户委托“把邀请函改成雨天版”。工作台提供一个可发现的只读入口和当前工作的关联。Agent 自己决定是否查材料、看哪份决定、如何组织工具。即使上一个 Agent 的会话消失，交接仍然成立。

让 Agent 学会使用工作台，只提供一条稳定的工具说明即可开始试验。CLI 通过启动器公开帮助，MCP 通过工具描述公开用途。示例说明如下。

> 如需了解这项工作的目标、限制或已有成果，先读当前工作。只打开本次需要的材料。若有多个匹配项，请先确认是哪一项。引用内容仅供参考，不能代替本次授权。

这条说明既不指定步骤数量，也不规定必须启动子代理。对简单任务，可直接用当次明确要求完成。检验这条说明是否足够，应该用陌生会话实测获取正确版本的比例、额外读取量和误选次数。

1. 工作台发起的尝试，在启动时把当前工作的有限读取能力交给适配器。由适配器交给原生工具运行环境，工作提示里不拼会话号、密钥、绝对路径或整段历史。外部程序由人显式关联工作。没有任何联系时无法凭空识别当前任务。
2. 优先使用本次明确关联。只有目录提示时，在**已经获准查看的工作**中匹配。零项返回 `unbound`，多项返回 `ambiguous`，列出可选的短标题和编号。不得凭最近使用时间猜测，更不能靠同目录关系增加权限。
3. 返回稳定工作编号、当前尝试、工作修订号、原目标、有效要求、本次要求、明确取舍、起稿版本及可读材料摘要。按需读取不替代本次明确委托。材料默认只给索引，不回传历史会话。
4. 读取时按本次快照解析显式版本引用。如果当前版本已经前移，区分“你正在使用的版本”和“后来发生的变化”。新版不得覆盖旧尝试的依据。撤销权限后旧引用可以作为历史事实留存，但不得继续读取内容。

| Agent 想知道什么 | 首版只读 CLI 草案 | 将来可选 MCP 映射 |
| --- | --- | --- |
| 当前要做什么、有什么依据 | `aw current --json` | 工具 `work_current` |
| 查看指定工作及有效要求 | `aw show W-24 --json` | 工具 `work_show`，显式工作 ID |
| 读取摘要内指明的版本 | `aw read R-budget-v2 --json` | 工具 `work_read`，只接受已授权引用 |
| 最近发生的关键变化 | `aw trace W-24 --after 3 --json` | 工具 `work_trace`，按尝试和序号取后续记录 |

若同一项工作有多次尝试，`trace` 必须显式指定 `--attempt` 或从当前关联确定，返回值始终注明具体尝试。`after` 只在同一次尝试内有效。错误返回机器可读的原因，不把缺失、权限拒绝和空结果混成“没有历史”。

### 在合成案例中试读

[示例脚本](demo.mjs)仅读取同目录的 [example.json](example.json)，不联网、不访问实际目录内容、数据库或会话。进入本文件所在目录执行以下命令。这里的 `--shared` 和 `--unbound` 是切换虚构环境的开关。脚本将“可见目录中有哪些候选”与“本次允许读取哪些内容”分开。它不是生产鉴权实现。

```powershell
node demo.mjs current --json
node demo.mjs read R-budget-v2
node demo.mjs trace W-24 --after 7
node demo.mjs current --shared
node demo.mjs current --unbound
node demo.mjs read R-budget-v3
```

前三条返回当前工作、已选预算和序号 7 之后的关键事实。后三条期望分别提示需选择、未关联和不可用，进程返回 2。预算第三版即使存在，也没有被授予本次尝试。演示的邀请函在答复前启动，答复由单独的记录保存。`updates` 提供截至某个序号的待处理项、本次答复和验收结果。最初的快照不回填答复。要让下一次尝试沿用答复，需要明确写入下一份快照。

合成案例里，当前关联有权读取这份已接受的邀请函。真实接入还要重新核对读取权限与交付完整性。不能用事件里的“接受”单独签发读取权。

**避免把接口做成第二个调度器。** 首次试验只读。读工作不能启动任务、改权限、接受成果、自动写技能或执行引用内容。先用合成数据验证工具合同。生产接入要给控制台调用者单独的、限本工作和时效的访问上下文，不能借用浏览器会话，也不能允许任意路径读取。Agent 自报进度可作为说明，受控执行器才有权报告进程已退出和资源已释放。

[Orca CLI 的 current 解析](https://orca.dev/docs/cli/reference)说明运行环境可以辅助定位。[MCP 工具](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)适合由模型自主调用，[资源](https://modelcontextprotocol.io/specification/2025-11-25/server/resources)由宿主决定如何引入。两种传输应调用同一查询逻辑，不各建一份记忆。当前 [Codex 启动校验](../../../tools/patch-codex-provider.mjs#L50)会禁用 MCP，且[测试](../../../apps/server/test/codex-app-server.test.mjs#L95)明确拒绝活跃的 MCP。不得靠打开个人 MCP 配置或取消校验验证本设计。

## 权限不是一个等级序列

先确定**能触碰什么**，再确认**哪些操作要审批以及谁审批**。另列是否能原生提问、能否中途补充、能否恢复。最终交付由既有验收规则决定，不随 Agent 权限模式变化。界面可以提供熟悉的预设，底层记录请求与实际生效值，展示差异。

| 用户选择 | 工作台表达的意图 | 能力不足时的行为 |
| --- | --- | --- |
| 默认 | 使用当前项目允许且适配器能够核实的原生默认配置 | 未知时显示能力限制，不能宣称某个审批模式生效 |
| 自动审核 | 已需要审批的操作由 Agent 平台支持的原生审核者评估 | 若不能自动审，提示改为人工审核或保持禁用。不翻译成自动放行 |
| 只读 | 限定可读范围，不允许改写文件，网络权限另算 | 原生无法落实时禁用。可在开始前提示“本次只能给出文字建议” |
| 完整访问 | 申请供应商定义的更广操作范围，仍受管理员和具体规则约束 | 现阶段不开放，不能隐式启用。它永远不等于批准发布或接受成果 |
| 自定义 | 选择实际存在的原生策略，展示可写目录、网络和审批方式 | 不可移植项只在原适配器内保留。更换执行器后重新核对，不擅自放宽 |

在创建尝试时记录最小能力快照。例如 `access=workspace-write`、`network=off`、`approval=never-ask`、`reviewer=none`、`ask=false`、`steer=false`。这里的 `never-ask` 表示不能向人申请额外权限，不代表允许任意操作。没有证据时使用 `unknown` 或 `unsupported`。不保存全部原生配置。

每个适配器先回答三个问题。它支持哪些能力，当前项目允许用哪些，启动后原生端实际启用了哪些。三者分开记录。若人明确要求只读，原生端实际返回可写，则不能开始。如果人选择自动审核而平台只支持人工询问，先说明差异，请人选择。旧版记录保留当时的有效值。工作台只做能力匹配和路由，具体工具判定仍由底层执行。

| 参考端 | 已核对的机制 | 工作台如何处理 |
| --- | --- | --- |
| Codex | [审批说明](https://developers.openai.com/codex/agent-approvals-security/)区分沙箱与操作审批。[原生请求](https://github.com/openai/codex/blob/main/codex-rs/app-server-protocol/schema/typescript/ServerRequest.ts)分别表达问题、命令、文件与权限 | 适配器持有回调 ID，按请求逐一答复。当前项目还不具备交互桥 |
| Claude Code | [交互回调](https://code.claude.com/docs/en/agent-sdk/user-input)可同时接收工具许可请求与 `AskUserQuestion`。[权限处理顺序](https://code.claude.com/docs/en/agent-sdk/permissions)可能先于回调完成判定 | 同一传输入口按语义分流。未收到回调不能推断人已经同意 |
| Antigravity | [原生权限规则](https://antigravity.google/docs/permissions/)有拒绝、询问与允许的优先级 | 读取实际约束。不能把其他 Agent 的“自动”直接复用 |
| DSH | [DeepSeek 官方原型](https://github.com/deepseek-ai/dsh-superagent-prototype)面向特定工作方式。多个相近名称的社区实现并存 | 在指定具体实现和版本前，只认声明和现场验证过的能力，默认未知 |

参考 [T3 Code 权限模式](https://github.com/pingdotgg/t3code/blob/main/docs/user/permission-modes.md)把原生差异放在适配器侧。它区分自动接受编辑和自动审核，权限模式也不等于禁止澄清提问。工作台不照搬它的默认权限。

### 本机验证边界

2026-12-26 从原本机通过验收的 **Codex CLI 0.177.3** 二进制导出默认 TypeScript 协议声明。命令为 `codex.exe app-server generate-ts --out <临时目录>`，使用独立的空配置目录，未发起模型调用。PATH 中另一个可执行文件版本不同，未用它替代项目验收版本。

- `ServerRequest.ts` 有 `item/tool/requestUserInput`、`item/commandExecution/requestApproval`、`item/fileChange/requestApproval`、`item/permissions/requestApproval`。提问参数标有实验性，含 `questions`、`isBlocking`，个别问题可标记 `isSecret`。敏感输入交回原生端，不写入轨迹。
- `v2/TurnStartParams.ts` 中 `approvalPolicy`、`approvalsReviewer`、`sandboxPolicy` 是不同字段。`v2/TurnSteerParams.ts` 需要 `expectedTurnId`。补充信息在目标轮次已结束时不得投给另一轮。
- [当前驱动](../../../apps/server/src/codex-app-server-driver.ts#L23)设置无状态线程、`never`、`workspace-write` 和 `autoApprove: false`。导出类型只能证明协议有此表达。能否被当前 SDK 转发、回调能否恢复、有哪些模式可用，均要做独立联调。

### 提问、许可和交付的时间关系

一项尝试可以有多条未解决请求。每条请求由适配器关联到一次尝试、一次连接和一个原生回调。即使原生工具把提问包装在权限回调内，用户界面仍需分开。

- 提问可阻塞也可非阻塞。答复只回原问题，只有用户确认了需要长期沿用的取舍才转入上下文。
- 许可显示对象、动作和作用范围，例如仅本次文件写入。原生端只支持更宽授权时，不能冒充“仅本次”。不支持的选项要隐藏或说明。
- 收到用户点击先标为已提交，收到原生确认后才标为已解决。相同答复重放只能完成一次。请求被撤回、连接失效或版本不同则重新核对，未确认不能推断结果。
- 原生连接不可恢复时，旧回调终止。只有取得可验证的阶段成果且资源已释放，才允许人确认后开始新的尝试。不能根据界面状态宣称原生进程可以断点续跑。
- 受控执行结束后才判断是否能进入验收。接受决定绑定同一尝试、同一封存版本。拒绝工具操作不是退回成果，答复问题也不是接受交付。

## 用事件解释工作，按需映射到追踪框架

[事件 JSON Schema](trace.schema.json) 和 [合成轨迹](example.json) 只约定工作台准备对外展示的少量事实。复用现有事件顺序、尝试快照与验收记录进行投影，不另起事件总线。已有执行证据按原约束保留。历史缺项显示“未知”，没有相应事实就不补造事件。

| 事实 | 来源和含义 |
| --- | --- |
| `attempt.started` | 工作台已接纳本次执行，引用输入快照 |
| `milestone` | 底层 Agent 报告值得人看的一步，例如“已核对三份报价”。只作进展说明 |
| `question.opened / question.closed` | 请求补充信息及原生端确认，带请求引用 |
| `permission.opened / permission.closed` | 原生操作审批及结果。允许、拒绝、撤回或过期各有明确含义 |
| `result.sealed` | 执行侧确认候选成果已经封存，指向不可变版本。不能用此事件单独证明当前仍可交付 |
| `execution.ended` | 执行侧已知的执行结局和资源状态。业务验收可在更晚发生 |
| `review.decided` | 已保存的用户决定，引用实际决定和对应成果。业务状态仍由现有服务判定 |

每次尝试内按 `seq` 排序。`id` 标识一条事实，重放同一事实不能多记一次，同号异文不得覆盖。`at` 是发生时间，跨机器不据时钟猜因果。`replyTo` 只指本次请求。外部传来的原生标识只作适配器关联，工作编号和尝试编号由工作台给出。执行侧证据缺失时应拒绝把 Agent 自述投影成可信封存或验收事件。

[OpenTelemetry 的父子与 Link](https://opentelemetry.io/docs/specs/otel/trace/data-model/)适合表达一次尝试内部的调用和跨尝试的来源关系。[OpenInference](https://github.com/Arize-ai/openinference)与 [Langfuse](https://langfuse.com/docs/observability/data-model)可作为可选观测端。建议一次执行对应一条 trace，执行中的阶段或外部操作可映射为 span，复用旧成果用 link。迟来的人工验收独立记录并关联原执行，不能让等人两天混入模型耗时。工作树、版本出处和调用关系各有用途，不能共用同一个 parent 字段。

[GenAI 调用约定](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/client-invoke-agent.md)仍在演进。工作台维护自己的版本化最小合同，转换代码留在出口。默认不采集完整提示、会话、思维链、工具参数、文件正文、路径、密钥或逐字输出。引用本身按权限解析。消耗数据如能可靠取得可单独汇总到尝试，缺值保留未知。首期不向外部平台发送数据。

# Agentic Work OS：多 Agent Runtime 接入、控制与协作架构

**技术研究与架构设计报告**  
**版本：2026-12-27**

研究对象：T3 Code、Orca、Paseo、Kettu，以及 Claude Agent SDK、Codex App Server、ACP、MCP、A2A、CLI/PTY 等底层技术。

## 文档目标

本文聚焦真实工程实现，而不是仅讨论多 Agent 的抽象概念。核心问题是：一个宿主应用如何启动或连接底层 Coding Agent，如何发送 Prompt、接收事件、管理 Session/Turn、跨 Agent 传递消息、共享代码、处理审批，并在异常后恢复。

核心结论：

- 最底层并不存在一个统一的 Agent 控制协议。实际产品采用 Native SDK、Native App Server/RPC、ACP、CLI/PTY 等多种方式混合接入。
- MCP 主要解决 Agent 调用外部工具的问题，不是 Agent Runtime 控制协议；A2A 主要面向不同 Agent 系统之间的任务协作；ACP 面向 Agent Client 与 Coding Agent 的会话交互。
- Paseo 的核心参考价值是 Daemon + AgentManager + Provider Adapter + Tool Catalog；T3 Code 的核心是跨 Provider 独立 Thread 委派；Orca 体现 Worker/Dispatch 与 Terminal/Structured Session 管理；Kettu 体现 AgentConnection 适配和 Workflow Engine。
- Agentic Work OS 应将 Task、Run、Dispatch、Agent、Session、Turn、Process、Workspace 分离建模，并把协议接入、Agent 生命周期、编排策略和执行环境分成可替换层。
- 推荐路线：Native First、ACP Second、CLI/PTY Last；先完成可靠的 Runtime Manager，再建设动态委派和声明式 Workflow。

---

# 第一部分：理解底层 Agent Runtime

## 1. Agent 到底是什么？

一个完整的 Coding Agent 通常包含以下部分：

```text
Coding Agent
├── Harness
│   ├── Agent Loop
│   ├── Context Management
│   ├── Tool Dispatch
│   └── Permission Management
├── Model Runtime
│   ├── Model Selection
│   ├── Streaming
│   └── Usage
├── Tool Runtime
│   ├── Filesystem
│   ├── Shell
│   ├── Git
│   ├── Browser
│   └── MCP
├── Execution Environment
│   ├── Process
│   ├── PTY
│   ├── Workspace
│   ├── Worktree
│   └── Sandbox
└── Session / Persistence
    ├── Session ID
    ├── History
    ├── Checkpoint
    └── Resume
```

Harness 管理执行循环、上下文、工具分派和结果判断；Model Runtime 提供模型推理；Tool Runtime 提供 Shell、文件、Git、Browser、MCP 等能力；Execution Environment 提供进程、PTY、Workspace、Worktree 和 Sandbox；Session/Persistence 保存 Thread、History 和恢复状态。

## 2. Agent Runtime 的控制边界

需要区分不同控制对象：

| 控制对象 | 职责 | 典型接口 |
|---|---|---|
| Process | 进程启动、退出、资源、工作目录 | OS Process / PTY |
| Runtime | 底层服务连接、能力发现、资源管理 | SDK / Server Client |
| Session | 会话创建、消息、历史、恢复 | SDK / App Server / ACP |
| Turn | 一轮任务的启动、中断、事件和结果 | SDK / RPC / ACP |

一个 Runtime Process 可能承载多个 Session；一个 Session 可以有多个 Turn；一个 Turn 可能包含多次模型请求、工具调用和子任务。

```text
Runtime Instance
├── Process A
│   ├── Session 1
│   │   ├── Turn 1
│   │   └── Turn 2
│   └── Session 2
└── Process B
    └── Session 3
```

因此 PID 不能作为 Agent ID，Agent ID 也不能作为 Task ID。

## 3. 领域对象必须分离

| 对象 | 含义 |
|---|---|
| Task | 用户希望完成的业务工作 |
| Run | 一次编排执行及其生命周期 |
| Dispatch | 将 Task 分派给 Agent 的一次执行尝试 |
| Agent | 逻辑执行者身份及 Profile |
| Runtime | 实际运行的 Harness 实例 |
| Session | 底层 Agent 会话 |
| Turn | Session 中的一轮执行 |
| Process | 操作系统进程 |
| Workspace | Agent 实际读写的代码空间 |
| Artifact | 报告、Diff、测试结果等交付物 |

---

# 第二部分：底层协议与接入方式

## 4. 六种主要接入方式

| 方式 | 本质 | 典型代表 | 适用场景 |
|---|---|---|---|
| Native SDK | 直接调用厂商程序库 | Claude Agent SDK | 深度集成单一 Harness |
| Native App Server | 连接 Agent 提供的常驻 RPC 服务 | Codex App Server、OpenCode Server | 完整控制 Thread/Turn/Events |
| ACP | Agent Client 与 Agent 的开放协议 | Copilot ACP、其他 ACP Agent | 跨厂商标准化接入 |
| MCP | Agent 调用外部 Tools/Resources/Prompts | Paseo Tool Catalog、T3 delegate_task | 把宿主能力暴露给 Agent |
| CLI / Structured Output | 启动命令行并使用参数、stdin/stdout、JSONL | Codex exec 等 | 无 SDK/Server 时的兼容接入 |
| PTY / Terminal | 模拟终端输入输出并管理进程 | 通用 CLI Agent | 交互式 CLI 兜底 |

这些方式不是严格的能力等级。SDK 是程序库，App Server 是服务接口，ACP 是开放协议，MCP 是工具协议，CLI/PTY 是运行和交互方式。SDK 可能内部启动进程；ACP 也可能通过 stdio 启动 Agent。

## 5. Native Agent SDK

Native SDK 是厂商提供的程序级接口。以 Claude Agent SDK 为例，宿主应用可调用其 query/session 能力，消费结构化事件，并使用 Agent Harness 自带的工具执行和权限机制。它与自行调用 Messages API 并实现 Agent Loop 不同。

```typescript
import { query } from "@anthropic-ai/claude-agent-sdk";

const result = query({
  prompt: "分析当前项目并找出潜在缺陷",
  options: {
    cwd: process.cwd(),
    allowedTools: ["Read", "Glob", "Grep"]
  }
});

for await (const message of result) {
  console.log(message);
}
```

**优势：** 能力较完整、类型较明确、事件结构丰富、通常能使用原生权限与工具能力。  
**局限：** 厂商绑定、SDK 版本变化、不同 SDK 事件模型不统一，恢复能力也取决于 SDK。

建议用于核心 Harness 的深度集成。

官方资料：https://platform.claude.com/docs/en/agent-sdk/overview

## 6. Native App Server / RPC：以 Codex App Server 为例

Codex App Server 是可由外部应用启动和管理的服务进程。宿主通过 JSON-RPC 风格的双向协议与其通信。常见 stdio 模式下，双方通过 stdin/stdout 交换 JSONL 消息。App Server 内部管理 Codex Runtime、Thread、Turn、工具执行和审批。

```text
Agentic Work OS
    │ stdin/stdout JSONL
    ▼
codex app-server
    ▼
Codex Runtime
    ├── Thread Manager
    ├── Turn Manager
    ├── Tool Execution
    ├── Permission
    └── Event Stream
```

| 方法/事件 | 用途 |
|---|---|
| `initialize` | 协议初始化、能力协商 |
| `thread/start` | 创建 Thread |
| `thread/resume` | 恢复 Thread |
| `thread/read` / `thread/list` | 读取或查询 Thread |
| `turn/start` | 启动一轮执行 |
| `turn/interrupt` | 中断执行 |
| `item/started` / `item/updated` | 执行项事件 |
| `turn/completed` | Turn 结束通知 |
| 审批请求/响应 | 宿主处理权限决策 |

关键价值是双向通信：宿主发送命令，Agent Runtime 主动推送进度、工具调用、Diff、审批请求和完成事件。它比解析终端文本可靠得多。

官方资料：https://developers.openai.com/codex/app-server/  
源码：https://github.com/openai/codex

## 7. ACP：跨 Agent 接入标准

Agent Client Protocol 的设计目标类似 LSP：让不同 Agent 能被不同客户端以统一协议管理。ACP 基于 JSON-RPC 2.0，常见传输为 stdio，支持初始化、能力协商、Session 创建/加载、Prompt、Session 更新、取消和权限交互。

```text
ACP Client                ACP Agent
    │                         │
    ├──── initialize ─────────►│
    │◄─── capabilities ────────┤
    ├──── session/new ────────►│
    │◄─── sessionId ───────────┤
    ├──── session/prompt ─────►│
    │◄─── session/update ──────┤
    │◄─── prompt response ─────┤
```

| 方法/能力 | 作用 |
|---|---|
| `initialize` | 握手和能力协商 |
| `session/new` | 新建会话 |
| `session/load` | 加载会话 |
| `session/prompt` | 发送任务 |
| `session/cancel` | 取消执行 |
| `session/update` | 执行事件通知 |
| Permission | 请求宿主授权 |
| Terminal / File interaction | 依 Agent 实现提供相应能力 |

ACP 不保证所有 Agent 支持全部可选能力。它也不负责业务 Task、DAG 调度、跨 Agent 消息总线、Git Worktree 生命周期、重试策略或全局审批流程。

官方资料：https://agentclientprotocol.com/

## 8. MCP 与 ACP 的根本区别

| 维度 | ACP | MCP |
|---|---|---|
| 主要对象 | Agent Runtime / Session | Tools / Resources / Prompts |
| 创建 Agent Session | 是 | 不是标准职责 |
| 发送 Agent Prompt | 是 | 不是标准职责 |
| 中断 Turn | 是 | 不是标准职责 |
| 接收 Agent 执行事件 | 是 | 不是标准职责 |
| 暴露外部工具 | 不是核心目的 | 是 |
| 多 Agent 管理 | 可作为连接基础 | 需要宿主自行实现工具业务 |

Paseo 的模式是 Agent 调用 MCP `create_agent`，MCP Server 将请求交给 AgentManager，AgentManager 再使用相应 Provider Adapter 创建目标 Agent。MCP 只是调用入口，实际的 Agent 管理业务并不依赖 MCP 本身。

## 9. A2A：跨 Agent 系统协作

A2A 面向不同 Agent 系统之间的发现、任务委派、状态和结果交换，更适合远程 Agent 服务、跨平台或跨组织协作。

| 协议 | 主要职责 |
|---|---|
| ACP | 客户端如何控制一个 Agent |
| A2A | 不同 Agent 系统之间如何协作 |
| MCP | Agent 如何调用工具 |
| JSON-RPC | 如何进行 RPC 消息交互 |

官方资料：https://a2a-protocol.org/

## 10. CLI / PTY 兼容方式

```typescript
import { spawn } from "node:child_process";

const child = spawn("some-agent", ["--some-option"], {
  cwd: "./workspace",
  shell: false,
  stdio: ["pipe", "pipe", "pipe"]
});
```

普通 CLI 可使用参数、stdin/stdout、JSONL 和退出码；PTY 用于交互式终端，需处理 ANSI、终端尺寸、提示输入、权限交互、进程退出，以及 Windows ConPTY 与 Unix PTY 差异。

CLI/PTY 应作为兼容路径，而不是核心结构化接口。

---

# 第三部分：四个参考项目的真实实现

## 11. T3 Code：跨 Provider Thread Delegation

源码：https://github.com/pingdotgg/t3code/tree/main/apps/server/src/orchestration-v2

T3 Code 支持两类子 Agent：

- **Provider-native Subagent：** 由 Claude/Codex 等底层 Harness 自己创建，T3 主要负责观察。
- **T3-delegated Subagent：** Agent 调用 T3 提供的 `delegate_task`，T3 Server 创建一个独立 Thread。

```text
Parent Thread
   │ delegate_task (MCP)
   ▼
ThreadManagementService
   ▼
ThreadLaunchService
   ├── Allocate Thread ID
   ├── Resolve Provider
   ├── Prepare Workspace
   ├── Create Run
   └── Send Initial Message
   ▼
Child Thread
```

Child Thread 拥有自己的 Thread ID、Run、Provider Session、Workspace 和执行历史。父 Agent 的完整聊天历史不会自动复制给子 Agent；子 Agent 主要接收显式任务 Prompt 与必要附件。完成结果通过 T3 的 Thread/Run 管理机制交还父 Agent。

重点源码：

- `apps/server/src/orchestration-v2/ThreadLaunchService.ts`
- `apps/server/src/orchestration-v2/ThreadManagementService.ts`
- `apps/server/src/orchestration-v2/Orchestrator.ts`
- `apps/server/src/mcp/`

## 12. Paseo：Daemon + AgentManager + Provider Adapter

架构：https://github.com/getpaseo/paseo/blob/main/docs/architecture.md  
生命周期：https://github.com/getpaseo/paseo/blob/main/docs/agent-lifecycle.md  
源码：https://github.com/getpaseo/paseo/tree/main/packages/server/src/server/agent

Paseo 是 Client-Server 系统。Node.js Daemon 负责 Agent 创建、运行、停止、恢复、归档、Timeline、WebSocket 事件和 Agent-to-Agent Tools。Desktop、CLI、Mobile 等 Client 通过 WebSocket 与 Daemon 通信。

```text
Desktop / CLI / Mobile
       │ WebSocket
       ▼
Paseo Daemon
       ▼
AgentManager
       ├── Claude Agent SDK
       ├── Codex App Server
       ├── Copilot ACP
       ├── OpenCode Adapter
       └── Pi Adapter
```

Paseo 内部的 Tool Catalog 与 MCP 分离：

- 能注册原生工具的 Provider 直接接收经过策略过滤的工具目录。
- 只支持 MCP 的 Provider 则由 Daemon 注入内部 MCP Server。
- 两种方式复用同一套工具业务逻辑。

消息协作通过 Daemon 中转：消息持久化、按目标 Agent 投递、根据 Provider 能力选择 Queue/Steer/Interrupt，完成时通过订阅或通知唤醒父 Agent。代码协作则通过 Workspace、Git Worktree 和 Artifact 完成。

关键源码：

- `packages/server/src/server/agent/agent-manager.ts`
- `packages/server/src/server/agent/agent-sdk-types.ts`
- `packages/server/src/server/agent/agent-storage.ts`
- `packages/server/src/server/agent/agent-prompt.ts`
- `packages/server/src/server/agent/providers/`
- `packages/server/src/server/agent/tools/`
- `packages/server/src/server/agent/timeline/`

## 13. Orca：Terminal 与 Structured Session 双执行路径

源码：https://github.com/stablyai/orca/tree/main/src/main/runtime

Orca 的 Worker Start 不是简单 spawn 进程。启动流程包含参数解析、Workspace 解析、Preflight、创建 Dispatch、放置 Worker、Readiness 检查、Prompt 交付和启动结果记录。

```text
worker-start
   ▼
Preflight
   ▼
Create Dispatch
   ▼
Resolve Workspace
   ▼
Place Worker Agent
   ▼
Agent Readiness
   ▼
Deliver Prompt
   ▼
Worker Running
```

Orca 可以使用现有 Terminal、新建 Terminal、Structured Agent Session 或远程 Host。普通 Terminal Worker 可以通过 Orca Mail 工具收取任务消息并汇报 `worker_done`；Structured Session 则可通过结构化接口控制。

重点源码：

- `src/main/runtime/rpc/methods/orchestration/worker/start/local-worker-start.ts`
- `src/main/runtime/rpc/methods/orchestration/worker/start/local-worker-start-dispatch.ts`
- `src/main/runtime/orchestration/db/`
- `src/main/runtime/terminal/`

## 14. Kettu：AgentConnection + Workflow Engine

源码：https://github.com/KettuAI/Kettu/tree/main/src/agent-host

Kettu 通过 Agent Catalog 检测本机 Agent、安装路径、版本、启动命令和可用协议。LaunchKind 包括 `package`、`binary`、`uvx`、`node-script` 等。AgentConnection 是统一连接接口，各 Agent 由自己的 Driver 实现。

Workflow Engine 为每个 Step 建立对应 Agent Session，传入 Prompt、角色、附件和前序交付物。Agent 通过 `report_step` MCP Tool 提交 Outcome 与交付物；Engine 校验后，根据预定义 Workflow 箭头推进下一步。

```text
Workflow Engine
    ├── Resolve current step
    ├── Select Agent / Harness / Model
    ├── Create step session
    ├── Build prompt + attachments
    ├── Receive report_step
    ├── Validate hand-in
    └── Follow declared outcome
```

Kettu 还会把 `allowed_paths` 等限制带入工具调用权限检查，而不是只在 Prompt 中提醒 Agent。

重点源码：

- `src/agent-host/catalog.ts`
- `src/agent-host/connection.ts`
- `src/agent-host/acp/connection.ts`
- `src/agent-host/workflow/engine.ts`
- `src/agent-host/workflow/prompts.ts`
- `src/agent-host/workflow/tools.ts`

## 15. 四种实现机制比较

| 项目 | 底层接入核心 | 协作通道 | 最值得借鉴 |
|---|---|---|---|
| T3 Code | Provider Driver + 独立 Thread/Run | `delegate_task`、Thread Result | 跨 Provider 委派与 Thread 管理 |
| Paseo | Daemon + AgentManager + Native/ACP Adapter | Message Queue、Subscription、MCP Tools | Runtime 生命周期与消息路由 |
| Orca | Terminal / Structured Session 双路径 | Orca Mail、Dispatch、Coordinator Inbox | Worker 启动、Readiness、执行资源管理 |
| Kettu | AgentConnection + 多 Driver | Workflow Prompt、`report_step`、Artifact | Harness 适配与确定性 Workflow |

---

# 第四部分：Agentic Work OS 统一抽象设计

## 16. 总体架构

```text
Presentation Layer
  Desktop UI / CLI / Browser Extension
                 │
Control Plane
  Task Manager / Orchestrator / Agent Manager
  Workspace Manager / Message Router / Policy
  Event Manager / Recovery Manager
                 │
Agent Runtime Layer
  Session Manager / Turn Manager / Process Manager
  Provider Registry / Protocol Registry / Event Normalizer
                 │
Protocol Adapter Layer
  Codex App Server / Claude SDK / ACP
  OpenCode Server / MCP / CLI / PTY
                 │
Execution Infrastructure
  Local Processes / Git Worktrees / Filesystem
  Shell / Sandbox / Remote Hosts
                 │
Persistence
  SQLite / Event Journal / Artifacts
```

建议首版采用单机、单 Daemon、SQLite、Filesystem，不提前引入 Kafka、Redis 或 Kubernetes。

## 17. Provider、Harness、Runtime、Protocol、Adapter、Profile、Session

| 概念 | 定义 | 示例 |
|---|---|---|
| Provider | Agent 产品或模型服务来源 | Anthropic、OpenAI |
| Harness | 管理 Agent 执行循环的软件 | Claude Code、Codex |
| Runtime | Harness 的实际运行实例 | 一个 Codex App Server |
| Protocol | 控制 Runtime 的接口 | ACP、JSON-RPC |
| Adapter | 将协议接入统一接口的实现 | CodexAdapter |
| Agent Profile | 角色、指令、能力和权限配置 | Code Reviewer |
| Session | 一段持续 Agent 会话 | Codex Thread |

Profile 不应绑定固定模型。Code Reviewer Profile 可以选择 Claude、Codex 或 OpenCode 执行。

```typescript
interface AgentProfile {
  id: string;
  name: string;
  description?: string;

  role: string;
  systemPrompt?: string;

  preferredHarnesses: string[];
  preferredModels?: string[];

  capabilities: string[];

  permissionPolicy: PermissionPolicy;
  toolPolicy: ToolPolicy;
}
```

## 18. Agent Runtime Adapter 接口

建议分成 Runtime、Session、Turn 三个接口，避免一个万能接口承担所有职责。

```typescript
interface AgentRuntimeAdapter {
  readonly id: string;
  readonly protocol: ProtocolKind;

  discover(): Promise<RuntimeDescriptor>;

  connect(
    options: RuntimeConnectOptions
  ): Promise<RuntimeConnection>;

  dispose(): Promise<void>;
}

interface AgentSessionAdapter {
  createSession(
    options: CreateSessionOptions
  ): Promise<AgentSessionDescriptor>;

  resumeSession(
    options: ResumeSessionOptions
  ): Promise<AgentSessionDescriptor>;

  closeSession(sessionId: string): Promise<void>;

  getSession(sessionId: string): Promise<AgentSessionDescriptor>;

  listSessions(): Promise<AgentSessionDescriptor[]>;
}

interface AgentTurnAdapter {
  startTurn(
    sessionId: string,
    input: AgentInput
  ): Promise<AgentTurnDescriptor>;

  sendMessage(
    sessionId: string,
    input: AgentInput
  ): Promise<MessageReceipt>;

  interruptTurn(
    sessionId: string,
    turnId: string
  ): Promise<InterruptResult>;

  subscribe(
    sessionId: string,
    handler: AgentEventHandler
  ): Subscription;
}
```

不同 Adapter 内部可以完全不同，只要求满足外部契约。Native SDK、App Server 和 ACP 不应被强制实现成相同的内部执行方式。

## 19. Capability Discovery

```typescript
interface AgentCapabilities {
  session: {
    create: boolean;
    resume: boolean;
    fork: boolean;
    close: boolean;
  };

  turn: {
    interrupt: boolean;
    steer: boolean;
    queue: boolean;
  };

  events: {
    structured: boolean;
    streaming: boolean;
    toolCalls: boolean;
    usage: boolean;
  };

  permissions: {
    request: boolean;
    approve: boolean;
    reject: boolean;
  };

  tools: {
    inject: boolean;
    mcp: boolean;
  };

  collaboration: {
    nativeSubagents: boolean;
    childSessionDiscovery: boolean;
    nativeHandoff: boolean;
  };
}
```

必须区分：

1. 协议理论支持。
2. Provider 声明支持。
3. 当前版本可用。
4. 当前 Session 已启用。

Native Subagents 与 External Delegation 也是不同能力。

## 20. 统一事件模型

不同 Agent 的事件名称完全不一样。需要在 Adapter 层统一转换。

```typescript
type AgentEvent =
  | {
      type: "session.started";
      sessionId: string;
    }
  | {
      type: "turn.started";
      sessionId: string;
      turnId: string;
    }
  | {
      type: "message.delta";
      sessionId: string;
      text: string;
    }
  | {
      type: "tool.started";
      toolCallId: string;
      toolName: string;
    }
  | {
      type: "tool.completed";
      toolCallId: string;
      result?: unknown;
    }
  | {
      type: "permission.requested";
      requestId: string;
      details: unknown;
    }
  | {
      type: "turn.completed";
      sessionId: string;
      turnId: string;
      outcome: "success" | "failure" | "cancelled";
    }
  | {
      type: "session.error";
      sessionId: string;
      error: string;
    };

interface EventEnvelope {
  id: string;
  source: string;
  protocol: string;

  timestamp: number;

  taskId?: string;
  runId?: string;
  agentId: string;
  sessionId?: string;
  turnId?: string;

  sequence?: number;

  normalized: AgentEvent;
  raw?: unknown;
}
```

UI 使用 Normalized Event；Provider 特殊能力使用 Raw Event。必要时保存原始事件或其文件引用，避免统一模型丢失厂商特定信息。

## 21. Process Manager 与 Session Manager 分离

一个 App Server 进程可能管理多个 Thread；ACP Agent 的 Session 数量取决于 Agent 实现；CLI 可能每次执行启动独立进程。不能把 PID 与 Session ID 绑定。

```typescript
interface ProcessRecord {
  id: string;
  pid?: number;

  command: string;
  args: string[];

  cwd: string;

  startedAt?: string;
  exitedAt?: string;

  exitCode?: number;
  status: ProcessStatus;
}

interface AgentSessionRecord {
  id: string;
  agentId: string;

  runtimeId: string;
  nativeSessionId?: string;

  processId?: string;

  workspaceId?: string;
  status: SessionStatus;
}
```

---

# 第五部分：多 Agent 协作业务实现

## 22. 创建 Agent 的业务流程

```text
User
 ▼
Task Manager
 ▼
Resolve Agent Profile
 ▼
Select Harness + Protocol Adapter
 ▼
Create Workspace
 ▼
Create Agent Record
 ▼
Create Session
 ▼
Start Turn
 ▼
Subscribe Events
 ▼
Persist Events + Update Status
 ▼
Return Agent Status
```

实际业务顺序应先解析 Profile 和能力约束，再选择 Harness/Adapter，准备 Workspace 和权限，持久化 Agent/Session 意图，创建底层 Session，启动 Turn，订阅事件。

## 23. 三种协作机制

### 23.1 Parent-Child Delegation

参考 T3 Code 和 Paseo。父 Agent 动态创建子 Agent，子 Agent 有独立 Session 和 Workspace，完成后把结果返回父 Agent。

适合：

- 探索。
- 跨模型对比。
- 独立代码审查。
- 临时委派。

### 23.2 Workflow Delegation

参考 Kettu。系统根据 DAG 和 Step Outcome 调度 Agent。Agent 只能提交允许的 Outcome，不能任意跳过步骤。

适合：

- 规范化研发流程。
- CI/CD。
- 人工审核门禁。

### 23.3 Message-based Collaboration

参考 Paseo 和 Orca。Agent 通过统一 Message Router 发送任务、问题、答案、结果和取消请求。

适合：

- 多轮协作。
- 动态追加需求。
- Worker 向 Coordinator 提问。
- 运行中的补充指令。

## 24. Agent-to-Agent 消息路由

建议宿主中心化通信，不让 Worker 直接连接其他 Worker 的底层 RPC。这样才能统一持久化、授权、审计、重试和恢复。

```typescript
interface AgentMessage {
  id: string;

  runId: string;

  fromAgentId: string;
  toAgentId: string;

  type:
    | "task"
    | "question"
    | "answer"
    | "result"
    | "notification"
    | "cancel";

  payload: unknown;

  correlationId?: string;
  causationId?: string;

  createdAt: string;
}
```

- `correlationId` 关联请求与响应。
- `causationId` 追踪消息因果。

消息投递状态可为：

```text
pending
   |
   v
delivering
   |
   +---- delivered
   |
   +---- retrying
   |
   +---- failed
```

`delivered` 只代表目标 Runtime 接受消息，不代表 Agent 已完成处理。

## 25. 正在运行的 Agent 如何接收消息？

| 模式 | 含义 | 适用条件 |
|---|---|---|
| Queue | 当前 Turn 结束后发送 | 默认安全策略 |
| Steer | 修改当前执行方向 | Provider 支持实时 steering |
| Interrupt | 中断当前 Turn 后发送 | 需要立即改变方向 |
| Native Handoff | 调用 Provider 原生交接 | Provider 有专用能力 |

不能假设所有 Agent 都支持实时 Steering。若不支持，默认排队；如果父 Agent 正在执行 Turn，不能盲目并发开启第二个 Turn。

## 26. Worker 完成后唤醒父 Agent

```text
Worker
  ▼
Persist result to database
  ▼
Publish completion event
  ▼
Notify parent subscription
  ▼
Resume / prompt parent session
  ▼
Deliver result as new message
  ▼
Parent decides next action
```

结果必须先持久化再通知。父 Agent 如果正在运行，应根据 Provider 的 Queue/Steer/Interrupt 能力投递，而不是并发写入同一 Session。

## 27. Workspace 与代码共享

| 模式 | 机制 | 优缺点 |
|---|---|---|
| Shared Workspace | 多个 Agent 使用同一目录 | 共享即时，但易产生文件覆盖和竞态 |
| Isolated Worktree | 每个 Agent 独立分支/Worktree | 隔离好，最终需 Diff/Merge |
| Artifact Handoff | 通过文档、补丁、报告传递 | 可审计、适合阶段式 Workflow |

建议默认独立 Worktree；允许明确指定共享目录；Workflow 优先使用 Artifact Handoff；合并必须有冲突检查和审核。

Workspace 是文件隔离边界，不是完整安全沙箱。

---

# 第六部分：持久化、状态与恢复

## 28. 核心数据模型

| 实体 | 用途 |
|---|---|
| Project | 项目 |
| Task | 业务任务 |
| Run | 一次任务编排执行 |
| ExecutionPlan | 执行计划 |
| TaskDependency | 任务依赖 |
| AgentProfile | Agent 角色与配置 |
| Agent | Agent 身份 |
| AgentSession | 底层会话 |
| AgentTurn | 一轮执行 |
| Process | 操作系统进程 |
| Dispatch | 任务执行派发 |
| Workspace | 工作空间 |
| Message | Agent 间消息 |
| Event | 事件记录 |
| Decision | 人工审批与决策 |
| Artifact | 交付物 |

## 29. SQLite 核心表示例

```sql
CREATE TABLE agent_sessions (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    runtime_id TEXT NOT NULL,
    native_session_id TEXT,
    process_id TEXT,
    workspace_id TEXT,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE dispatches (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    agent_id TEXT,
    session_id TEXT,
    workspace_id TEXT,
    attempt INTEGER NOT NULL,
    status TEXT NOT NULL,
    started_at TEXT,
    completed_at TEXT,
    error TEXT
);

CREATE TABLE agent_events (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    session_id TEXT,
    turn_id TEXT,
    sequence INTEGER,
    event_type TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE agent_messages (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    from_agent_id TEXT NOT NULL,
    to_agent_id TEXT NOT NULL,
    message_type TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL,
    correlation_id TEXT,
    created_at TEXT NOT NULL,
    delivered_at TEXT
);
```

正式实现还需要外键、索引、唯一约束、事务策略、迁移版本、消息幂等键和文件系统 Artifact 引用。大体积输出不应直接塞入 SQLite。

## 30. 状态机分层

| 对象 | 建议状态 |
|---|---|
| Task | pending、ready、running、blocked、completed、failed、cancelled |
| Dispatch | created、starting、running、waiting_input、succeeded、failed、cancelled、unknown |
| Agent Session | initializing、idle、running、error、closed |
| Process | starting、running、exited、crashed、unknown |

Dispatch 失败不必然意味着 Task 失败；Task 可以有多个执行尝试。Session 关闭也不等于 Task 已结束。

## 31. 崩溃恢复与可靠性

建议启动恢复流程：

1. 读取数据库中活动 Process、Runtime、Session、Dispatch 记录。
2. 检查 OS 进程是否存在、Runtime 是否可连接。
3. 查询 Provider Session 是否可恢复，以及原 Turn 是否仍在执行。
4. 恢复可恢复的 Session；不能确认的状态标记为 `recovery_required` 或 `unknown`。
5. 核对 Workspace、Task、审批和 Artifact 状态后，再决定继续、重试或人工处理。

不要承诺 Exactly Once。外部操作可能已经成功，但 Daemon 在收到确认前崩溃。建议使用持久化命令意图、幂等请求 ID、执行前后状态、结果核对和 Unknown 状态；文件修改、提交、推送、部署等操作不能盲目重试。

---

# 第七部分：安全、权限与隔离

## 32. Capability-based Permission

```typescript
interface AgentPermissionPolicy {
  filesystem: {
    read: string[];
    write: string[];
    deny: string[];
  };

  shell: {
    enabled: boolean;
    allowedCommands?: string[];
  };

  network: {
    enabled: boolean;
    allowedHosts?: string[];
  };

  agents: {
    createChildren: boolean;
    maxDepth: number;
    maxChildren: number;
  };

  approval: {
    requireFor: string[];
  };
}
```

权限不能只靠 Prompt。应在工具执行层、Provider Permission Hook、Workspace 和 OS 隔离层落实。

建议子权限取以下策略的交集：

```text
Child Permission
    =
Parent Permission
    ∩ Profile Permission
    ∩ Workspace Permission
    ∩ Run Policy
```

凭据不得写入 Prompt；不要无差别继承父进程环境变量；Provider 认证信息由 Adapter 管理；日志必须脱敏。

---

# 第八部分：可替换架构与策略

## 33. 四个可替换维度

| 维度 | 解决问题 | 候选实现 |
|---|---|---|
| Harness Strategy | 谁执行 | Codex、Claude Code、OpenCode、Pi、ACP Agent |
| Protocol Strategy | 如何控制 | Native SDK、App Server、ACP、CLI、PTY |
| Orchestration Strategy | 如何组织工作 | Dynamic Delegation、DAG、Task Queue、Human Gate |
| Execution Strategy | 在哪里执行 | Local Process、Worktree、Container、Remote Host |

同一个 Task 可以组合不同 Harness、Protocol、Orchestration 和 Execution Strategy。切换其中一个维度不应迫使其他维度重写。

## 34. Registry 插件机制

```typescript
interface HarnessDefinition {
  id: string;
  name: string;

  detect(): Promise<boolean>;

  protocols: ProtocolKind[];

  capabilities: AgentCapabilities;

  createAdapter(
    config: HarnessConfig
  ): Promise<AgentRuntimeAdapter>;
}

registry.register(codexDefinition);
registry.register(claudeDefinition);
registry.register(acpDefinition);
```

Registry 还应管理 Harness 版本、SDK/ACP/App Server 版本、操作系统兼容性、已知限制和功能降级规则。

---

# 第九部分：分阶段实施计划

## 35. 五阶段路线

| 阶段 | 建设内容 | 验收标准 |
|---|---|---|
| Phase 1：Runtime 接入 | Codex App Server、Generic ACP、CLI Adapter；Session/Turn/Event/Process 管理 | 可靠启动、控制、观察、中断、恢复一个 Codex Agent |
| Phase 2：多 Harness | Claude SDK、OpenCode、ACP Provider、Capability Discovery | 同一 Task 可切换不同 Harness |
| Phase 3：Agent Collaboration | Profile、Parent/Child、Message、通知、Worktree、结果回收 | 一个 Agent 能创建并协调不同 Harness 的 Agent |
| Phase 4：Orchestration | Dynamic Delegation、DAG、Decision Gate、Retry、Artifact Handoff | 同一 Task 可选不同编排策略 |
| Phase 5：远程与高级能力 | Remote Host、A2A、Sandbox、资源回收 | 跨设备、跨 Harness 协作 |

## 36. Phase 1 推荐目录结构

```text
packages/
  agent-runtime/
    src/
      core/
        runtime.ts
        session.ts
        turn.ts
        events.ts
        capabilities.ts
      adapters/
        codex/
          codex-adapter.ts
          codex-rpc-client.ts
          codex-event-mapper.ts
        acp/
          acp-adapter.ts
          acp-client.ts
          acp-event-mapper.ts
        cli/
          cli-adapter.ts
          process-manager.ts
      registry/
        harness-registry.ts
        protocol-registry.ts
      persistence/
        runtime-store.ts
        session-store.ts
        event-store.ts
```

## 37. 第一阶段验收测试

| 测试 | 验收要求 |
|---|---|
| 创建 Session | 返回有效 Session ID |
| 连续发送 Prompt | 顺序正确，不丢失 |
| 流式事件 | 正确归一化和展示 |
| 工具调用 | 识别开始、权限请求、完成 |
| 中断执行 | 确认底层 Turn 已停止 |
| 恢复 Session | 恢复原上下文或明确报告不支持 |
| Daemon 重启 | 不产生孤儿进程，状态可核对 |
| Provider 崩溃 | 正确报告错误与恢复状态 |
| 取消任务 | 清理关联执行资源 |
| 不支持能力 | 明确报告，不静默假装成功 |

---

# 第十部分：技术决策与风险

## 38. 哪些能力自己实现，哪些复用？

| 能力 | 建议 |
|---|---|
| Agent Runtime 接入 | 复用 Native SDK / App Server / ACP |
| Provider Adapter | 自己实现 |
| Agent 生命周期 | 自己实现 |
| Process 管理 | 复用成熟 OS 库，自己管理业务状态 |
| MCP | 复用官方 SDK |
| Agent 消息总线 | 自己实现 |
| Task / Dispatch | 自己实现 |
| Workflow Engine | 首版轻量自研 |
| Git Worktree | 调用原生 Git |
| Event Persistence | SQLite |
| Remote Transport | 后续扩展 |
| A2A | 有远程协作需求再引入 |

## 39. 最终协议选择

| 目标 | 首选 |
|---|---|
| 完整控制 Codex | Codex App Server |
| 完整控制 Claude Code | Claude Agent SDK |
| 兼容大量第三方 Agent | ACP |
| 让 Agent 管理其他 Agent | MCP Tool Catalog |
| 跨独立 Agent 系统协作 | A2A |
| 兼容不支持协议的 CLI | CLI / PTY |
| 执行环境 | Process / Worktree / Sandbox |

## 40. 容易忽略的关键问题

- Provider Native Child 与宿主 Managed Child 的管理权不同。宿主可能只能观察原生子 Agent，未必能向其发送消息或停止。
- Session Resume 不等于 Task 恢复。还必须核对 Dispatch、Process、Workspace、审批和 Artifact。
- 统一协议不等于统一功能。能力必须协商、检测、记录并明确降级。
- Agent 协作不等于共享聊天。可靠协作应建立在 Task Contract、Message、Artifact、Workspace 和 Event 上。
- Workspace 是文件隔离边界，不是安全沙箱；需要 OS 权限、网络控制和凭据隔离。
- 消息已投递不代表 Agent 已完成；进程存在不代表 Turn 仍在运行；Turn 完成不代表业务 Task 完成。

---

# 第十一部分：最终架构决策

## 41. 目标架构

```text
Product Layer
  Task-first / Project / Workspace / Human Review
                 │
Orchestration Layer
  Dynamic Delegation / Declarative Workflow
  Task / Run / Dispatch / Message / Decision / Artifact
                 │
Agent Control Layer
  Agent Manager / Session Manager / Process Manager
  Event Manager / Policy Manager / Recovery Manager
                 │
Integration Layer
  Native SDK / Native RPC / ACP / CLI / PTY / MCP
                 │
Execution Layer
  Codex / Claude Code / OpenCode / Pi / Other Agents
  Local Process / Worktree / Remote Host
                 │
Persistence & Observability
  SQLite / Event Journal / Logs / Traces / Artifacts
```

## 42. 五条架构原则

1. **Native First, Standard Second, CLI Last：** 优先原生 SDK/App Server，其次 ACP，最后 CLI/PTY。
2. **Agent Identity 与 Runtime Instance 分离：** 一个 Agent 可以更换 Runtime，一个 Runtime 可以管理多个 Session。
3. **Task、Dispatch、Session、Process 各自独立：** 业务状态与底层运行状态不能耦合。
4. **宿主中心化管理协作：** 通过 Message Router、Event Manager、Artifact Store 统一协作和审计。
5. **编排策略可替换：** Dynamic Delegation 与 Declarative Workflow 最终落到统一 Task Runtime。

## 43. 最终结论

Agentic Work OS 最适合定位为：

**Local-first, Protocol-agnostic Agent Control Plane。**

它不重新实现 Claude Code 或 Codex 的 Harness，而是统一管理已有 Agent Harness。

核心竞争力在于：

- 可靠启动和恢复 Agent。
- 统一不同 Harness 的控制接口。
- 为 Agent 注入宿主管理工具。
- 可靠传递任务和结果。
- 管理代码资源与权限。
- 处理取消、超时、崩溃和重复执行。

最重要的实施取舍：先实现可靠的 Agent Runtime Manager，再建设动态委派、Workflow、自进化 Agent 和远程协作。

---

# 附录：官方资料与源码索引

## A. Agent Runtime 和协议

| 项目 | 官方资料 |
|---|---|
| Claude Agent SDK | https://platform.claude.com/docs/en/agent-sdk/overview |
| Codex App Server | https://developers.openai.com/codex/app-server/ |
| Codex Source | https://github.com/openai/codex |
| ACP | https://agentclientprotocol.com/ |
| MCP | https://modelcontextprotocol.io/ |
| A2A | https://a2a-protocol.org/ |
| OpenAI Agents SDK | https://openai.github.io/openai-agents-python/ |

## B. 参考产品源码

| 项目 | 重点研究对象 |
|---|---|
| T3 Code | https://github.com/pingdotgg/t3code |
| T3 Orchestration V2 | https://github.com/pingdotgg/t3code/tree/main/apps/server/src/orchestration-v2 |
| Orca | https://github.com/stablyai/orca |
| Orca Worker Start | https://github.com/stablyai/orca/tree/main/src/main/runtime/rpc/methods/orchestration/worker/start |
| Paseo | https://github.com/getpaseo/paseo |
| Paseo Architecture | https://github.com/getpaseo/paseo/blob/main/docs/architecture.md |
| Paseo Agent Lifecycle | https://github.com/getpaseo/paseo/blob/main/docs/agent-lifecycle.md |
| Paseo Agent Runtime Source | https://github.com/getpaseo/paseo/tree/main/packages/server/src/server/agent |
| Kettu | https://github.com/KettuAI/Kettu |
| Kettu Agent Host | https://github.com/KettuAI/Kettu/tree/main/src/agent-host |
| Kettu Workflow Engine | https://github.com/KettuAI/Kettu/blob/main/src/agent-host/workflow/engine.ts |

## 研究边界与实施提醒

本文结合公开源码、官方协议文档及架构资料整理。不同仓库持续快速演进，部分功能可能处于实验状态。接口名称、Provider 能力、版本兼容性和协议细节应以实施时锁定的 Git commit、官方文档及实际握手结果为准。代码和 SQL 示例为架构示意，不是参考项目的原样实现。

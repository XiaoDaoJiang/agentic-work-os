# 参考来源与融合边界

核验日期：2026-11-06。仅使用官方仓库/文档；下列采用方式是本项目设计判断，不是对外部项目可靠性的测评结论。没有复制第三方源码、图片、品牌或设计资产。

## 项目与具体落点

| 来源 | 本轮已核验内容 | 采用到哪里 | 明确不带入 |
|---|---|---|---|
| [Multica Runs](https://multica.ai/docs/tasks) | Issue 和一次 Run 分开，一项工作保留多次运行历史 | 任务详情→尝试选择→同 Run 证据，历史记录不覆盖 | Daemon、Squad、自动重试；不沿用外部 done 含义 |
| [Plane 详情](https://docs.plane.so/work-items/work-item-details) | 列表侧边 peek、内容与属性层次、在列表中持续浏览 | 任务侧栏与主详情稳定联动，保留位置和筛选 | Cycles/Modules、团队权限、整套富文本平台 |
| [Linear Views](https://linear.app/docs/custom-views) | 过滤后的工作视图、peek 快速查看 | 轻量任务筛选、减少导航切换 | 复杂视图管理或新的公共查询语言 |
| [Dagu Web UI](https://docs.dagu.sh/overview/web-ui) | 当前 Run 下的步骤、日志、输出、产物和失败定位 | 固定阶段条与同 Run 检查区，失败优先定位 | DAG/YAML 编辑、scheduler/worker、通用重试 |
| [Orca 首次使用](https://www.onorca.dev/docs/first-session)、[Diff 审阅](https://www.onorca.dev/docs/review/annotate-ai-diff) | 仓库/工作区上下文、Diff 阅读、批量反馈的集中审阅 | 仓库上下文可见、文件清单和 Diff 同屏、证据集中后作决定 | 并行 Agent、Terminal/SSH、Session restore、commit/push；批量送反馈仅列后续候选 |
| [AutoGPT Builder](https://agpt.co/product/build/)、[Platform](https://agpt.co/docs/platform/) | 块输入/输出检查、执行可视化；Platform 区分前端控制与后端执行 | 将固定阶段当作可检查步骤；明确输入、输出、失败与人工判断 | 通用 Canvas、外部连接器、连续自主 Agent、Marketplace |
| [AI SDK 文本流](https://ai-sdk.dev/docs/ai-sdk-core/generating-text)、[Codex App Server](https://developers.openai.com/codex/app-server) | 流与结构化事件、thread/turn 接口 | 沿用现有 driver 的事件来源与错误处理 | 第二套 Agent Loop、把 turn 完成当安全停止或任务 done |

## Orca 与 AutoGPT 身份

- Orca 采用官方组织仓库 [`stablyai/orca`](https://github.com/stablyai/orca)。官方文档由该仓库链接到 `onorca.dev`，与本项目“本地 CLI/Worktree/Diff”参考方向相符；不混用同名 Orca 模型/Harness 项目。
- 2026-11-06 `git ls-remote ... HEAD` 返回 Orca `439e28b8a288813ae94e404755b5ca74dab3923e`：[固定仓库入口](https://github.com/stablyai/orca/tree/439e28b8a288813ae94e404755b5ca74dab3923e)。本轮设计依据官方动态文档，未对该提交全部源码作审计。
- AutoGPT 指 [`Significant-Gravitas/AutoGPT`](https://github.com/Significant-Gravitas/AutoGPT) 的 Platform，非早期单一 CLI 循环。2026-11-06 HEAD 为 `ff7b0a6bb9ed188fa07f565c2bb19ff97d2ad5fc`：[固定入口](https://github.com/Significant-Gravitas/AutoGPT/tree/ff7b0a6bb9ed188fa07f565c2bb19ff97d2ad5fc)。`docs.agpt.co/platform/` 未能读取，使用仓库当前链接的 `agpt.co/docs/platform/` 与 Builder 官方页。
- 其他来源为以上日期读取的动态官方文档，未固定源码 SHA；这里只归纳交互模式，不断言其当前源码、取消或交付保证。

## 本地事实来源

W1 实施时补查了 [remix-run/history 的 createHashHistory](https://github.com/remix-run/history/blob/main/packages/history/index.ts)。它在自己创建的历史条目上保存位置索引，拦截前进或后退时先恢复原位置，用户同意后才重放跳转。手改 hash 可能没有索引，因此本项目用例分别覆盖地址栏跳转与浏览器前进、后退。任务列表旁阅读详情沿用 [Plane 的 side peek](https://docs.plane.so/work-items/work-item-details) 思路，运行状态与证据复用本仓现有接口。

- `docs/project-principles.md`：项目工作台、统一表达、真实工作驱动，不要求先证明无法被替代。
- `docs/mvp/00-founder-mvp-scope.md`、`docs/pm/70-mvp-wwa-backlog.md`：当前范围、原 Gate 边界及六切片。
- `docs/mvp/README.md`、`07-ai-sdk-migration.md`：记录中的实现状态、依赖与当前 profile 激活条件。
- `apps/server/src/contracts.ts`、`app.ts`：Task/Run/Evidence/Review 字段和实际 API。
- `apps/web/src/main.tsx`：当前表单、hash 选择、异步过期保护、Review 禁用、历史和完整性展示。
- `tests/e2e/fmvp-01.spec.mjs`、`fmvp-05.spec.mjs`、`session-readiness.spec.mjs`：持久化、恢复、键盘、窄屏、读取过期、写幂等与显式重试的已有检查。

## 许可与证据边界

Orca 官方仓库当前标示 [MIT](https://github.com/stablyai/orca/blob/main/LICENSE)；AutoGPT 有[根许可证](https://github.com/Significant-Gravitas/AutoGPT/blob/master/LICENSE)及子目录适用边界，不能凭“开源”二字推断任意模块可直接复制。Plane、Dagu、Multica 也有各自条款。本次只借鉴交互和信息结构；若后续确实复制某模块，必须以具体路径/版本核对许可证并保留要求的通知。

官方功能说明不构成本项目的真实可用证据。没有安装或运行这些参考项目，没有比较性能/安全/跨平台可靠性；设计模拟与真实产品验收始终分开。

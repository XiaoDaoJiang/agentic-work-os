# 第二阶段 · 一项工作可以交接，也可以先放一放

普通用户仍可输入一句话，拿到成果后验收或修改。工作多起来，才需要归属、引用与待处理列表。要换会话，让接手方按授权查看当前要求和指定版本。想沿用成功的做法，由人选用一次，再判断效果。

[核心词表](../../../GLOSSARY.md)保留工作、尝试、成果、决定四个概念。[行为规格](../../mvp/work-spec.md)规定使用者能看到的结果。这里说明第二阶段如何实现、验证和更换实现。原[设计稿](README.md)、[协议构想](agent-contract.md)与离线原型保留为比较材料。实际字段由[前后端共享定义](../../../apps/server/src/work-contract.ts)给出。

## 用一次社区活动检查五项能力

| 人的操作 | 可观察结果 | 首轮反馈和修正 |
| --- | --- | --- |
| 写邀请，第二稿加预算，第三稿从第一稿重写。打开「交接与轨迹」 | 新进程读到第一稿来源、现行预算、这次要求和决定。默认不含成果正文和文件 | 交接包拒绝相互冲突的关闭或决定记录。小窗口也能看到说明和下载反馈 |
| 把宣传和预算放到活动下面。邀请引用预算第二版 | 树可以折叠，按目录或标签查看仍是同一份工作。预算出现第三版，引用仍指向第二版 | 查看旧稿后返回，未保存的归属编辑仍在。离开项目会解除相关引用，移回不复活 |
| 在首页试用提问，选择雨天地点，拒绝一次操作 | 送出、收到、失效分别显示。拒绝一次操作不等于退回成果 | 拒绝过期轮次与重复请求编号。交完一题后可接着操作，完成后直接按 Esc 退出 |
| 暂不确认邀请，再做徒步路线，重启后先处理邀请 | 两份成果都能找回。验收和归档其中一项，另一项保留 | 代码工作台未选稿时显示总数，选中一份后显示另外还有几份 |
| 在已确认的周报上保存「结论附依据」，另一个周报明确选用 | 可看来源、移除和反馈。没有项目时仅限原工作。演示与真实工作隔离 | 来源迁走后旧做法永久停用，迁回也不恢复。新建与停用按钮分开，演示说明无法验证真实收益 |

## 哪些依赖可以替换

目标只对以下可重放的行为负责。没有在同一设备、模型、题集和预算下跑竞品，不作整体排名。

| 参考与决策 | 本项目增加的验收条件 | 替换时沿用的证据 |
| --- | --- | --- |
| [Orca CLI](https://orca.dev/docs/cli/reference)、[Pi](https://github.com/earendil-works/pi/blob/968e93846beaa5c881d32ed95dd8b7be072e323f/packages/agent/src/agent.ts#L448-L453)、[OpenTelemetry](https://opentelemetry.io/docs/specs/otel/trace/data-model/)。从现有事件提取少量事实，复用本机服务，暂不装遥测后台 | 目录共用时不猜最近工作。换进程不读旧会话，只能取到获准版本 | 本机关联与离线包使用同一查询定义。比较 current、show、read、trace 的正常及拒绝结果。将来 MCP 可以在查询外适配 |
| [T3 Code 侧栏](https://github.com/pingdotgg/t3code/blob/main/docs/user/thread-sidebar.md)、[React Flow](https://reactflow.dev/)、[react-arborist](https://github.com/jameskerr/react-arborist)。现在用 React 和 SQLite | 多层归属不能成环。展开关系只看一跳，不需要图引擎。目录是标签之外的定位线索，不产生读盘权限 | [分组函数](../../../apps/web/src/studio-grouping.ts)消费工作摘要和关系。日后替换树组件，使用原有浏览器用例核对选择、键盘、归档路径与固定版本 |
| [Codex 请求协议](https://github.com/openai/codex/blob/main/codex-rs/app-server-protocol/schema/typescript/ServerRequest.ts)、[T3 Code 权限](https://github.com/pingdotgg/t3code/blob/main/docs/user/permission-modes.md)、[Claude 输入](https://code.claude.com/docs/en/agent-sdk/user-input)。保留已用 SDK | 两题和一次操作可乱序回答。错会话、错轮次、已结束的请求均不投递。人发出答复后仍要等待执行端回执 | [原生转换](../../../apps/server/src/codex-questions.ts)与[工作台交互](../../../apps/server/src/work-interactions.ts)分开。第二种协议只测合成单选输入映射。更新 SDK 必须复核[安装补丁](../../../tools/patch-codex-provider.mjs)与实际运行 |
| [Multica](https://multica.ai/docs/tasks)、[SQLite 部分索引](https://www.sqlite.org/partialindex.html)。继续用持久锁和数据库约束 | A 待验收不挡 B，A 的包不能用于 B。未知锁、运行中和验收重放时仍禁止抢占 | 新存储需通过重启、并发请求、准备锁、历史决定、版本重放与包损坏反例。内存队列无法独自证明进程已停止 |
| [Hermes](https://github.com/NousResearch/hermes-agent)、[Inspect AI](https://inspect.aisi.org.uk/tasks.html)、[Harness²](https://arxiv.org/abs/2610.14224)。只保存明确选中的一句做法，对照计算与运行分开 | 使用过不能证明有用。跨项目或有害时停止新引用。保持历史决定和已使用快照 | 评估器接受 JSON 和 JSONL，用相同的配对与异常输入得出相同结果。外部评分器将来可以只输出观察值 |

这五项没有增加运行时包。已经对照验证两种交接来源和两种评估文件格式。树控件和数据库仍各有一种生产实现，尚未完成替换实测。Codex 仍是唯一执行器。

## 在新的本机会话读取工作

先运行 `npm run build:server`。在工作页选择要交接的版本。生成本机只读关联后，只把该文件交给可信任的本机 Agent。下例在项目根目录运行，路径和编号换成用户明确提供的文件和查询返回值。不要把关联文件内容贴进对话、日志或 Git。

```powershell
node tools/aw.mjs --help
node tools/aw.mjs current --link .\work.awlink
node tools/aw.mjs current --directory 活动 --link .\邀请.awlink --link .\预算.awlink
node tools/aw.mjs show 工作编号 --link .\work.awlink
node tools/aw.mjs trace 工作编号 --attempt 尝试编号 --after 0 --link .\work.awlink
node tools/aw.mjs read 成果编号 --link .\work.awlink
node tools/aw.mjs current --pack .\邀请.aw.json
```

- `current` 解析已授权来源。没有绑定返回 `unbound`，多项可选返回 `ambiguous`。先选择来源或工作，再继续。`--directory` 只筛选已授权工作。目录不等同执行时的临时副本。
- `read` 使用 `references` 中的编号。关联了另一项工作也不代表获准读取那一项。生成关联时选定版本和范围，30 分钟到期。替换关联、撤回或服务重启会使原关联失效。已经取走的内容不能收回。
- `--pack` 是一次离线导出，结构与事实的一致性检查不能证明作者身份。不能把离线包与在线关联混用。查询成功退出 0，其他状态退出 2。
- 关键事实包含 `v、id、workId、attemptId、seq、at、kind、source、summary`。在同一尝试内按 `seq` 读取，下一次传最后已见的序号，不假定序号连续。只在有证据时记录封存和资源释放。提问事件保留类别、关联和结果，回答内容不写进轨迹。执行日志与供应商会话不会作为交接历史导出。

如果接手方只能接收文件，可以用 `node tools/aw.mjs current --pack .\邀请.aw.json` 读出摘要，核对后把输出的 JSON 作为材料添加到新工作。不要把 `.awlink` 文件当成材料上传。换会话试验中，第三稿从第一稿起稿，第二稿留下 527 元的预算上限。关闭原服务后，新数据目录中的 Codex 只凭这一份摘要答出了三个事实。这条路径由人传递摘要，不依赖供应商会话或目录自动匹配。

## 如何判断一次做法值得保留

1. 先用相同的未见题、重复编号、模型、工具、权限、预算和时间上限各做两份。A 不用做法，B 只增加这条做法。评分时隐藏分组。把返工、失败、评分、子代理调用都算入费用。一次性的准备分钟数另列。
2. 人核对是否可用、用了多少人工分钟、有无越权等严重错误。写进[合成样例同款格式](paired-example.jsonl)。同一题同一轮必须有且仅有 A、B 两行。工具只核对输入的配置标识和预算，无法审计运行过程是否真的相同。
3. 在项目根目录运行 `node tools/evaluate-practices.mjs docs/plans/2026-12-26-workbench-v2/paired-example.jsonl 14`。不成对、配置不同或字段无效时退出 2。严重错误退出 3，要求停用并隐藏回本估计。离线评估命令不写工作台数据库。

样例 A、B 各花费 19 个费用单位，分别有 4 和 5 份可用，单位费用分别是 4.75 和 3.8。人工由 30 分钟变为 23 分钟，平均每项少 1.4 分钟。准备用了 14 分钟，保持同样效率需 10 项才抵消。只用于校验计算，真实收益仍需足量人工盲评。评价为有害会停用工作台里的做法，不会自动生成 Skill 或改写全局提示。

## 回归与本地数据

```powershell
npm run spec
npm run check
node tools/test-e2e.mjs "studio-(handoff|link|organization|interactions|practices)"
```

`npm run spec` 编译服务并执行 `apps/server/test/work-*.test.mjs`。新增的普通工作检查覆盖交接、本机关联、组织和做法、交互、资源占用和配对评估。`npm run check` 另外执行工程入口、质量规则、类型、构建和离线浏览器测试。[Windows 实机验证](../2026-12-26-local-work-design.md)独立执行。合成 App Server 用例覆盖主动提问，不能据此承诺真实模型一定发问。

- [迁移](../../../apps/server/src/migrations.ts)按顺序增加 v9 工作归属与引用、v10 执行位置和待验收约束、v11 做法与评价。升级前停止旧进程、备份整个数据目录，在独立副本验证。不能用旧程序直接回写已升级的库。回退使用升级前备份。测试用旧数据库由旧版迁移和合成记录构造。
- 当前尝试只允许写独立副本，工具禁网，`approval=never`。工作台可回答支持的问题，操作许可只能拒绝，无法扩大权限。未开放自动审核、完整访问、外部收件、后台调度、向量库和 MCP 服务。
- 真实清理会在移走副本前后分别核验一次。浏览器对真实验收和下载最多等待 180 秒，清理最多 330 秒。轻量写操作和演示仍是 30 秒。服务完成核验之前，不能根据按钮暂时消失就判断清理完成。若连接中断或总等待超时，请重新打开该版核对结果，工作台不会自动重发。
- 开启真实运行仍需要本机匹配的 G1 证据，真实验收与交付还需要 G2。新旧版本的测试记录不能混用。验收不会自动合并、推送或者发布。

## 本轮实测

在 Windows x64、Node.js 24.16.0、Codex CLI 0.177.3 上，执行和交付检验各满足 18 个必要条件。首轮文件捕获曾报告进程组仍有成员，原夹具中断并保留锁。后续在新的临时目录按原约束重跑。执行层版本为 `4a9cf8b`，到 `7c481fb` 仅改动普通工作前端及对应测试。

使用合成资料运行六个实机场景。附件提取、图文方案、工程执行与停止、命令核验、封存交付均在首轮通过。三稿修订首次在清理后归档失败。产品另用 35 秒慢响应复现了提前放开归档的问题。修正后，两档 PC 均在清理完成后只提交一次归档。再用未改动的[原实机用例](../../../tests/e2e/studio-codex.spec.mjs)从头复测，三稿验收、清理、归档、重启、下载和旧稿回看全部通过。

额外在两个独立场景检查跨工作行为。第一组先后运行两项真实工作，重启后先验收较早的结果，临时授权只能读对应版本，撤回后原关联读不到成果。第二组验证新会话能使用交接摘要，以及项目中明确选用的一句做法进入下一份结果。测试没有证实长期效率提升、第二个执行器实装、真实供应商主动提问或跨平台表现。

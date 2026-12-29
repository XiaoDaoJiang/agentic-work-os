# AWOS 测试分层与真实 Agent 验收

在产品仓库根目录使用 `fnm use`，以 `node -v` 确认运行时。以下表格回答要验证什么，实际文件、场景名和资格要求由 [test-levels.mjs](../../tools/test-levels.mjs) 管理。用 `node tools/test-levels.mjs --list` 查看当前分组。

## 1. 按改动选择最小证明

| 层 | 何时使用 | 必须真实 | 可替换 | 运行入口 |
| --- | --- | --- | --- | --- |
| T0 规则 | 状态、版本冲突、封包格式、验证契约 | 实际函数和独立预期 | 输入状态、历史事件 | `node tools/test-levels.mjs T0` |
| T1 界面与接口 | 工作编辑、目录与附件、归档、跨页与重开 | 受测页面、API 或 SQLite，按断言选真实边界 | Agent 回答、网络延迟、单条错误响应 | `node tools/test-levels.mjs T1` |
| T2 运行与交付 | Git、进程、回压、资源锁、封存、独立重放 | 受控进程、工作树、临时库、文件字节与恢复逻辑 | Agent 决策用脚本模拟 | `node tools/test-levels.mjs T2` |
| T3 执行器协议 | Provider、SDK 补丁、问题、许可、流与中断 | 驱动、SDK、事件解析与请求关联 | [合成 app-server](../../apps/server/test/fixtures/codex-app-server.mjs) | `node tools/test-levels.mjs T3` |
| T4 本机执行 | 首次接入、CLI/运行环境升级、真实工具和交付联调 | 授权账户、受验 CLI、真实模型、沙箱、工具和结果 | 仓库与附件用合成数据 | 按下文点名单个场景 |
| T5 产品体验 | 多轮修订、综合交付、模型质量评估 | 真实模型和任务链，人工复核内容 | 业务背景和素材可合成 | 按下文点名单个场景，记录人工结论 |

T0–T3 不调用真实模型。T1 包含离线浏览器回归，定位单一 UI 问题可先构建再跑 `node tools/test-e2e.mjs studio-placement --reporter=list`。T2 还包含实际运行 Node 的示例、交接与 CLI 场景。一个文件按最重依赖归到一层，变更同时影响多个边界时取并集。

**例子**。修改“读取材料并保存文件”时，页面选目录和切换模式用 T1，测试 Agent 写入固定文件后由真实 Git 检查源仓库和交付结果用 T2，回答乱序和迟到的授权用 T3。只有需要证明真实 Agent 读懂了材料、获准调用工具并写对位置时才额外跑 T4。用随机编号或独立计算的期望值检查落盘结果，不能只认回话结束或进程退出码。

## 2. 默认离线，真实调用逐项授权

1. 日常执行 `npm run check:changed`，已提交的分支比较用 `npm run check:changed -- --base <ref>`。核对输出实际选择了 server、studio、engineering 中哪些套件。交付候选运行 `npm run check`，现有 Windows/Linux CI 同样走该入口。[增量路由](../../tools/check.mjs)保留现有业务套件，额外运行分层和浏览器路由自测。
2. 首次搭建、协议升级或准备调用真实 Agent 时，先跑 `node tools/test-levels.mjs preflight`。它覆盖 G1 的三份离线前置测试、T3 与 Node Runner。任何失败先解决；关键平台用例跳过时查明原因。预检不生成 G1/G2，不承诺登录、模型或工具可用。
3. 真实场景只在用户明确授权的环境里运行。按任务核对下表的资格与成本，使用一次性仓库、合成附件、临时数据目录。为当前进程提供匹配的 `WORKOS_G1_EVIDENCE`，需要交付时另给 `WORKOS_G2_EVIDENCE`。使用产生证据时的 Node 绝对路径；即使版本号相同，换用另一个 fnm 安装也可能不匹配。
4. 只执行授权的一行，例如 `node tools/test-levels.mjs T4 attachment --live`。未指定场景、层级错误、缺证据或身份不匹配均应停止。只核对选择器时，先构建，再用 `node tools/test-e2e.mjs --live attachment --list`。该预览仅做 Playwright 收集，不运行模型。
5. 记录实际运行的命令、主机和运行时、通过、失败、跳过原因、是否调用真实模型。T4 核对文件、执行位置与资源收尾，T5 补充人的判断和未满足项。单个场景可能有多轮模型调用。取消、失败或未取到结果时，先查原 Run 和资源锁，不自动重发。

| 层与场景 | 需要的资格 | 重点核对 |
| --- | --- | --- |
| T4 execution | G1 + Worktree | 真实写入、中断、服务退出和重开 |
| T4 verification | G1 | 实际验证命令、前后版本、历史只读 |
| T4 delivery | G1 + Worktree + G2 | 封包、验收、重开、删除工作树后下载 |
| T4 attachment | G1 + G2 | 附件提取、只交付目标文件、独立核对内容 |
| T5 revision | G1 + G2 | 多轮修改后保留旧版本。人工检查是否继承正确、是否引入意外改动 |
| T5 mixed | G1 + G2 | 图文混合任务。独立核算数字，人工评价内容与图形是否符合目标 |

真实执行测试失败时优先查看测试进程的环境与工具版本。Windows 检查所选 CLI 的配套命令执行程序。Playwright 同时设置 FORCE_COLOR、NO_COLOR 会让 Node 向协议 stderr 输出警告，[隔离服务](../../tools/test-service.mjs)保留 NO_COLOR 并去掉冲突值，仍保留产品的错误检查。

## 3. 新增用例与防漏检查

- 服务端用例放在 `apps/server/test/*.test.mjs`，在分层表登记一次。新增未归类、缺失和重复的文件会使[路由自测](../../tools/test-levels.test.mjs)失败。
- 浏览器默认离线。真实场景放独立 spec，保持用例自身的资格判断，并在 liveCases 声明层级、文件、唯一标题及所需能力。不要把离线用例混入真实专用文件。用 `node --test tools/test-levels.test.mjs tools/test-routing.test.mjs` 验证，先确保 `npm run build` 成功。
- 模拟失败应覆盖一个成功对照和一个反例。SDK 更新后补充合成事件或脱敏回放，不能提交真实会话、凭证、用户目录和原始执行日志。

## 4. G1/G2 与测试层的关系

G1/G2 决定本机执行和交付能否开放，T0–T5 决定怎样验证一次改动。不能用离线通过、演示成功或手工编辑的清单代替本机资格。[现行资格判断](../../apps/server/src/execution-profile.ts)仍按实际代码、依赖、Node、CLI、Runner 与环境检查。

- [G1](../../tools/verify-g1.mjs) 含真实模型调用，18 项基础外另记 Local 和 Worktree 位置。运行前需明确授权。
- [G2](../../tools/verify-g2.mjs) 用[脚本替代 Agent 阶段](../../tools/verify-verification.mjs#L40)，其余 Git、产物验证、验收和恢复走真实流程。只有绑定有效 G1 才能产生可用于开通的记录。
- T4/T5 是已具备资格后的浏览器验收，不负责生成资格。普通 Web 工作台仍可选择演示，标注入口固定演示。

### G1 各检查项适合在哪层回归

下表的右列是建议的常规回归方式，保留当前资格生成器原有准入行为。这是为了让一次失败尽量只涉及一个变量。

| 现有 G1 标识 | 当前实现 | 建议的常规回归与真实抽查 |
| --- | --- | --- |
| normal | 真实模型写文件 | 真实冒烟保留，检查精确字节和工具执行，不靠回答判定 |
| nonzero | 用不存在的模型触发错误 | T3 发协议错误和非零退出即可；CLI 更新才复核真实错误映射 |
| cancel、timeout、exit-race | 真实工具子进程和模型时序 | T2 让程序明确发出“已启动”或“正在退出”后再触发停止；真实取消保留一条，真实超时按 Runner / SDK 风险抽测 |
| owner-crash、helper-crash、restart-lock | 真实轮次开始后终止所属进程并重开 | T2 用真的服务、进程、SQLite 和可控长任务，不需要模型生成命令 |
| source-drift、workspace-drift、receipt-integrity | 工作进行中改变源仓库、工作树或回执 | T2 在可控屏障处修改合成文件，核对拒绝或持锁，不依赖模型执行速度 |
| idempotency、request-protection、preparation-lock、post-run-git-failure | 已经由本地测试提供主要证据，另有 HTTP 真执行联调 | 将对应三个测试文件排到付费步骤前面。相同请求号、错误来源、Git 错误用本机真实状态验证 |
| verification-boundary、capture-consistency | 受控脚本替代 Agent | 保留现有 T2，两次采集、错误码、超时和资源事实都不能 mock |
| verification-pipeline | 真实 Agent 写文件再执行验证命令 | 每个驱动重大版本或发布候选保留一条，日常用固定产物回归 |
| workspace-local、workspace-worktree | 真实 Agent 在两种位置读取合成附件 | 两种执行位置首次开放或策略改变后各保留一条，日常用合成写入器验证落点与未提交内容 |

G2 在正常开发中保留全部 19 项真实程序检查，无需把 Agent 换回真实模型。最重要的边界是合成写入器只能决定写什么，文件清单、版本哈希、封包、重放、决定、下载和丢失判定全部由产品实现完成。可另以一条真实附件交付旅程确认 G1 到 G2 的连接。


## 5. 参考项目和待引入的机制

| 做法 | 源码证据 | AWOS 应用 |
| --- | --- | --- |
| T3 Code 把故事用例和协议回放分开 | [测试分工](https://github.com/pingdotgg/t3code/blob/25c43126bc68971b52486d70967f1054c79bfecb/docs/internals/15_testing.md#L21)、[Codex 回放](https://github.com/pingdotgg/t3code/blob/25c43126bc68971b52486d70967f1054c79bfecb/apps/server/replays/Codex.replay.test.ts#L41) | 给“中途更改要求、迟到回答、重复结束信号”各留一条精简合成事件序列。真实模型只负责发现新的事件形式 |
| Paseo 分开本地协议与真实供应商 | [本机模型 HTTP 替身](https://github.com/getpaseo/paseo/blob/254239c81e8b87e583997452e47a1aa55ae7fc7d/packages/server/src/server/agent/providers/codex-app-server-agent.local.e2e.test.ts#L194)、[真实调用前检查条件](https://github.com/getpaseo/paseo/blob/254239c81e8b87e583997452e47a1aa55ae7fc7d/packages/server/src/server/agent/providers/codex-app-server-agent.real.e2e.test.ts#L15) | 增加“真 CLI + 本机假 Responses 服务”协议合约测试，可检验真实二进制、沙箱工具和事件，不使用外部额度。只在隔离测试配置做，不改变正式 Provider 策略，不产出通过凭证 |
| Orca 用替身隔离桌面启动 | [模拟可执行 Agent 和重启](https://github.com/stablyai/orca/blob/355b5c06623da605939e1049fdb358f5ad7adbbd/tests/e2e/desktop/backend-mode/backend-mode-start.spec.ts#L15) | 用模拟子进程控制启动、退出、断流和重连。测试自己的生命周期，不依赖模型恰好等待几秒 |

# MVP 工作台体验设计

日期：2026-11-06。状态：D0 独立设计复评 10/10，18 项参考稿交互检查通过；不是产品验收或 Gate PASS。评分范围与修订依据见 [review.md](review.md)。

设计主责：单一设计 Agent。适用代码基线：`5296105`。功能分支：`feat/mvp-workbench-experience`；后续 PR 目标为 `mvp/founder-foundation`，当前 HEAD 已含该基线之后的实现，不能将整段历史当作本次新增。

## 1. 要完成的工作

让使用本地 Codex 的开发者，在一个项目工作台里提出任务、观察一次执行、理解变更与验证、作出人工决定，并在离开后回来时继续定位同一份结果。

这次将已有功能融合成完整体验，不重建 Agent Loop、调度器、进程框架或交付框架。Project 仍是仓库上下文；单用户、本地 Web、全局一个活动 Run、一个 Codex Adapter、固定 `prepare → agent → test → review → complete`。当前已记录六个 FMVP 切片完成，真实能力仍以当前机器的 G1/G2 匹配为准。

设计参考稿：[reference.html](reference.html)。它是完全本地的交互模拟，所有示例、状态切换、接受、取消及交付预览都不接触真实仓库，不能计入真实能力或 Gate 证据。原型编辑与新建数据仅在页面内存中；刷新会恢复固定 seed，seed Run 深链接可重开，新建示例的链接刷新后会诚实显示不存在。产品持久化与服务重开由现有 API/SQLite 和实施计划中的 E2E 验收，不能用原型替代。

## 2. 方案选择

| 方案 | 收益 | 代价 | 决定 |
|---|---|---|---|
| 现有应用上做统一工作台 | 复用全部合同和 API，最快改善真实使用 | 需要整理单文件 UI 和阅读顺序 | **采用** |
| 嵌入 Multica／Orca 完整控制台 | 可取得较多现成交互 | 双状态源、桌面/Daemon 部署、权限及许可证适配 | 不采用 |
| AutoGPT／Dagu 驱动流程，现有应用作入口 | 长期能表达通用流程 | 增加运行 ID、恢复、重试和取消协调 | 当前固定流程不需要，Deferred |

融合方式：Multica 的 Task→多次 Run 组织；Plane/Linear 的列表与详情联动；Orca 的仓库上下文、变更文件与 Diff 同屏；Dagu 的选定 Run 下查看阶段与输出；AutoGPT 的阶段输入/输出检查；AI SDK/Codex 的结构化执行事件。借鉴点和官方依据见 [sources.md](sources.md)。

## 3. 各控制层的职责与界面

| 控制层 | 用户问题 | 可见区域 | 数据负责人 | 本轮变化 |
|---|---|---|---|---|
| Project / Task | 为什么做、在哪个仓库做、完成标准是什么 | 左侧仓库筛选与任务列表；顶部任务目标和 DoD | 现有 Task/SQLite | 仓库仅按 `repository_path` 展示分组；不新建 Project API |
| Workflow | 到哪一步、为何停下、接下来做什么 | 固定五阶段条、选中阶段检查区、下一步提示 | 现有 `RealExecutor` 与 Store | 只读阶段视图；不允许拖拽、跳步或编辑流程 |
| Agent / Runtime | 谁在执行、权限与本机能力是什么 | Run 摘要、执行输出、环境详情 | Codex Adapter / profile | 单 Codex；不虚构暂停、接管、Resume、并发 |
| Resource / Recovery | 现在能否安全开始、取消是否确认 | 全局资源条、阻塞 Run 入口、读取状态 | Rust Runner / receipt / reconciliation | 当前资源与历史事实分区；未知持续持锁 |
| Evidence / Review | 改了什么、验证哪个版本、是否接受 | 结果区的变更、验证、交付审核 | sealed Package / ReviewContext | 从原始长页调整成有层次的审阅路径 |
| Delivery / History | 接受的东西能否取得、旧决定是什么 | 决定记录、当前完整性、检查并下载、尝试历史 | 既有 ReviewDecision / integrity | 历史接受与当下损坏同时可见；不自动 merge/push |

流程状态唯一归 Node 业务协调器，进程事实唯一归 Runner，UI 只投影已有数据。`turn/completed`、Provider.close、Agent 自述均不替代安全退出、验证或人工决定。

## 4. 信息架构与布局

### 4.1 工作台常驻结构

1. **顶部工具栏**：产品名、当前本地模式、连接/能力状态。保留 trusted-local；内部 Gate 细节在可展开的“本机能力”中，关闭原因不能隐藏。
2. **任务侧栏**：仓库筛选（从 Task 路径派生）、搜索目标、全部/待审核/需处理筛选、任务列表、新建任务。状态附文字，数量仅是筛选统计。不存在项目时提供创建第一张任务的入口。
3. **任务头部**：仓库名与完整路径入口、目标、Task 状态、编辑输入。目标与 DoD 置于第一阅读层。选历史 Run 时显示“本次冻结目标 vN”，当前 Task 修订只影响下一次尝试。
4. **Run 上下文条**：尝试选择、Run ID、模拟/真实、创建时间、当前阶段、下一步。选择历史后轮询不得跳到最新。
5. **阶段条与检查区**：准备/执行/验证/人工审核/交付。终点视觉名称为“交付”，协议仍为 `complete`；未接受不得显示任务已完成。点击只是查看，绝不触发执行。
6. **结果工作区**：概览、变更、验证、输出、交付。默认落点为 running→输出，waiting_review/completed→变更与审核摘要，failed→失败原因/相关验证，interrupted→资源说明；用户手动选择后轮询不夺取视图。
7. **辅助上下文**：尝试历史、冻结输入、执行环境、原始事实、封存身份，使用原生 details 按需展开。资源异常始终可见，不藏在折叠区。

生产版本可以先用语义 section + 锚点导航，不要求新增路由库或 Tabs 组件依赖。若使用 Tabs，必须完整实现键盘行为；不能只画一排按钮。

### 4.2 视觉规格

- 方向：安静、紧凑的工程工作台；深石墨侧栏 + 浅暖灰内容区 + 单一墨绿动作色。不用营销大标题、渐变背景或装饰性指标卡。
- 主色 `#185c4a`，正文 `#202b29`，次文字 `#596762`，页面 `#f5f6f3`，面板 `#ffffff`，分隔 `#dce2dd`。警告 `#805c16`、错误 `#a53235` 配浅背景及文字说明。
- 字体：本机中文使用 `"Microsoft YaHei UI", "PingFang SC", sans-serif`；代码用 Consolas/等宽字体。无需下载字体，保持离线可用。
- 4/8 px 间距体系；正文 14px，辅助 12px，标题 22px；常用按钮高至少 36px，移动触控至少 44px；圆角 6–10px。
- 桌面 1280px 以上：244px 侧栏 + 自适应主区；结果内文件列表约 210px + Diff。1024px 以下将资源详情与元信息换行；768px 以下侧栏变可展开任务区，结果纵向堆叠，审核动作不覆盖正文。
- 375px 宽仍能读取完整状态和操作。页面不横向溢出；只有 Diff/代码容器允许局部横向滚动。长路径/ID 换行或完整 title，不用省略号隐藏唯一阻塞原因。

### 4.3 状态与反馈

载入时显示具体对象“正在读取运行记录”，不用假数据填空。读失败保留内容但标记“上次读取，当前未确认”。全局服务/资源读取可用性独立于当前 Task/Run 选择；切换任务、历史或筛选不能把失读重置成健康，只能由新的成功读取恢复。每个 Run 的证据错误另按该 Run 管理。写操作独立 pending，保留幂等键；超时不自动重复写。Toast 只作辅助，持久错误与阻塞原因留在相关区域。

## 5. 核心旅程

### A. 创建任务并明确本次执行

新建→填写目标/DoD/绝对路径/验证草稿及超时→保存→显式选择模拟或当前可用真实 profile→真实执行逐次勾选验证→展示已保存任务版本与将执行命令→启动一次 Run。

未保存编辑不会偷偷进入 Run；取消编辑不写 API。验证选择在 Task 修订改变后失效，要求再次确认现有版本。仓库输入错误留在字段旁；真实 preflight 失败保留 Task，显示原因，不伪造运行成功。

### B. 观察与取消

Run 创建后定位新 Run。运行阶段、输出、已取得事实可见。请求取消后按钮显示 HTTP 请求中；`POST /cancel` 同步返回的 Run 可能仍为 running，200 只证明本页请求收到响应，不能显示“已取消/已释放”。随后用 Run/facts 观察 confirmed cancelled 或 interrupted。取消不自动触发 test/review，不提供“一键解锁”。即使当前读取异常，用户仍能对已选正在运行的 Run 显式请求取消，沿用现有服务端保护；UI 不能用 Start 的禁用条件误伤 Cancel。

取消请求反馈是页面局部状态，当前 Run 合同没有持久化 `cancel_requested` 字段：HTTP pending → 本页请求已响应/停止未确认 → 后续服务端终态；请求失败显示错误和“尚未确认收到请求”，允许用户显式再次操作，不自动重放。切 Run 或重开页面后按公开 Run/facts 重建当前事实，不从 hash/日志推测“已请求”历史。若取消与自然结束竞态，呈现服务端最终结果及其原因，不能强行显示 cancelled。参考稿的“推进模拟一步”仅由审阅者显式注入停止确认，不代表请求本身完成取消。

### C. 审阅并取得结果

等待审核→看冻结目标→按文件浏览封存 Diff→查看验证 outcome、exit code、version match→检查封包/资源阻塞→接受或拒绝。

接受与下载在服务端执行当前 drift/replay 检查；普通页面刷新不宣称完成最新重放。接受绑定 package ID/hash，一次 Run 最多一个决定。Verification failed 但同包证据可读时，按现有合同允许人判断；界面保留失败，不能将它改写成通过。拒绝保留当时决定、系统原因与历史，下一次尝试由用户显式发起；本轮不新增用户审阅备注编辑器，沿用现有可选 `note` 合同。

### D. 离开后返回

同一个深链接重新打开，恢复 Task 与 Run 选择，展示该次冻结目标、结果、人工决定和当下资源/完整性。若历史已接受而对象损坏，同时显示“当时已接受”和“当前损坏，不能下载”。如果旧 profile 候选只能只读，解释当前身份不匹配，不重绑身份或自动再跑。

## 6. 状态、动作与异常矩阵

以下是显示规则，不新增数据库终态。字段组合优先于单一颜色或单一 `state`。

| 场景 | 首要提示/默认内容 | 可执行动作 | 禁止/保持 |
|---|---|---|---|
| 无 Task | 创建第一张任务，说明保存不执行 | 新建/保存 | 不显示虚假运行、验证或交付 |
| Task ready，无 Run | 目标/DoD、启动配置 | 编辑、明确启动 | 真实未开放时按钮禁用且给原因 |
| mock running/terminal | 始终标“模拟”，显示模拟日志 | 取消模拟/新尝试 | 不呈现真实 Package 或 Task done |
| real running | 阶段、输出、冻结输入 | 请求取消、查看历史 | 禁止第二 Run；未到达阶段不显示完成 |
| cancel 请求中 | 已提交请求，等待停止事实 | 继续观察 | 不提前解锁、不自动重试 |
| cancelled | 已确认取消、保存的部分证据 | 查看/编辑后显式新尝试（资源安全时） | 不越级进入审核 |
| failed agent/capture | 具体退出/捕获失败及发生阶段 | 查看 stdout/stderr、编辑新尝试 | 不声称测试已跑或产物齐全 |
| verification failed/error/timeout | 命令结果与版本关系分别呈现 | 查看证据；如已进入 waiting_review 按同包合同审核 | 失败不能显示通过；timeout 必须有确认事实 |
| succeeded，未验证 | Agent 已退出，未验证且无交付 | 查看变化证据/新尝试 | 不显示完成 DoD 或 Accept |
| waiting_review，健康 | 冻结目标、Diff、验证、封包 | 接受/拒绝 | Accept 仍由服务端检查当前条件 |
| waiting_review，drift/unknown | 当前阻塞原因，保存可读证据 | 查看；符合现有服务端条件时可拒绝 | 禁止接受、交付、新执行（资源未知时） |
| Package missing/corrupt | 封存对象异常、具体对象 | 查看仍可读的历史与异常 | 缺失/损坏包不能伪造审核决定 |
| completed + reject | 已拒绝，无已接受交付物 | 修改任务后显式新尝试 | 不覆盖旧 Run，不自动重试 |
| completed + accept + healthy | 已接受，可检查并下载 | 下载、查看历史 | 不显示已合并/发布 |
| accepted + later damaged | 历史接受 + 当前缺失/损坏 | 查看决定与原因 | 禁止下载；不改历史决定 |
| interrupted/owner-loss | 停止事实未知，全局持锁 | 看阻塞 Run、历史事实 | 不自动恢复运行/释放锁/重试 |
| 任意 GET stale/error | 上次读取不代表当前状态 | 继续读取；显式 Cancel 保持可用 | Start/Accept/Reject/Download 按各自既有最新读取保护关闭 |
| session 失效 | 写入失败，需要显式重试 | 下一次明确操作取得新 token | 不自动重放未知写结果 |
| G1/G2 失配 | 当前能力不可用及原因 | mock、历史只读 | 不用历史 PASS 激活新 profile |

显示优先级：读取不确定/全局资源风险 → 当前 Run 阻塞 → 人工待办 → 结果摘要 → 普通日志。历史状态与当前事实分开，不以全局资源锁改写历史 Run 结果。

全局单运行包括 `running` **和 `waiting_review`**（`Store.activeRun`）。即使进程资源 safe/null，仍有待审核 Run 时也不能启动第二次；顶部明确区分“当前进程资源空闲”与“一个 Run 待审核”，提供定位待办入口。Start 必须同时满足没有活动 Run、当前资源已读取且无锁、能力可用；Accept/Reject 的条件各自沿用审核合同，不将等待审核本身当作资源未知。

## 7. 具体字段与 API 映射

| 区域/行为 | 现有数据或 API | 约束 |
|---|---|---|
| 初始能力与本地 token | `GET /api/session` | 复用单请求初始化；token 不显示、不落盘 |
| 能力刷新 | `GET /api/capabilities` | 沿用现有慢刷新，失败关闭可执行能力 |
| 当前资源条 | `GET /api/resource-lock` | `run_id/task_id` 用于跳到阻塞对象；读取失败不当作 null |
| 任务列表/仓库筛选 | `GET /api/tasks`，`Task.repository_path/goal/state` | 仅客户端投影，不新增 Project schema |
| 新建/编辑 | `POST /api/tasks`，`PATCH /api/tasks/:id` | 沿用 `parseTaskInput`；修改不变更 Run 快照 |
| 尝试列表/历史选择 | `GET /api/runs?task_id=...` / 已有全局列表 | 每次 Run 独立；hash 保存 task/run |
| 启动 | `POST /api/tasks/:id/runs` | 复用 request_id、模式与 `verify/expected_task_revision` |
| 阶段/冻结目标 | `Run.phase/input_snapshot.task` | 不从日志字符串猜业务阶段 |
| 执行输出 | `GET /api/runs/:id/logs` | 按 sequence 展示、React 文本渲染，绝不 innerHTML |
| 阶段输入/输出检查 | `Run.input_snapshot` + `GET .../evidence` 的 stages/captures/output | 本次 Run 的数据；原始不确定 facts 不自行补全 |
| 变更文件列表 | `captures[].version.entries` | 取选中 before/after；封存最终 Diff 以 ReviewContext 为准 |
| 最终 Diff | `GET .../review` 的 `diff` | 可先以原始完整 Diff 为基线；文件选择不能静默丢失特殊路径/二进制提示 |
| 验证卡 | `RunEvidence.verification`，frozen command，output | outcome、exit_code、version_match 分开；无结果为未知；`phase=test` 仅说明已到验证阶段，不证明 exit 0 或版本匹配 |
| 历史资源事实 | `GET /api/runs/:id/facts` | 标记“当时”，不能代替当前 `/resource-lock` |
| 人工决定 | `POST /api/runs/:id/review` | `request_id/decision/package_id/package_sha256/note` 原样合同 |
| 下载 | `POST /api/runs/:id/delivery` | 检查后返回 blob；不能从 UI 自行拼包 |
| 取消 | `POST /api/runs/:id/cancel` | 用户显式；收到响应不等于全树终止 |

UI 选择可以扩展 hash 的 `view`/`phase`，但 task/run 是事实身份。非法 view 回退默认，非法 Run 明示不存在，不悄悄换到另一个结果。必须验证 `run.task_id === selectedTask.id`；手改 URL 形成跨 Task/Run 组合时显示“运行不属于当前任务”，不拼接两者内容、不开放写操作，提供明确返回该 Run 所属任务的入口。切换时清空上一 Run 的异步内容；迟到响应不可覆盖新选择。仓库/任务筛选只影响列表，全局锁仍在常驻区域，并可跳到筛选外的阻塞对象。

## 8. 可访问性与交互细节

- 页面 `lang=zh-CN`；主导航、任务列表、运行结果有命名 landmark；提供“跳到运行结果”。标题层级顺序清楚。
- 使用 button、select、input、details；全部操作可 Tab 到达；当前 Task/Run 使用 `aria-current`，状态不得只靠颜色；焦点边框可见。
- 执行输出不抢焦点，状态变化使用小范围 `aria-live=polite`。长日志不是整页重复朗读。
- 新建/编辑使用现有表单或原生 dialog；打开焦点在首字段，关闭回触发按钮。保存引起 DOM 重建后按稳定按钮身份定位新节点，不能把焦点还给已移除的元素；新建后回新任务编辑入口。放弃修改与交付预览关闭同样恢复焦点。表单错误关联字段；保存中不吞失错误。
- 未保存输入的离开动作（切任务、新建、关闭编辑、浏览器前进/后退改变任务）提供“保存并继续 / 放弃修改 / 留在当前任务”；保存失败保留输入并停留，保存成功后才能继续目标导航。定时刷新不能覆盖正在编辑的草稿。刷新/关闭页面使用浏览器原生未保存提示，不承诺浏览器强制退出后恢复；MVP 不新增跨浏览器持久草稿。
- 结果视图采用导航按钮时声明当前视图；若使用 ARIA tab，必须方向键/Home/End 与 roving tabindex 全部落地。
- 支持 `prefers-reduced-motion`；只用轻微状态过渡，不以动画表示唯一进度。
- 验收桌面 1440×1000、笔记本 1024×768、窄屏 375×812；对长目标、20 条 DoD、长路径、长错误、空 Diff 进行边界检查。

## 9. 实现影响面与验证

主要触及 `apps/web/src/main.tsx`、`style.css` 和 `tests/e2e/`。可因复用提取少量展示组件或纯显示函数，但不预建通用设计系统。服务端/Schema 不作为此次 UI 重组的必要改动；若证据暴露真实缺口，单列任务和测试，不能靠 UI 编造字段。

回归重点：Task 编辑与冻结快照、唯一活动 Run、GET 迟到/过期、显式 Cancel、G1/G2 关闭、同包 Review、重复写、历史接受与损坏、hash 重开、键盘与窄屏。既有 `fmvp-01/05/session-readiness` 用例必须继续验证用户行为；新增 `workbench.spec.mjs` 只覆盖新交互，不为改名批量削弱断言。

设计参考稿的可交互检查与产品 E2E 分开记录。产品真实 G1/G2 用例依赖匹配本机证据，未执行就写未执行；本次设计满分也不能替代原 Gate。

## 10. 独立设计评审量表

每项 0/0.5/1 分，总分 10；正式评分以父 Agent 建立的 [review-rubric.md](review-rubric.md) 为准，以下是设计自查对应项。每项必须给证据路径/场景。独立审核者填写 `review.md`，设计主责按缺陷修订后复审；保留历轮分数与意见，不能删掉未解决问题换取满分。

| 分项 | 得 1 分所需证据 |
|---|---|
| 目标与范围 | 六个控制层、MVP/Deferred 清楚，无被偷偷省略的核心旅程 |
| 参考融合 | Multica、Plane/Linear、Dagu、Orca、AutoGPT、AI SDK/Codex 各有官方来源与具体落点 |
| 信息架构 | Task→Run→证据→决定能连续追踪，历史选择稳定 |
| 主路径 | 新建/启动/观察/验证/审核/交付/返回均可演示 |
| 异常与恢复 | failed/cancel/unknown/stale/drift/missing/corrupt 全有解释与动作边界 |
| 证据与安全 | 不伪造状态；保留同包、锁、权限、来源与 Gate 合同 |
| 视觉与响应式 | 主次层级清楚，三个目标宽度无页面溢出，关键操作可见 |
| 可访问性 | 键盘、焦点、标签、状态文字、长内容可用 |
| 可实施性 | 所有数据有真实字段/API来源，任务有文件与可执行检查 |
| 验收与诚实度 | 区分设计模拟/产品测试/真实 Gate，风险与未验证项明确 |

“10/10”仅表示上述限定设计量表全部有证据，不代表真实用户满意度、生产可靠性或主观审美绝对完美。独立审核未确认前不写已达满分。

## 11. 风险与非目标

- 原 UI 部分安全判断使用 blocker 文案；本次先保留既有含义，不能因重构“简化”掉禁用条件。结构化 blocker 改造若需要，应另切片。
- 依赖指纹检查存在可见延迟。UI 展示“检查中”并避免重复点击；不以删检查或改 Gate 来掩盖延迟。
- Diff 文件导航若没有可靠解析边界，先使用 captures entries + 完整 raw diff，不能为了视觉把不识别的文件丢掉。
- 参考许可证不同，本设计不复制第三方代码和素材；生产接入前针对具体组件核对许可。
- 暂不实现并发 Agent、工作流编辑、自动重试、会话续接、内嵌 Terminal、SSH、自动反馈给 Agent、自动 merge/push、多人、Memory 或外部系统同步。

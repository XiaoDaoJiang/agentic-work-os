# Agentic Work OS — Founder MVP 工作约定

## 当前入口

本分支进入 Founder MVP 有限开发；不是宣布原 Product Validation Gate 或 Technical Gate PASS。

开始工作依次读取：
1. `docs/mvp/README.md`。
2. `docs/mvp/00-founder-mvp-scope.md`：当前开工与能力开放规则。
3. `docs/pm/70-mvp-wwa-backlog.md` 记录六个原始切片。当前普通工作以[核心词表](GLOSSARY.md)和[行为规格](docs/mvp/work-spec.md)为准。
4. 需要历史依据时读取 `docs/research/2026-09-07-pre-mvp-handoff.md`；不要每轮重复研究全部历史材料。

进行产品取舍、界面设计、工程抽象或参考项目借鉴时，读取[项目旗帜与产品工程审美](docs/project-principles.md)。这是共同取舍依据；当前开发范围与能力开放仍以 MVP 范围修订为准。

## 规则优先级

`docs/mvp/00-founder-mvp-scope.md` 是本次用户授权的范围修订。它仅在 Founder MVP 的开工时点、局部 Schema/UI 实现许可及验证任务排序上，覆盖 `docs/pm/01`、`20`、`30`、`40`、`50` 和转段前 `60` 中冲突的全面开工禁令。

未冲突的安全、不可变证据、Cancel、Review、交付、跨平台接口与 Deferred 边界继续有效。旧协议样本数、实验次数、历史 FAIL/PASS 和最终 Gate 记录不得改写。分支内授权不表示 main 已更新或任何 PR 已合并。

## 开发方式

### AI 开发与质量检查

- 改普通工作规则时先找到 W1～W8 对应行为，先写可复现的测试。状态、成果是否可读、接续来源和操作规则集中在 `work-domain.ts`。用 `npm run spec` 核对与服务的接线，完整检查仍按变更范围执行。
- 开始前说明用户能观察到的变化，找出负责这条规则的模块。修复先复现，重构先用现有行为做对照。只改相关路径。
- 普通工作保存目标和每次要求。仓库、命令、进程和 Codex 协议留在执行层。页面使用共享契约和服务端可用操作，禁止从提示文案推断权限。
- 一个状态只保留一个写入方。先删重复判断和无效读取，再决定是否需要新接口。改公开字段时同步修改调用方和测试。涉及旧数据时先核对实际使用方与历史记录。
- 改交互时从普通工作和代码工作台分别判断影响。涉及表单、验收或导航，要检查窄屏、键盘、失败重试和历史版本。使用独立临时目录与合成数据。
- 日常运行 `npm run check:changed`。提交后与指定基线比较时加 `-- --base <ref>`。跨模块变更使用 `npm run check`。这些命令不调用真实 Codex，不能替代执行与交付验收。
- 只在对应规则确有反例时修改 lint，补上应通过和应失败的样例。不得为通过检查而屏蔽目录、跳过失败用例或绕开真实能力条件。详见 [AI 开发与质量标准](docs/development-quality.md)。

### MVP 范围

- 允许现在实现最小应用、可迁移本地 Schema、WWA 和本切片实施计划，不再等待完整外部人数或全部平台矩阵才写 UI。
- 首版单用户、本地应用、一个 Codex Adapter、全局一个活动 Run；资源状态未知时禁止启动新 Run。
- 首页默认演示，不得后台调用真实 CLI。模拟记录不能计入真实任务、产品复用或技术 Gate 证据。
- 一次只推进一个可验收切片；先写能观察结果的测试，再实现，再报告真实执行结果。不要新开全面 PRD/Red Team/框架选型。
- 优先复用 `experiments/milestone-0/` 中已有合同与候选；继承实验代码不等于允许直接启用。生产接线必须有相关测试，禁止无必要地另写一套进程所有权、取消或 Artifact 框架。
- 产品代码放在 `apps/web` 和 `apps/server`。需要跨项目使用后再考虑独立包。不要改写历史证据去适配新实现。
- UI 风格和实现库属于局部可逆选择，不得制造新审批关卡。新依赖按实际环境验证并提交 lockfile；不要照抄历史文档中不存在的 npm scripts。

## 不可绕过的能力边界

- 真实运行默认关闭，只有当前 platform/profile/adapter 的执行验收完成才能对用户开放；一次性 fixture 中的诊断验证仍允许。
- 未确认受控进程停止与输出 drain，不得宣称安全取消；进程事实未知则 interrupted、持锁、禁止自动重试。
- Review 必须绑定同一 Run 的 sealed Change Package；缺失、损坏、hash 不符或 unresolved drift 时不得 Accept/Delivery。
- `done` 仅表示已有被接受的可重放交付物，不表示 merge/push/release；历史决定不因后续损坏被改写。
- Workspace 不是 Sandbox；保持 trusted-local 提示，保留 Agent 原生权限限制，不启用危险的默认全权限绕过。
- 本地服务仅监听 loopback；执行型入口必须校验本地访问/请求来源，不能因为 localhost 就省略请求保护。
- 不提交密钥、登录态、真实环境变量值、个人数据或未去敏日志。

## Git 与报告

不直接写 main，不自动 merge，不删除或重置研究/实验分支。不要把 PR #49 的红色增量直接并入本分支。后续实现从当前 MVP 基线分支切小功能分支，PR 明确目标为 `mvp/founder-foundation`；合并到该分支不代表交付到 main。

报告必须区分：已写文件、已运行测试、未运行测试、已开放能力、仍关闭能力。应用功能或原 Gate 没有证据就不得标为完成。

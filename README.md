# Agentic Work OS

写下想做的事，看看进展，收到回答或文件。可以在同一项工作里继续改，满意后验收、归档。

## 在 Windows 上开始

双击 [打开工作台.cmd](打开工作台.cmd)。使用时保留打开的窗口。如果浏览器没有自动打开，请访问[工作首页](http://127.0.0.1:4317/)。

- **先试一下**　选「写一封傍晚换书会邀请」，点「开始演示」。收到邀请稿后选「继续修改」，输入「精简一点」。比较两版文字，点「确认演示」，再点「归档」。
- **做自己的工作**　选择「本机 Codex」，输入「把会议记录整理成三条决定和下周的待办」，点「添加材料」或拖入文件，核对后点「开始工作」。普通工作无需填写仓库或命令。
- **带走成果**　查看本次结果，决定「继续修改」「退回成果」或「验收成果」。验收后可以复制正文、保存单个文件或下载完整结果。归档后仍能查看各次版本，也可以移出归档。
- **修改已有代码**　从侧栏进入[代码工作台](http://127.0.0.1:4317/?view=code)，选择本机 Git 仓库并指定检查方式。接受改动不会自动合并、推送或发布。

演示使用内置样例和模板，不调用模型。可以在示例末尾加「精简一点」「提炼要点」或「改成表格」，海报还支持「改成暖色」「改成冷色」。其他改写会得到一张待填写的行动卡。真实工作使用这台电脑已登录的 Codex 服务，可能消耗账户额度。请只提交可信、允许交给该服务处理的内容。

## 找回、修改和比较

- **找回工作**　按 Ctrl+K，输入「换书会 已归档」。上下键选择，回车打开，Esc 退出。除了标题、状态和执行方式，也可以搜原始要求中没有显示在标题里的文字。
- **继续填写**　在同一浏览器标签页刷新后，可以继续编辑首稿。再点「继续修改」可找回这次尚未提交的修改意见。试用示例时点「恢复原文」可取回先前输入。浏览器禁止标签页存储时仍可输入，但刷新可能丢失草稿。
- **处理断网**　先核对未确认提交的要求和执行方式。只重试你选择的那一份。已经生效的提交会找回原来的工作或版本。忽略提示不会取消工作，刷新不会自行重发。
- **补充要求**　工作进行时可以先记下补充要求。这份草稿不会改变正在做的事。等工作结束或确认停止后，点「继续修改」，核对后再发送。
- **保留旧稿再试**　继续修改会保留原稿。只有明确退回才记录退回。展开「起稿版本与沿用要求」，可以用第一版重做第三版，同时沿用第二版的预算限制。补充要求默认延续，可替换或清空。只针对当前修改的意见可选「这条修改只用于本次」。
- **指定修改位置**　选中文字后点「引用选段」，草稿会标出版本和显示文字的位置。也可以打开文件后点「引用文件」。选「引用到新工作」可以把允许下载的正文或文件带入另一份草稿。两种引用都不会自动提交。
- **比较和验收**　查看任一版时，展开成果对照可选择更早的版本。回到最新版，在「对照要求」中核对目标、补充要求和文件。勾选仅供自己核对，决定仍需单独提交。

## 本机使用范围

- Windows 启动器需要 Node.js 24。第一次使用会在缺少依赖目录时运行 `npm ci`。双击启动默认使用 `.workos/home/`，保留以前的 `.workos/` 数据。请沿用同一种启动方式找回历史。
- 新安装可以直接使用演示。本机 Codex 选项需要 Git、可用的 Codex、Windows 执行助手及与当前构建匹配的执行和交付验收记录。如果选项不可用，仍可查看历史或使用演示。[本机验证说明](docs/plans/2026-12-26-local-work-design.md)
- 每次要求和沿用要求分别最多 4,000 个字符。超出时保留全文并暂停提交，长材料可以另存成文件添加。本次最多添加 8 份文档、表格或图片，合计 8 MiB。提交前刷新需重新选文件，重试未确认的提交要选回原来的文件。上传的原件会随请求保存在本机。后续尝试沿用所选成果，如需原材料请再次添加。
- 普通工作每次最多运行 60 分钟。结果可以只有文字，交付文件合计上限为 8 MiB。系统核对文件和版本，内容质量由你判断。研究和旅行示例使用虚构资料，不查询实时信息或代办预订。
- 同一数据目录一次处理一项工作。真实工作等你验收时，请先处理该结果再开始另一项。关闭网页不会停止执行。使用「停止工作」可请求停止，等待确认后再开始。
- 「归档」只整理工作列表。「清理本地副本」会移走已验收的临时目录，保留恢复副本和交付记录。**请勿手动删除数据目录**。工作输入、输出和历史保存在本机。

## 开发者从这里开始

[核心词表](GLOSSARY.md)定义工作、尝试、成果、决定及容易混淆的动作。[行为规格](docs/mvp/work-spec.md)用一封邀请的两个版本说明输入、修订、验收、归档和恢复，附 W1～W8 的可执行检查。

- 只看内核规则，直接运行 `node --test apps/server/test/work-domain.test.mjs`。无需网页、数据库和本机 Codex。
- 安装依赖后运行 `npm run spec`，把同一组规则与工作服务、临时数据库、本地请求串起来。

## 开发和启动

在项目根目录使用 Node.js 24。

```powershell
npm ci
npm run build
node tools/start-work.mjs
```

上述命令与双击入口使用同一个数据目录。打开[工作首页](http://127.0.0.1:4317/)。可使用 `WORKOS_PORT` 和 `WORKOS_DATA_DIR` 指定端口与目录。同一目录只允许一个服务持有。

`npm run dev` 构建并在原有 `.workos/` 目录启动，`npm start` 直接启动现有构建。两者默认仅演示，需要显式设置 `WORKOS_G1_EVIDENCE` 和 `WORKOS_G2_EVIDENCE` 才会启用与本机记录匹配的真实能力。旧记录不自动升级。代码工作台沿用[既有代码交付规则](docs/mvp/04-fmvp-04-implementation.md)。

## 开发检查

从项目根目录运行。项目约定、检查范围与失败处理见 [AI 开发与质量标准](docs/development-quality.md)。设计与验证记录见[内核与 PC 工作流程结对复审](docs/plans/2026-12-26-paired-mvp/README.md)。

| 命令 | 用途 |
| --- | --- |
| `npm run lint` | 检查应用、测试和工具的正确性与依赖边界 |
| `npm run fmt:check` | 检查普通工作模块和质量工具的排版 |
| `npm run test:quality` | 用正确和违规样例验证规则，也检查变更如何选中测试 |
| `npm run check:changed` | 检查当前已暂存、未暂存和新增文件，按改动选测试 |
| `npm run check:changed -- --base <ref>` | 将已提交的分支改动纳入比较 |
| `npm run check` | 执行完整离线检查，包含两个界面的浏览器测试 |

## 验证

```powershell
npm test
npm run typecheck
npm run build
npx playwright install chromium
npm run test:e2e
```

Windows 已安装标准路径的 Chrome 时，可以跳过安装 Chromium。使用其他安装位置时可手动指定浏览器路径。

```powershell
$env:PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
npm run test:e2e
```

测试使用临时数据目录。未提供匹配记录时会跳过真实执行。以下命令会调用本机 Codex，只在已完成本机构建和执行验收后串行运行。

```powershell
$g2 = (Resolve-Path verification-output/current/g2.json).Path
$env:WORKOS_G1_EVIDENCE = (Get-Content -Raw $g2 | ConvertFrom-Json).g1_evidence_path
Remove-Item Env:WORKOS_G2_EVIDENCE -ErrorAction SilentlyContinue
node tools/test-e2e.mjs tests/e2e/fmvp-02.spec.mjs tests/e2e/fmvp-03.spec.mjs
$env:WORKOS_G2_EVIDENCE = $g2
node tools/test-e2e.mjs tests/e2e/fmvp-04.spec.mjs
$env:WORKOS_TEST_LOCAL_CODEX = '1'
node tools/test-e2e.mjs tests/e2e/studio-codex.spec.mjs
```

在本项目使用 Node.js 24 和 Playwright 1.52 时，直接加载测试曾出现卡住的情况。请使用上面的测试入口，它只为纯 `.mjs` 用例关闭加载器的转换功能，应用的 TypeScript 构建不受影响。早期代码交付验证见 [FMVP-04](docs/mvp/04-fmvp-04-implementation.md)。

## 清理临时工作副本

普通工作验收后点「清理本地副本」。代码工作台接受改动后点「清理工作副本」。服务会核对本次成果能否还原，移走临时副本后再次检查。复查通过后，文件保存在同目录的 `workspace.recovery`，可以手动恢复。验收决定、交付记录和源仓保留。若复查发现新改动，服务会尽可能恢复原路径。若原路径已被占用，文件会保留在 `workspace.cleanup`。

清理需要本机环境与验收时匹配。若上一次执行尚未确认停止，请先保留副本，等待状态明确后再操作。

## 历史自用记录

[FMVP-06](docs/mvp/06-fmvp-06-implementation.md)记录发起者选择、助理通过真实界面执行的Power Tool安装包URL后缀修复。最终4项冻结验证通过，同版本封包、重放及页面重开均已核对；当前waiting_review，尚无人工接受或原仓回写。前三次超时和相应产品修正保留，不计为独立复用。

当时的独立实例数据在 `.workos/founder-20261019-power-tool-budget`，未自动迁入其他目录。历史执行身份不匹配时只读。后续使用记录见 [Windows 人工验收](docs/plans/2026-11-06-mvp-workbench/2026-12-23-manual-acceptance.md)和[工作台自用记录](docs/plans/2026-11-06-mvp-workbench/2026-12-24-windows-self-use.md)。

本次兼容输入在Temp目录，须连同本地数据保留到审核交付结束。原仓含不支持的gitlink，输入保留全部普通文件并单独记录指针；业务候选不含该来源适配。没有第二项独立任务、外部用户或满意度证据。后续由人工审核和下一项真实工作决定，不扩展通用Workflow或多Runtime。

| 入口 | 内容 |
|---|---|
| [项目旗帜与产品工程审美](docs/project-principles.md) | 长期目标、产品与工程取舍、参考项目借鉴方向，以及与当前 MVP 的区别 |
| [MVP 开工入口](docs/mvp/README.md) | 当前顺序、第一切片计划和可直接交给 Codex 的提示 |
| [Founder MVP 范围与能力开放规则](docs/mvp/00-founder-mvp-scope.md) | 什么现在可以开发，真实执行和 Accept 何时才可开放 |
| [六个 WWA 开发切片](docs/pm/70-mvp-wwa-backlog.md) | Why / What / Acceptance、依赖与当前状态 |
| [Research 阶段交接快照](docs/research/2026-09-07-pre-mvp-handoff.md) | 决策、状态、进展、固定提交和原始来源 |
| [历史研究文档导航](docs/pm/README.md) | 原 PRD、实验协议与独立决策 |
| [Agent 工作约定](AGENTS.md) | 上下文优先级、执行安全、测试与 Git 规则 |

研究快照分支：`research/pre-mvp-handoff`。MVP 继承技术汇总 `d543dfa...` 的实验代码，保留在 `experiments/`，不自动升级为已验证生产能力；产品证据仍在原验证分支，以交接文件中的固定链接引用。

本机验收不外推其他平台，不表示主线已合并、外部发布、原Product/Technical Gate通过或本次任务已被人类接受。

# AI 开发与质量标准

开发者和 AI 使用相同的本地命令。先做一条能看到结果的改动，再让工具检查依赖方向、类型和用户行为。新功能的设计范围和真实能力边界仍以 [AGENTS.md](../AGENTS.md) 为准。

## 改动前先确定责任

| 要改的行为 | 首先检查 | 保持的约定 |
| --- | --- | --- |
| 状态、成果、修改和决定 | [行为规格](mvp/work-spec.md)、[纯内核](../apps/server/src/work-domain.ts) | 规则只用输入事实做判断，保留旧决定。不读数据库，不调用 Agent，不推测按钮文案 |
| 普通工作请求与接续 | [工作契约](../apps/server/src/work-contract.ts)、[工作服务](../apps/server/src/work-service.ts) | 传入当时的要求和执行条件。查询与提交使用相同的规则。重试同一次提交不能重复开工 |
| 查询和写入 | [工作存储](../apps/server/src/work-store.ts)、[通用存储](../apps/server/src/store.ts) | 复用事务和行解码。读取列表不要再逐行查询详情。跨重启的事实需有持久化依据 |
| 文件、执行或验收 | [普通执行边界](../apps/server/src/work-execution.ts)、[本地执行器](../apps/server/src/real-executor.ts)、[Codex 驱动](../apps/server/src/codex-app-server-driver.ts) | 演示与本机执行的不同做法放在执行边界。材料按提交编号单独读取，不能进入输出目录。验收或下载前重新核对版本和授权 |
| 页面和交互 | [统一工作台](../apps/web/src/studio.tsx)、[项目修改与验收](../apps/web/src/main.tsx)、[公共主题](../apps/web/src/theme.css) | 页面消费服务端允许的操作，处理本页读写状态。关键动作和错误在当前视口可见，失败不丢草稿 |

一个具体例子是修改「暂时不能验收」的文案。先证明换句话不会改变按钮状态。若需要改变谁能验收，改服务端判断和对应测试。不要让前端识别某个句子，也不要另存一份可验收标记。

## 在项目根目录验证

使用 Node.js 24 和锁定的 npm 依赖。新环境运行 `npm ci`。浏览器测试优先使用指定的浏览器路径，其次使用 Playwright 的 Chromium。Windows 缺少 Chromium 时会尝试标准安装路径的 Chrome，使用隔离的测试会话。其他环境先安装 Chromium，见[使用说明](../README.md#验证)。

| 场景 | 命令与范围 |
| --- | --- |
| 验证核心规则 | `node --test apps/server/test/work-domain.test.mjs` 直接用纯数据核对领域判断。`npm run spec` 编译服务并执行 `apps/server/test/work-*.test.mjs`，包含服务、本机请求、交接、工作组织、提问、验收与做法评估，不启动真实 Codex |
| 快速定位问题 | `npm run lint` 扫描应用源码、服务端测试、浏览器用例、开发工具和 Playwright 配置。警告也会使检查失败 |
| 整理格式 | `npm run fmt:check` 检查普通工作、公共主题与质量工具的固定范围。`npm run fmt` 会写回这些文件。单独整理其他文件用 `npx oxfmt --write <文件>`，检查差异后再提交 |
| 当前工作区 | `npm run check:changed` 比较 HEAD 和工作区，包含暂存、未暂存、新增和删除。已提交的分支用 `npm run check:changed -- --base <基线提交或分支>` |
| 提交前或跨模块改动 | `npm run check` 跑完整离线检查。[Windows CI](../.github/workflows/quality.yml) 在推送和拉取请求时运行同一条命令 |
| 修改 lint 或测试选择 | `npm run test:quality` 在临时目录中同时验证正确和违规代码。修改规则时同时更新[样例](../tools/test-quality.mjs) |

两条 `check` 命令始终运行 lint、固定范围的格式检查、规则自测和 TypeScript。增量命令还会对新加入应用、工具和测试的 JS、TS、JSX、TSX、CSS 文件检查格式。已有历史文件按改动逐步整理。不会批量格式化归档实验、验收记录或生成物。

[增量选择](../tools/check.mjs)只减少构建和行为测试范围。普通工作和项目修改共用入口、目录、查找和导航。修改这些模块时，同时运行两组浏览器用例。单独调整执行证据面板只跑工程测试，单独修改服务端测试只跑服务端测试。共享契约、服务端实现、公共样式、依赖、构建或无法归类的产品文件跑全部测试。没有相关改动时只做静态检查和规则自测。

## 规则和证据

统一工作台的两组浏览器回归分别覆盖普通工作和修改项目文件。共享侧栏的 `studio-organization.tsx`、`studio-organization.css` 同时影响这两组操作。修改这些文件需测试两组。单独修改交接面板或运行证据面板时仍只运行相关组。新增共享行为时，先用实际页面复现漏检，再更新 `tools/check.mjs` 与 `tools/test-quality.mjs` 的对应样例。

- [Oxlint 配置](../.oxlintrc.json) 检查循环依赖、显式 `any`、React 状态和 Hook 使用、未使用的声明、聚焦测试与固定浏览器等待。等待可见状态或响应，避免在用例里写固定暂停。
- [项目规则](../tools/oxlint-work.mjs) 检查直接导入和常见的提示文案判断。它能拦住浏览器导入数据库、演示路径拉起子进程、工作服务在运行时直接接入 Codex 等具体错误。完整权限、并发和重启行为仍靠服务端和实际测试保证。
- 若规则误报，先写一个能复现的最小输入，再缩小规则并验证反例。修复 lint 后重新跑受影响用例。不要把格式化与行为变更混在同一个提交里。
- 两条离线检查在子进程中移除真实执行和交付配置。执行身份相关代码、依赖或锁文件变化后，按[本机验证说明](plans/2026-12-26-local-work-design.md)用一次性材料重新验证。跳过或未运行的真实用例要单列。
- 交付说明包含用户能观察到的变化、验证命令及结果、未验证范围和仍关闭的能力。错误修复附复现条件。交互变更附脱敏前后对照。不得提交真实工作目录、账户状态或原始日志。

参考 T3 Code 的 [AI 协作约定](https://github.com/pingdotgg/t3code/blob/b52ad2b6d8764a182f742b91395199f24f0167dd/AGENTS.md#L45-L68)、[项目专属检查](https://github.com/pingdotgg/t3code/blob/b52ad2b6d8764a182f742b91395199f24f0167dd/vite.config.ts#L527-L549)和[按改动选择检查](https://github.com/pingdotgg/t3code/blob/b52ad2b6d8764a182f742b91395199f24f0167dd/scripts/check-changed.ts#L1-L8)。本项目沿用 npm、TypeScript、React、Node 测试和 Playwright。只引入 Oxlint 和 Oxfmt 两项开发依赖。

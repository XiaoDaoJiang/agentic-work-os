2027-01-01 00:38:10 +08:00

# 把日常工作放进同一个会话工作台

以上时间为本地快照。以下事实可能变化，操作前重查分支、提交、工作树和工单。当前是选流程和准备交接，尚未开始正式整合。

## 已确认
用户要求在最新 MVP 3.2 上落实当前原型的整体 UI 和交互。首页只用“新对话”，不再同时出现“新工作”。完全移除起草、查证、执行、验收的分段式交互。必要的权限核对、结果确认仍按动作提供，不能把 UI 简化理解为放开权限。保持用户认可的视觉风格，并用 session-layout 的实际交互核对。未确认最终逐屏验收。

## 直接来源
- AWOS Home 在 E:/Projects/learn/awos，先看这里的 AGENTS.md 和 E:/Projects/learn/agentic-work-os/AGENTS.md，仅 PC Web。后者原目录含未提交的 GLOSSARY.md、docs/mvp/work-interaction.md、docs/mvp/mvp32-spec.md 及 .scratch/mvp32/issues/，不要误以为在集成树已跟踪。
- 正式基线 E:/Projects/learn/awos/.worktrees/agentic-work-os-mvp32，integration/mvp32，05db11f。看 apps/web/src/studio.tsx 中 route.conversation 与 WorkView、apps/web/src/conversations.tsx 中 /api/conversations 与演示提交。旧工作和会话目前分开。应先核实现有数据和运行能力。
- 体验参照 E:/Projects/learn/awos/.worktrees/agentic-work-os-prototype，prototype/conversation-home，c8ee3b6。运行 npm run prototype 后看 http://127.0.0.1:4326/?layout=four 。tools/build-prototype.mjs 依赖 AWOS Home 下尚未跟踪的 experiments/session-layout/index.html。交互以该目录 README.md、verify.mjs 和上述分支实物一起核对。原型分支相对基线未改正式首页，直接合并不会实现目标。原型内存状态、示例标签、模拟按钮与场景数据仅用于离线对照，不能出现在正常产品。
- 原型脚本覆盖读书会、软件维护、游戏开发、七天旅行共 258 轮、388 条引用。正式验收另对照 MVP 3.2 的 A01–A11。上次产品整轮有目录选择超时，单跑通过；原 22 票还有未勾选条件。不要沿用原型或旧版结果替代新验收。

## Suggested skills
建议先用 $grill-with-docs 定少数尚未解决的产品边界，接着 $to-spec 写增量规格，$to-tickets 拆本地工单。先用 $implement 实现正式首页第一条端到端路径并给用户看，再按依赖推进后续。若用 $implement-spec，显式写明已完成票与后续依赖。延用本地工单方式，建议 .scratch/mvp32-workbench/issues/，不要覆盖原票或发布到 GitHub。

## 首条建议与待定问题
先在正式启动方式的根路径验证全新空库直接开始，输入、新建、重开后项目、会话、草稿和轮次可恢复。用有历史的隔离库核对旧工作仍能打开。在同一屏对照原型与正式版本，避免只做新路由或只看功能测试。后续用同一套真实存储覆盖组合标签、分栏、引用、预览、工作图、运行状态和权限，含单侧宽度不超过 490px 时内部上下分栏。外层始终左右并排。
待用户决定旧工作在新壳里能否直接续写、运行能力接到哪一层、重开时恢复哪一组标签。不可据此擅自迁移或清理历史。用本地合成数据，不调用真实模型，不推送、发布或合并正式分支。
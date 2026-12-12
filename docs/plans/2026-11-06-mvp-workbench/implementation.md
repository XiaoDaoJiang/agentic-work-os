# 工作台实现记录

日期：2026-11-06。分支：`feat/mvp-workbench-experience`。本次基线：`5296105`。

## 当前进度

- D0：单设计主责完成设计、路线图、参考稿与计划；独立复评由首轮 7/10 修订至 10/10，评分仅限设计量表。参考稿 18/18 检查通过。
- W1：2026-12-12 完成本地工作台切片。用户可按仓库和目标筛选任务，打开历史 Run，刷新后继续查看其冻结目标、阶段、验证摘要和下一步。错误归属链接提供正确入口。草稿切换支持保存、放弃或留在原任务。筛选外的活动 Run 和全局锁仍可定位。
- W2/W3/V1：待执行，不计作本次已完成产品能力。

## 实现范围

复用现有 React/TypeScript、Task/Run API、SQLite、固定流程、Codex Adapter 与 Rust Runner；当前变更限定前端和相应 E2E。不会因为界面融合引入第二调度器、Schema 或新依赖。

本次开始前的 59 项服务端测试、19 项普通 UI 测试与类型检查已通过，详见 [verification.md](verification.md)。后续结果只在实际运行后追加。

## 能力与变更保护

2026-11-06 检查时，历史 G1/G2 与 Codex 可执行文件字节不匹配。2026-12-12 的 W1 验收使用本地持久化 mock 与 UI fixture，未重新核验当前真实执行身份，也未运行三项 gated UI 测试。真实 Agent、Accept、Delivery 仍由原有服务端能力条件控制。

保留本次之前用户对 `AGENTS.md`、`README.md`、`docs/mvp/README.md` 的修改，以及未跟踪的 `docs/project-principles.md` 和原目标研究文档。没有 commit、push、merge 或外部发布。

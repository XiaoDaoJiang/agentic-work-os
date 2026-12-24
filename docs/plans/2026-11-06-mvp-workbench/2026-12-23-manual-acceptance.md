# 第一阶段 MVP 人工验收记录

**Windows 本机工作台的真实执行、审核和交付主路径通过人工验收。** 使用者亲自启动真实 Run、接受结果并下载交付物。服务记录中的 Run 为 `completed`，Task 为 `done`。下载文件的大小和 SHA-256 已与接受决定所绑定的封包核对一致。

## 验收环境与用例

| 项目 | 记录 |
|---|---|
| 日期 | 2026-12-23，时间均为 UTC+8 |
| 工作台版本 | `feat/mvp-workbench-experience`，提交 `ca5c01a042a3ed6eb1ba3c39e1f4b3291d09ff54` |
| 本机环境 | Windows x64，Node 24.16.0，Codex CLI 0.177.3，profile `windows-processkit-codex-app-server` |
| 能力 | G1、G2 均为 `passed_current_profile`，真实执行、逐次验证、接受和交付均开放 |
| 测试输入 | 独立的临时 Git 仓库，基线 `8c4f0842ce50d6f9827950fe85556fa42d920239`，初始只包含 `README.md` |
| 冻结目标 | 只新增 `reviewed.txt`，写入一行 `reviewed`。完成标准为 Diff 只含该文件、验证退出码为 `0` |
| Task / Run | `task_4fc4e0f6-4e50-4ccd-989c-5b8153b68175`（v1） / `run_6757e898-68b9-4aa2-80fb-bd388a776531`。 [本机 Run 页面](http://127.0.0.1:4317/#task=task_4fc4e0f6-4e50-4ccd-989c-5b8153b68175&run=run_6757e898-68b9-4aa2-80fb-bd388a776531) |

本次 Verification 在独立工作副本中执行，冻结超时为 60 秒。

```powershell
node -e "require('node:assert/strict').equal(require('node:fs').readFileSync('reviewed.txt','utf8').trim(),'reviewed')"
```

## 实测结果

| 验收项 | 实测与判定 |
|---|---|
| 启动与进入审核 | 18:04:09 创建真实 Run，18:04:56 封包，随后进入 `waiting_review`。通过。 |
| 变更与验证 | 封存 Diff 只新增 `reviewed.txt`，唯一一行为 `reviewed`。冻结命令退出码为 `0`，验证前后捕获版本一致。通过。 |
| 刷新恢复 | 审核前刷新页面，重新载入同一个 Run、冻结目标、封包 ID 与 SHA-256，接受入口可用。通过。 |
| 人工接受 | 18:17:24 落库 `accept`，决定引用同一个 Run 的封包 ID 和 SHA-256。Run 转为 `completed`，终止原因为 `review_accept`，Task 转为 `done`。通过。 |
| 下载与重放 | 已找到用户下载的 JSON，字节数和 SHA-256 均与封存记录一致。服务记录的最近一次检查资源状态为 `safe`、漂移为 `clear`，重放基线与冻结基线一致，当前交付完整性为 `healthy`。通过。 |
| 源仓隔离 | 交付后临时源仓的 HEAD 仍为冻结基线，`git status --porcelain` 为空，源仓中没有 `reviewed.txt`。通过。 |

## 交付物证据

| 项目 | 值 |
|---|---|
| Change Package ID | `package_0a36b7fc-085c-4c15-8d0e-965c05b675d5` |
| 下载文件名 | `package_0a36b7fc-085c-4c15-8d0e-965c05b675d5.json` |
| 下载文件大小 | 2261 字节 |
| 下载文件 SHA-256 | `8816fdbe3510959eee302410f644d898f92067f56edf826f2d8b481e22d31025` |
| 重放结果树 | `7a59731ffed048d2843cdb563178ea13a2d90580` |

复核依据包括审核页面、当前实例的 Task、Run、Evidence 和 Review 只读接口、临时源仓的 Git 状态，以及下载文件的 `Get-FileHash -Algorithm SHA256`。

## 第一阶段验收范围

- FMVP-01 至 FMVP-06 已有 Windows 本机技术验收记录。本次补齐了使用者亲自启动、接受和下载的主路径实测。准备验收实例时 `npm run build` 通过，原服务端和浏览器自动化结果沿用已有记录。 [MVP 切片验收](../../pm/70-mvp-wwa-backlog.md) · [工作台技术验收](verification.md)
- 本轮用例为单文件合成任务。mock、取消、拒绝、资源异常及篡改后的交付行为未在这条 Run 中人工复验。跨平台、外部试用、真实业务复用与原 Product / Technical Gate 继续依据各自的验收记录。 [Founder MVP 开放范围](../../mvp/00-founder-mvp-scope.md)

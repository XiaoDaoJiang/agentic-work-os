# Windows 本机真实自用记录

2026-12-24，完成一项工作台真实待办的使用闭环。发起者启动修复、查看证据、亲自接受并下载封包。助手从已接受的封包回放变更并提交到独立分支。

## 任务与人工结果

任务来自工作台 V1 已记录的窄屏差项。在 Windows Chrome 的 375px 空任务页，「新建 Task」和「创建 Task」原高度约为 25.6px 和 42.4px，目标均为至少 44px。 [原始差项](implementation.md#v1-设计合同核对)

| 项目 | 实测结果 |
|---|---|
| Run | `run_7ceb8d65-10cd-4fb4-96d0-abf572c24514`，`completed`，`review_accept` |
| Task | `task_a56b3227-f5ee-4592-95c4-e063ead8b628`，`done` |
| 375px 验证 | 两按钮均为 44px，整页宽度为 375px。冻结命令退出码为 0，验证前后捕获版本一致 |
| 封存 Diff | 仅 `apps/web/src/style.css` 两行。680px 以下设置最小高度；表单选择器也覆盖窄屏的「保存 Task 修改」 |
| 人工决定 | 2026-12-24 14:51:53（UTC+8），接受同一 Run 的封包 |
| 封包 | `package_eaaa931c-4fce-4bf3-951c-50b4226628e9`，下载文件 24682 字节，SHA-256 为 `17c3e10daf978de874db8fb027f653a7bf642310d8a729d83b5d196e1a5f7c04`，与封存记录一致 |
| Git 回放 | 基线 `f6bc92288569248f61f501af00d181413817076b`。CSS 提交 `6715fd39492e83d39a5f48e3f919d7c10de65818` 的 Git 树为 `480db2cd608b7663f408fcf76b6a960b619b813c`，与已接受封包的结果树一致 |

## 使用中发现的问题与修复

- 首次 Run `run_af5f943f-9acd-4f32-afb0-1c6f836c3f09` 在 Agent 阶段以 `owner_loss` 中断。一次性 Windows 测试复现了旧 helper 在短时输出背压下丢帧并持锁。修复通过有界等待处理短暂停顿，持续停滞或真正失联仍持锁。
- Runner 修复提交为 `a8349047411893bb7f0135ac9598f8a5b2fc4c77`。Windows Runner 回归 3/3、Rust 单测 6/6、服务端 59/59、类型检查和构建通过，固定版本的 G1/G2 各 18/18 通过。
- 核对旧 Run 的受控进程已退出后，在独立的新版实例由发起者重跑。这次 Agent、两次捕获和 Verification 都安全正常退出；封包重放通过。首次 Run 的中断记录和资源锁仍保留在原实例。

本记录覆盖 Windows 本机的一项真实待办。后续复用、外部验证、跨平台和原 Product / Technical Gate 继续按各自范围记录。 [第一阶段人工验收](2026-12-23-manual-acceptance.md) · [Founder MVP 能力开放规则](../../mvp/00-founder-mvp-scope.md)

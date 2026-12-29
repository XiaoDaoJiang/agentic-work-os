# Agentic Work OS 早期产品与技术验证标准

> 目标：只执行足以形成可验证 MVP 边界的需求与验证工作，不重复完整产品探索，也不在证据门槛前进入产品化开发。
>
> 以下保留转段前的验证条件和结论。当前开发范围见[范围修订](../mvp/00-founder-mvp-scope.md)。

---

## 1. 识别关键假设（已完成的需求收敛阶段）

### 本阶段完成标准

- Top 5 假设明确；
- 每项都有最低成本验证方法；
- 没有因为风险分析重新打开无限研究；
- 可以明确哪些未知直接交给技术 PoC。

---

## 2. 创建 MVP PRD（已完成的需求收敛阶段）

### 本阶段完成标准

PRD 能回答：

- 第一版究竟解决哪个问题；
- 谁会在什么情况下使用；
- 用户从哪里开始、看到什么、如何干预、如何结束；
- 哪些功能明确不做；
- 什么证据意味着 MVP 成功。

---

## 3. 对 PRD 进行 Red Team（已完成的需求收敛阶段）

### 本阶段完成标准

- 只保留 3～5 个会真正改变计划的问题；
- 每个问题都有行动，不停留在担忧；
- Red Team 之后只进行一次受控 PRD 修订。

---

## 4. 修订并冻结验证基线（已完成）

这一阶段不是新的 Skill，而是一次受控修订。当前 PRD 的准确状态是：

```text
Frozen for Validation Prototype / Milestone 0
Not frozen for Product MVP WWA
```

当前基线只有在以下情况发生时才重新打开：

- Product Validation 的 `Modify / Remove` 决策要求修改入口、聚合或黄金场景；
- Milestone 0 证明核心技术合同不可行，需要收缩能力或替换机制；
- Gate 审查发现文档间存在无法消除的矛盾。

普通实现细节变化不重新打开 PRD，也不能提前解除 WWA 阻断。

---

## 5. 执行 Product Validation Gate

### 依据

- [`40-validation-protocol.md`](./40-validation-protocol.md)
- [`60-gate-execution-index.md`](./60-gate-execution-index.md)

### 建议执行分支

```text
validation/concierge-execution
```

### 必须形成的决策产物

1. Project-native Decision Record；
2. Task-first Decision Record；
3. Task Aggregation Decision Record；
4. Product Validation Gate Decision Record。

### 执行纪律

- A↔B 与 B↔C 必须分别比较，不能用一个总偏好替代；
- 9 个真实实例与轨迹走查不能只挑快乐路径；
- 3 名用户 / 5 个真实问题只是活动完成口径，不自动表示 Gate 通过；
- 自发复用必须按协议审计，提醒、预分配、同一任务继续或纯 Codex 效果不得计入；
- `Modify / Remove` 先回写 PRD 并重新评审；
- 未取得证据时只记录 `NOT_RECORDED`、`CONTINUE_VALIDATION` 或协议允许的诚实状态，不生成支持性结论。

### 当前禁止

- 产品化 A/B/C 三套入口；
- Project / Task UI；
- Task 中心生产 Schema / API；
- 产品 MVP WWA。

---

## 6. 执行 Technical Gate

### 依据

- [`50-milestone-0-experiment-plan.md`](./50-milestone-0-experiment-plan.md)
- [`60-gate-execution-index.md`](./60-gate-execution-index.md)

### 建议执行分支

```text
spike/milestone-0-harness
```

### 必须形成的独立结论

1. Runner-owned process containment / Cancel；
2. Real Codex Adapter capability；
3. Change Package seal / replay；
4. Artifact durability / fault injection / reconciliation；
5. RI、VI、RR 及其他计划要求的跨切合同结论；
6. Technical Gate Decision Record。

### 执行纪律

- 只建设 disposable fixture、诊断 Harness 和证据采集；
- 每个 Spike 独立给出 `PASS / FAIL / INCONCLUSIVE`；
- 关键 case 未运行、证据缺失或无法解释时必须为 `INCONCLUSIVE`；
- 任一硬失败不能被其他 Spike 的成功抵消；
- 不把实验合同冻结为生产 Schema、API 或完整 Runner 架构；
- 不通过新增 Sandbox、Remote Runner、Session Resume、通用 Workflow 或产品 UI 绕过失败。

---

## 7. 双 Gate 后拆分 WWA

### 当前状态

```text
BLOCKED
```

`wwas` 只有在以下条件全部满足后才允许执行：

- Product Validation Gate 的最终 verdict 为 `PASS`；
- Technical Gate 的最终 verdict 为 `PASS`；
- Product Validation 中所有 `Modify / Remove` 后果已写入 PRD；
- 受影响边界已重新评审，并有可引用的评审记录；
- Product + Technical Gate 联合 Decision Record 已形成 Final 记录；
- [`60-gate-execution-index.md`](./60-gate-execution-index.md) 将 WWA 状态更新为 `UNLOCKED`。

### 本阶段完成标准

- 每项都能直接交给 Coding Agent；
- 至少有一条端到端 Walking Skeleton；
- 每项都有可验证 Acceptance Criteria 和完成证据；
- 技术实现遵守已通过的 Milestone 0 合同；
- 没有把被移除、被修改掉或 Deferred 的能力重新带回 MVP。

---

## 8. 进入 Implementation Plan 与 Coding 的门槛

满足以下条件后，才停止需求与验证流程：

- [ ] Product Validation Gate 最终 `PASS`；
- [ ] Technical Gate 最终 `PASS`；
- [ ] 三个产品子决策均为 Final，并可追溯到证据；
- [ ] 所有 `Modify / Remove` 后果已反映到 PRD；
- [ ] 受影响边界已重新评审；
- [ ] Product + Technical Gate 联合 Decision Record 已形成 Final 记录；
- [ ] `docs/pm/70-mvp-wwa-backlog.md` 已生成；
- [ ] WWA Backlog 已按纵向切片拆解；
- [ ] 第一条 Walking Skeleton 已明确；
- [ ] 每项有可验证 Acceptance Criteria；
- [ ] 没有恢复 Deferred 能力。

然后转入：

```text
Validated MVP WWA
  ↓
Implementation Plan
  ↓
Walking Skeleton
  ↓
Coding
  ↓
Tests + Evidence
  ↓
Review
```

---

验证执行可按证据批次提交，但原始敏感证据、参与者身份映射、凭据和生产数据不得提交到公开仓库。每次提交都必须保持“判据、原始证据、解释与结论”之间可追溯。

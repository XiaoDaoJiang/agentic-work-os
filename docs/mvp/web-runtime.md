# Web 工作台与 Node 执行边界

2026-12-29 · Web 优先，桌面化置后。旧实验实现已从工作树移除，保留历史验收材料。当前应用和 Runner 不依赖 Cargo、Rust helper 或 Electron。

## 启动

使用项目支持的 Node 及 Git。在仓库根目录运行 npm ci 安装依赖，再按需要选择入口。Windows 的双击脚本仍可用；通用入口只依赖 Node 和项目依赖。

```sh
npm run work
npm run work -- --open
npm run work -- --root "E:\Projects" --root "D:\Work"
npm run work -- --root "/home/me/projects"
npm run work:annotate
```

默认只打印本机地址。--open 尝试调用系统浏览器，失败时仍可手动访问。普通和标注入口默认使用 4317、4318，分别存入 .workos/home 和 .workos/annotate。通过 WORKOS_DATA_DIR 自定义普通数据目录时，标注入口使用其中的 .annotate 子目录。不要手工给其他服务指定同一个数据库。关闭页面不停止服务，终端 Ctrl+C 会请求服务收尾，不能当作仅关闭窗口。

### 选择工作目录

- 未提供 --root 时，默认根为启动进程当前目录。可重复指定多个绝对目录，或用 WORKOS_WORKSPACE_ROOTS 指定列表，Windows 用分号分隔，其他平台用冒号。启动器发现相同端口的工作区配置不同会拒绝复用。切换范围前先确认任务已结束，再停止原服务。
- 浏览或粘贴的是运行服务的主机路径。先“前往”再“选择当前目录”。目录列表不传文件正文，不列点开头的子目录，拒绝越界、目录链接、Git 元数据、工作台数据目录。每次最多检查 5000 项，列出 1000 个目录。工作区是浏览和项目准入范围，不能代替 Agent 沙箱。请只开放需要的项目目录。
- 更换目录后重新选择 Local / Worktree。取消不改草稿，选择目录不授予运行权。已保存的旧工作不会被搬迁。若路径不在启动范围内，需要以正确根目录重开服务才能在该项目真实执行。

## 执行与验证

[Node Runner](../../tools/node-runner.mjs) 通过请求文件、JSONL 输出、回执和取消信号与服务通信。内置检查直接运行 Git 参数数组，采集、包检查和驱动使用当前 Node。显式的自定义自由格式脚本属于项目工具链，原 Windows 脚本保留 PowerShell 语义，POSIX 使用 /bin/sh。网页选目录、演示、内置 Git 检查均不启动 PowerShell。

- Windows x64 的真实执行候选要求启用内置 node:ffi 的 Node 26，建议使用经验证的 26.15.1。[系统适配](../../tools/windows-job.mjs)在创建子进程前将一次性 Node Runner 放入匿名 Job，句柄关闭时回收同组进程。FFI 属于实验接口，其他 Node 版本仍可运行 Web 和演示。无法确认资源时禁止开始冲突工作。
- POSIX 使用独立进程组，合成试验涵盖中断、超时和输出。组外的脱离进程以及 Runner 自身遭强制终止的情况不能由组内查询证明。Linux、macOS 的真实执行与交付资格未开放。
- [本机资格](../../apps/server/src/execution-profile.ts)绑定新的 node-process-codex-app-server、Node 路径和字节、Runner 脚本、Windows 适配、Git 检查程序、Agent 和实际依赖等。旧 Rust 记录不能启用新执行栈。只有对应环境通过本机 G1、位置验证及适用的 G2 后才开放真实能力。演示和标注不能替代验收。

## 离线检查

```sh
npm run test:runner
npm run check
```

使用合成材料、独立数据目录和模拟 Agent。没有 Windows FFI 时检查拒绝启动，依赖 Windows Job 的用例按平台跳过。Windows Node 26 与 Linux Node 24 分开跑 CI。完整产品验收仍需单独记录真实结果。

# CrewMesh 架构地图

桌面和 CLI 通过本机核心连接同一后端。本机部署使用回环 HTTP，团队部署使用 HTTPS。客户端接收权限过滤后的快照，操作通过命令回到写入方。文件级依赖图由当前 checkout 生成。

```sh
npm run check:boundaries
npm run --silent graph:dependencies > dependencies.dot
npx --no-install depcruise src --output-type json --output-to dependencies.json
npm run --silent readability -- --json src > readability.json
```

DOT 和 JSON 给出全部生产源码的静态导入、可解析的动态导入、类型引用，以及与 Node 内置模块和 Electron 的连接。JSON 的 `dependencyTypes` 可区分类型边。`readability.json` 按文件和行列列出 codehygiene 的全部候选，`duplicate_block` 表示结构相似。比较调用方、输入、结果和错误语义，才能决定是否合并。

```mermaid
flowchart LR
    UI["React 页面"] -->|AssistantApi| P["Electron preload"]
    P -->|IPC| E["Electron 主进程"]
    E -->|本机 RPC| C["本机核心"]
    CLI["CLI"] -->|本机 RPC| C
    C --> A["Assistant 与 WorkspaceSession"]
    A --> H["设备执行缓存"]
    A -->|同一 HTTP API| T["后端"]
    T --> S["TeamStore"]
    S --> DB["PostgreSQL 17 + pgvector"]
    R["配对机器 CLI 与 Runtime"] -->|领取、续租、结果| T
```

上图按运行时通信绘制。源码中，`src/shared` 是共享契约所在的依赖底层。renderer、preload、team 和 runtime 只从各自目录或 shared 导入项目源码。cli、core、main 的目录之间存在双向引用。核心复用 main 中的 Assistant 和 cli 中的应用分派器，桌面主入口和 CLI 均调用核心客户端。这些文件之间的导入图无环。CI 还检查项目源码中无界面入口到 Electron、renderer 到 Node 内置模块的直接与间接依赖。Socket、IPC、HTTP、Worker 启动和数据库事务由运行测试覆盖。

| 入口与职责 | 调用方向与契约 | 可独立修改的位置 |
| --- | --- | --- |
| React 桌面 | `renderer/src/App.tsx` 组合路由，页面通过 `AssistantApi` 读取快照、发命令和订阅事件 | 基础控件在 `ui-kit`，设计来源和样式约束见 [UI 组件](ui-components.md) |
| Electron 壳与 preload | `preload/index.ts` 暴露白名单 API，`main/index.ts` 分派窗口操作和核心调用 | 窗口、剪贴板、文件选择由 Electron 处理，开发浏览器以 `browser-bridge.ts` 适配 |
| CLI 与本机核心 | `cli/main.ts` 路由。`core/client.ts` 与 `core/index.ts` 通过 `core/protocol.ts` 通信 | `cli/application-handlers.ts` 把应用调用转换为核心 RPC 或界面操作 |
| 本机业务 | `core/workspace.ts` 组合 `main/assistant.ts`、历史和工作区会话 | 设备执行缓存属于 History，个人与团队的工作区命令经 WorkspaceSession 提交 |
| 运行时 | `src/runtime` 和 `main` 各适配器实现 Runtime 协议，机器端从 CLI runner 进入 | 对接不同服务的传输、权限提示和恢复能力分别遵循该服务契约 |
| 团队 HTTP | `team/server.ts` 处理协议，`TeamStore` 执行授权、变更与提交 | `team/project.ts` 处理任务与迭代，`team/documents.ts` 管理文档，`team/operations.ts` 管理自动化 |
| 数据契约 | `shared/application-api.ts` 的 Snapshot、AssistantApi 和 channels，`shared/assistant.ts` 的 Agent、会话与回合记录。`shared/workspace.ts`、`shared/project.ts` 等定义序列化形状 | `shared` 只依赖本层。机器存储由 core 管理，会话文件与 Git 上下文由 runtime 管理。检查同时禁止 renderer 经 shared 间接引用 Node 内置模块 |
| 外部集成 | 团队 provider 适配器和 webhook 转换供应商事件，经 Store 写入 | 供应商字段、签名、可见性、外部幂等键及重试语义属于对应适配器，见 [集成验证](integration-verification.md) |

## 状态与持久化所有权

| 状态 | 权威写入方 | 投影、并发和兼容性 |
| --- | --- | --- |
| 账号、组织、成员、Agent 授权 | TeamStore | 服务端按操作者生成 WorkspaceView。桌面按 capability 适配服务版本 |
| 任务、迭代、文档、收件箱与自动化 | TeamStore 的事务内领域操作 | 复制状态、验证命令、持久化成功后发布。保留 revision、旧字段缺省和 ID |
| 团队工作区快照 | `team/state.ts` 定义持久化形状，TeamStore 提交给 StatePersistence | PostgreSQL worker 持有会话锁并比对 revision。附件字节存放在后端文件卷 |
| 会话、Agent 配置与每轮执行来源 | TeamStore | 后端保存消息、默认机器与 Runtime，以及每轮实际使用的机器与 Runtime。执行端使用配对凭据领取租约并回传结果 |
| 设备执行缓存与本机技能 | Assistant、History 和本机技能库 | `execution-cache.json` 按后端隔离，记录本机执行目录和运行参数。本机技能包与 Runtime 账号留在执行机器 |
| 机器配置、代理、凭据 | core/profile、机器配置存储和 credentials | 桌面与 CLI 共享配置目录。缓存、凭据、代理分别有不同生命周期 |
| 页面选择、表单草稿、设备偏好 | 页面组件及按账号、组织或空间分区的浏览器存储 | 持久偏好由相应功能读写。IPC 事件刷新投影，服务端再次校验写入权限 |
| 外部事件、回执与投递状态 | 对应集成的状态记录与 Store | 接收、去重、工作领取和不确定结果需保留真实提供方的恢复策略 |

## 多种实现各自承诺什么

| 能力 | 采用的实现与契约 | 修改时的验证入口 |
| --- | --- | --- |
| UI、数据流与导航 | ReUI/Radix 控件和样式来自 UI kit。App 组合路由，页面保留临时交互状态，持续存在的工作区数据来自 Snapshot | `check:ui`、页面用例、preload 订阅和核心重连测试 |
| 数据访问与缓存 | 设备执行缓存按后端隔离。工作区状态始终由 PostgreSQL 持久化。Git 镜像缓存复用 Git 来源和进程环境校验，会话检出保有独立工作树 | `test:database`、pgvector 距离排序、配对交接、仓库缓存与协作测试 |
| 配置与环境 | `core/profile.ts` 定位机器目录，代理与运行策略各自存储。Git 仓库登记按账号和组织保存。CLI 与不同运行时分别拥有自己的参数及环境变量 | 机器存储、代理、运行策略、Git 登记与适配器契约 |
| 错误、重试与观测 | HTTP 响应由团队传输层写入。页面统一显示通用错误。通知投递、GitHub outbox、机器任务租约分别记录重试、未知结果和领取状态 | 网络与通知测试、GitHub outbox、自动化审计与机器撤销测试 |
| 身份与授权 | 账号、组织、角色和可见性来自 workspace-access。工作区写入由 Store 授权，远程机器执行另须满足租约、设备策略和运行时许可 | 成员、访客、跨空间可见性、凭据隔离与机器许可测试 |
| 共享基础设施 | 资源链接编码、本地日历日、Git 来源校验、HTTP JSON 输出和 webhook 读入各有唯一实现。服务商的签名、导入标识和分页保留各自契约 | 资源往返、时区边界、HTTP 响应头以及各 provider 本地集成测试 |

## 验证入口

Node 24，npm 锁文件。主 tsconfig 覆盖渲染层、Electron、核心和构建配置，team tsconfig 生成 NodeNext 服务与 CLI。Vite 单独生成本机核心，electron-vite 生成桌面包。测试同时包含源码 SSR、编译后 Node、HTTP 和本机数据库契约。跨进程改动要覆盖实际使用的入口。

用 `npm run build`、`npm run team:build` 验证两条编译路径。`npm test` 生成 CLI 与本机核心后运行完整测试集，包含 everystate 的模型与轨迹。用 `node --test test/<目标>.test.mjs` 运行单个领域契约。已确认的架构决策、检查结果和后续候选见[治理记录](architecture-progress.md)。

安装 uv 后，用 `npm run check:readability` 复查已治理模块。用 `npm run check:models` 检查迭代模型和实现轨迹。

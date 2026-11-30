# 本机仓库协作

在桌面端为两个普通私有会话选择同一个 Git 仓库。第二个可写会话会从选定目录的已提交版本新建独立工作树。原会话可以继续执行，暂存区和未提交改动都留在原目录。新安装默认允许两个本机并发运行。已有并发设置继续生效。

协作按当前账号、组织、会话空间和仓库授权划分。Git common directory 识别同一仓库的链接工作树。通过同一空间或 Agent 配置显式选择的 Git 来源也可协作。工作树与收件箱保存在桌面配置目录下的 `repository-collaboration`。

## 消息与关联

Codex 与 Copilot 使用绑定到当前会话的本地 MCP。Pi 使用相同的宿主工具接口，保留其文本运行方式。模型可以通过 `list_sessions` 发现同仓会话，用 `publish_intent` 发布或撤销意图，并通过 `check_overlap` 查阅两边的文件和契约证据。

`send_message` 通过业务请求 ID 去重，`read_inbox` 支持游标补读，`ack_message` 保存明确回执和约定。忙时与离线时先入箱，下一普通回合可携带消息。启用空闲自动投递后，宿主在运行预算内开启只读回合。投递中断且回执缺失时会显示“投递待确认”。收件方取件后可对账，宿主会保留原消息 ID。

Git 观测覆盖暂存、未暂存、未跟踪和启动基线之后的提交。文件工具事件会补充线索，工作树变化的作者归属以界面标签为准。同文件活动是提示。第一种跨文件检测覆盖 OpenAPI 3 同文档引用和可静态追踪的 JS/TS `fetch` JSON 消费点。生成客户端、动态路由以及其他业务契约可通过意图声明补充，字段资源格式示例为 `GET /members 200 items[].name`。

## 组合验证

组合验证在独立临时目录中运行，需要能在临时目录中取得检查所需的依赖。Git 需要支持 `git merge-tree --write-tree`。

两方验证比较目标基线、两份单边组合与双方组合。三方验证还运行全部三种两方组合。复跑一致的组合失败会显示检查输出、目标提交和工作树快照标识。工作树、暂存区或目标引用变化后，已有结果会标为过期。完整快照与临时目录用于当次运行，验证记录保留命令、快照标识和输出。

## 复跑验收

```powershell
npm run test:repository-collaboration
```

提供实际程序路径后，同一命令还会运行真实适配器验收。测试使用本地模型夹具，可复跑运行时的工具调用、回执和同一原生会话恢复。GitHub Actions 在 Windows 和 Ubuntu 运行仓库验收，并在 Windows 安装固定版本的 CLI 跑真实适配器测试。

| 适配器 | 验收版本 | 投递方式 |
| --- | --- | --- |
| Codex ACP | Codex CLI `0.169.1` | 在普通回合和空闲协作回合投递，支持原生会话恢复 |
| GitHub Copilot | Copilot CLI `1.0.114` | 在普通回合和空闲协作回合投递，支持原生会话恢复 |

```powershell
$env:CREWMESH_ACCEPTANCE_CODEX = 'C:\path\to\codex.exe'
$env:CREWMESH_ACCEPTANCE_COPILOT = 'C:\path\to\copilot.exe'
node --test test/repository-adapters-real.test.mjs
```

<p align="center"><img src="assets/icon.png" alt="CrewMesh" width="80" height="80"></p>

<h1 align="center">CrewMesh</h1>
<p align="center"><strong>让 AI Agent 和团队在同一个桌面工作区协作。</strong></p>
<p align="center">
  <a href="https://hubujiu.github.io/CrewMesh/">项目主页</a> ·
  <a href="https://github.com/Hubujiu/CrewMesh/releases/latest">下载 Windows 版</a> ·
  <a href="docs/guide.md">使用与部署指南</a> ·
  <a href="docs/README.en.md">English</a>
</p>

CrewMesh 把 Agent 对话与团队项目放在一个工作区。你可以在自己的电脑上使用 Codex、GitHub Copilot 或 Pi，在任务中保留执行上下文，也可以自托管后端，与成员共享 Agent、任务和文档。

## 可以做什么

| 场景 | CrewMesh 提供的能力 |
| --- | --- |
| 个人工作 | 用内置小助手或自定义 Agent 对话，切换模型、工作目录和运行权限，查看流式回复与工具活动。 |
| 团队项目 | 按组织和空间共享 Agent、任务、迭代和文档，在任务详情回到关联的 Agent 会话。 |
| 多机执行 | 配对另一台机器，把下一轮对话或自动化交给目标机器上的 Runtime。 |
| 日常协作 | 为 Agent 绑定技能，按计划或 Webhook 触发自动化，并按需接入 GitHub、GitLab 和 Slack 等服务。 |

## 快速开始

桌面端提供 Windows x64 发布包。下载并解压后，可直接运行 `CrewMesh.exe`，或用包内的 `Install-CrewMesh.cmd` 安装桌面端和 CLI。

安装版会在窗口右下角提示 GitHub 新版本。点击「更新并重启」即可同时更新桌面端和 CLI，也可以在「关于 CrewMesh」手动检查。

如果已有 CrewMesh 服务，在登录页填写服务地址即可。首次部署可在源码目录用 Docker 启动个人后端，或按[部署指南](docs/guide.md#部署个人或团队后端)配置团队 HTTPS 服务。

```powershell
git clone https://github.com/Hubujiu/CrewMesh.git
cd CrewMesh
docker compose up -d --build --wait
```

在登录页连接 `http://127.0.0.1:4718`，注册首个账号。运行 Agent 前，在执行机器上安装并配置至少一种受支持的 Runtime，然后在「设置 → 机器 → 此电脑」检查连接。

### 从源码运行

需要 Node.js 24 或更新版本。启动后端后，在同一源码目录执行：

```powershell
npm ci
npm run dev
```

## 项目资料

- [使用与部署指南](docs/guide.md)涵盖桌面端、CLI、团队后端和主要集成。
- [架构地图](docs/architecture.md)介绍 Electron、React、本机核心和 PostgreSQL 后端的边界。
- [贡献指南](CONTRIBUTING.md)提供开发检查和提交 Issue、PR 的方式。
- [安全政策](SECURITY.md)说明如何私下报告漏洞。

CrewMesh 以 [MIT 许可证](LICENSE)发布。随项目分发的上游组件见[第三方声明](THIRD_PARTY_NOTICES.md)。

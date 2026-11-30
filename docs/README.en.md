# CrewMesh

**An open-source desktop workspace for AI agents and team projects.**

[Project site](https://hubujiu.github.io/CrewMesh/) · [Windows download](https://github.com/Hubujiu/CrewMesh/releases/latest) · [简体中文](../README.md)

CrewMesh connects AI conversations with the tasks, documents, and people behind them. Run Codex, GitHub Copilot, or Pi on your machine, or pair another machine to execute a turn. A self-hosted backend lets a team share workspaces and agents.

## What you can do

- **Work with agents.** Create agents with reusable instructions and skills. Choose a runtime, model, working directory, and permissions, then follow streamed replies and tool activity.
- **Manage projects together.** Organize work into spaces with tasks, iterations, and documents. A task can link back to the agent conversation that drafted it.
- **Run work across machines.** Pair an execution machine and use its local runtime. Set up scheduled or webhook-triggered automations when needed.
- **Connect your existing tools.** Configure integrations such as GitHub, GitLab, and Slack on the team service.

## Get started

Download and extract a Windows x64 release, then open `CrewMesh.exe` or run `Install-CrewMesh.cmd` from the package. Connect to an existing CrewMesh backend or start your own with Docker Compose:

```sh
git clone https://github.com/Hubujiu/CrewMesh.git
cd CrewMesh
docker compose up -d --build --wait
```

Set the desktop server address to `http://127.0.0.1:4718` and register your account. Install and configure a supported runtime on each machine that will run agents. To develop the desktop app from source, use Node.js 24 or later and run `npm ci` followed by `npm run dev`.

- [User and deployment guide (Chinese)](guide.md)
- [Architecture (Chinese)](architecture.md)
- [Contributing](../CONTRIBUTING.md)
- [Security policy](../SECURITY.md)

CrewMesh is available under the [MIT License](../LICENSE). See the [third-party notices](../THIRD_PARTY_NOTICES.md) for bundled upstream components.

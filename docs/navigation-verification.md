# CrewMesh 0.2.1 导航复核

以 0.2.0 便携版为修正前基线。在隔离 Electron 配置中复验修正版，保留 CrewMesh 的组件、配色和标识。验收采用入口位置、资源范围、动作结果和返回行为。

[导航索引](navigation-review.tsv) 收录 776 个原图文件。每行区分 0.2.0 前基线、拟对应页面和运行时证据。多张图可以共享同一个已验证入口，弹窗细节、特定数据和操作结果以各行状态为准。现有文件名和原始采集说明见 [截图功能对照](screenshot-coverage.md)。

| 参考编号 | 修正后的路径 | 复验截图目录中的证据 |
| --- | --- | --- |
| 01、17、18–19、77–80 | 全部设置 → 管理；全部设置 → Agent 与资源 → 小队 | `01-before-settings.png`、`02-settings-crews.png`、`03-create-crew.png`、`05-transfer.png`、`06-integrations.png`、`07-spaces.png` |
| 15–16、608–625 | 全部设置或成员 → 机器 → 本机状态与运行环境 | `04-machines.png`、`21-machine-detail.png`。当前代表 Runtime 为本机 Codex |
| 09、33–48、73–76、95、101–102、565 | 首页 → 空间 → 任务子导航；任务页可前往空间设置并返回。专项在「更多」中，可固定 | `02-before-triage.png`、`09-triage-disabled.png` 至 `14-epics.png`、`34-iteration-settings.png`、`35-iteration-disabled.png` |
| 14、81–85、95–100、193–225、238–247 | 空间的成员、任务类型与状态、标签有独立入口。组织默认设置集中管理标签、状态、关系和字段；写入新空间时复制，现有空间保留各自配置 | `08-space-settings.png`、`22-space-labels.png`、`23-organization-defaults.png`、`29-git-repositories.png` |
| 86–94、161–166 | 全部设置 → 你的设置 → 个人资料、偏好、开始使用、快捷键、通知；其他 → 关于 CrewMesh | `24-about.png` 至 `28-diagnostics.png` |
| 11、105–106、167–180、312–313 | 空间 → 文档库 → 个人或团队库；从团队文档创建关联任务并跳转，再返回原文档 | `15-team-documents.png`、`16-personal-documents.png`、`30-document-create-task.png` 至 `32-back-to-document.png` |
| 05–08、12、107–113、125–126 | 首页 → 市场；空间 → 技能 ↔ 连接器；成员 → Agent 或小队 | `17-space-connectors.png`、`18-market.png`、`19-members.png` |
| 39–42、348–352、533–551 | 空间的视图入口；切换模块后后退，恢复打开的视图、筛选和布局 | `13-views.png`、`33-saved-view-restored.png` |

复验截图保存在工作区的 `output/playwright/navigation/`。发布包包含功能、源码说明和索引。截图使用验收配置，不随便携版分发。

项目仍保留截图逐项状态差异。第三方代表连接器为 GitHub 只读 MCP，迁移入口继续支持 Jira CSV 和 CrewMesh JSON。第三方账户绑定、远程机器、代理和访问令牌页面，以及部分高级设置和具体弹窗分支未覆盖。迭代由空间成员手动规划和操作。

本轮实机脚本通过 35 个修正版画面节点，另保留两张 0.2.0 基线。Node 24 下 19 项团队测试与 4 项生态测试通过。覆盖了分拣和迭代启停、文档创建关联任务后回退，以及从其他模块回到已加载的表格视图。

便携版独立复验通过 39 个画面节点，补验了技能市场加载、Agent 模板、私有小队的创建与返回、740×570 设置窗口。

# CrewMesh 联调清单

本表记录已有实现与可复现的本地路径，并列出需要真实凭据、设备或部署才能执行的检查。

## 已实现，待真实环境验证

| 入口和能力 | 已验证 | 真实环境需确认 |
| --- | --- | --- |
| 空间 → 文档库 → 从文档创建任务 → 用 Agent 创建（图 312–313） | 0.2.205 Windows 和回环团队服务通过本机 Codex 协议替身验证文档正文进入提示、草稿生成、审核落盘及来源回链。服务测试覆盖自动创建、来源删除和权限。 | 用已登录的 Codex 和已授权的示例文档确认实际模型输出质量及自动创建的结构化回执。 |
| Agent → 触发器与消息 → 指派后自动启动 → 配对机器（图 56） | 0.2.198 Windows 和回环团队服务验证单独授权、状态门槛、离线待领、设备工作流策略、一次只读运行、结果及取消。 | 用实际 HTTPS 团队服务及登录 Codex 的第二台机器验证桌面退出时领取、设备断线恢复、设备工作流设置变化和只读沙箱。 |
| 设置 → 机器 → 此电脑 → CrewMesh CLI（图 622） | 0.2.203 Windows 和回环团队服务验证运行版本、旧版空闲升级、执行中等候、桌面退出后交接、队列接续与保留配对。 | 在实际部署的 HTTPS 团队服务上执行升级，验证系统注销或重启后的登录启动，并用已登录的 Codex 验证长任务完成和队列恢复。 |
| 空间 → 技能 → 上传技能文件 → 空间共享技能（图 374） | 0.2.197 Windows 双账号验证共享包、权限、文本及二进制预览、Agent 绑定与实际文件交给 Codex 协议替身。配对设备通过回环 HTTP 领取并执行。 | 使用实际团队 HTTPS 服务和已登录的本机及第二台配对设备，验证接近 4 MB 的包通过代理、真实 Codex 在只读沙箱内读取参考文件，以及会话结束时临时目录清理。 |
| Agent 详情 → 触发器与消息 → 指派后自动启动（图 56） | 0.2.195 Windows 使用回环团队服务和本机 Codex 协议替身实测授权、等待、任务状态变更、单次只读执行、结果及会话跳转。 | 使用已登录的 Codex 验证真实运行结果与只读沙箱。团队部署一并验证新版服务返回等待状态，以及比较慢的状态同步下无重复执行。 |
| 设置 → 个人资料 → 绑定邮箱（图 86） | 0.2.177 Windows 连接回环团队服务和内存发件替身，实测请求、恢复确认、错误码、绑定和新凭据密码登录同一账号。服务测试覆盖会话隔离、邮箱冲突、单账号和地址限频以及重放。 | 使用已配置 `CREWMESH_RESEND_API_KEY` 和 `CREWMESH_NOTIFICATION_FROM` 的真实团队服务及授权测试邮箱，确认验证码抵达和进入垃圾邮件后的可发现性。 |
| 设置 → 导入与导出 → TAPD；设置 → 外部应用集成 → TAPD（图 80、252） | 0.2.171 Windows 通过文件选择和真实 XLSX 解析导入任务；连接本地团队服务和 TAPD API 替身验证企业账号、个人令牌绑定、在线历史导入和单向、双向配置。回环覆盖共享密钥验证、19 位事件编号、轮询、断点恢复、字段级同步和写回去重。 | 使用真实企业 API 账号和个人令牌核对项目范围、令牌发现项目时的鉴权和请求参数、权限和限流。验证公网 HTTPS 事件投递、实际项目状态流转及需求和缺陷写入，并以实际导出文件核对字段和编号。 [TAPD 开放 API](https://open.tapd.cn/document/api-doc/API%E6%96%87%E6%A1%A3/%E4%BD%BF%E7%94%A8%E5%BF%85%E8%AF%BB.html) [个人令牌项目查询](https://open.tapd.cn/document/api-doc/API%E6%96%87%E6%A1%A3/api_reference/workspace/user_participant_projects.html) [TAPD Webhook](https://open.tapd.cn/document/api-doc/API%E6%96%87%E6%A1%A3/api_reference/webhook/webhook_document.html) |
| 设置 → 外部应用集成 → Azure Repos（图 269、270） | 0.2.170 Windows 用回环团队服务和 Azure REST 替身实测个人 Entra 回调、组织绑定、仓库选择、Service Hook、Boards 历史导入、PR、提交与回链。回环 HTTP 验证授权重放拒绝、仓库和项目范围、公开回链开启、写回的修订校验、超时恢复和停用清理。 | 用真实 Entra 应用和 Azure DevOps Services 组织验证用户同意、服务主体的项目与仓库权限、HTTPS 回调和 Service Hook 投递。验证项目工作流所需类型、状态和必填字段、实际工作项写回及 PR 回链。 [Entra 认证](https://learn.microsoft.com/azure/devops/integrate/get-started/authentication/entra) [Service Hook 消费者](https://learn.microsoft.com/rest/api/azure/devops/hooks/consumers/list?view=azure-devops-rest-7.1) [Boards 工作项](https://learn.microsoft.com/rest/api/azure/devops/wit/work-items) |
| 设置 → 外部应用集成 → 腾讯工蜂（图 267） | 0.2.169 Windows 用回环团队服务实测独立个人授权、组织绑定、空间下拉、历史议题和评论、公开与私有回链设置。工蜂事件进入正常任务详情并展示合并请求作者和提交，验证合并后任务完成及回链。回环测试覆盖 v3 REST、Webhook 项目隔离、机密过滤、评论创建和修改及删除结果核对。 | 使用 `git.tencent.com` 合作伙伴版的真实项目和令牌，配合公网 HTTPS 团队服务，确认令牌权限、实际事件、议题和评论回写。验证目标部署的评论删除支持，查看缺少删除能力时的反馈。 [工蜂议题 API](https://git.tencent.com/help/menu/api/issues.html) [工蜂评论 API](https://git.tencent.com/help/menu/api/comments.html) [项目 Webhook](https://git.tencent.com/help/menu/api/hooks.html) |
| 设置 → 外部应用集成 → Gitee 与 GitCode（AtomGit）（图 265、266） | 0.2.168 Windows 通过两页的目录返回、先关联个人再绑定组织、目标空间下拉、历史 Issue 与评论导入、私有和公开回链保存。回环 HTTP 覆盖两种 Webhook、凭据加密、Issue 与评论双向写入、PR 和提交关联、合并完成、回链去重及可见性过滤。 | 在两家正式服务使用拥有仓库维护权限的令牌和真实 HTTPS 团队服务，验证 Webhook 安装与实际事件、历史和单条 Issue 的可见性字段、回写及公开和私有回链。 [Gitee API](https://gitee.com/api/v5/swagger) [Gitee 事件](https://help.gitee.com/webhook/gitee-webhook-push-data-format) [GitCode Issue API](https://docs.gitcode.com/docs/apis/get-api-v-5-repos-owner-repo-issues-number/) [GitCode 事件](https://docs.gitcode.com/docs/help/home/org_project/webhook/web-hook/) |
| 设置 → 外部应用集成 → 极狐 GitLab.cn 与 GitLab 自部署版（图 263、264） | 0.2.165 Windows 便携版连回环团队服务，验证两个页面的组织绑定、个人账号、同步和回链。回环 GitLab API 覆盖令牌校验及保存、历史分页、Issue 和评论、处理人归属、提交与合并请求、公开写入确认、失败恢复和去重。团队服务配置的 CONNECT 路径通过本地 TLS 验收。 | 使用真实极狐 SaaS 和自部署实例、具备项目维护权限的访问令牌及公开可访问的 HTTPS 团队服务，核对项目 Webhook 安装、真实事件投递、Issue 和评论写入、合并请求及公开和私有回链。 [GitLab Webhook 事件](https://docs.gitlab.com/user/project/integrations/webhook_events/) [GitLab Issue API](https://docs.gitlab.com/api/issues/) |
| 设置 → 外部应用集成 → Bugly（图 254） | 0.2.164 Windows 便携版连回环团队服务，逐项验证启用、复制与轮换 Webhook、产品和空间绑定、任务类型、两级映射、公司及产品凭据、记录跳转和重试。HTTP 测试覆盖同一提单并发去重、分拣、权限隔离、签名、持久化及回写队列恢复。 | 用 Bugly 国内专业版和具备缺陷接口权限的 `apiID`、`apiKey`、`ProductKey`，在真实 HTTPS 团队服务验证控制台投递、返回任务链接、有效映射及实际状态回写。 [Bugly 缺陷管理](https://bugly.tds.tencent.com/docs/tutorial/issue_manage/) [Bugly OpenAPI](https://bugly.tds.tencent.com/docs/tutorial/others/openapi/) |
| 会话 → 更多会话操作 → 工作目录存储管理 | 0.2.155 Windows 便携版实测独立会话目录的容量、迁移、原目录备份、目标路径校验和重启持久化。用 Codex 本机协议替身验证从关联任务续聊时在新目录启动线程。 | 通过已登录的真实 Codex 续聊已迁移的会话，确认模型延续历史并在新目录下以设定的权限读写。 |
| 小助手设置 → 触发器与消息或自动化 → 小助手规则 | 0.2.154 Windows 便携版用本地团队 HTTP 和 Codex 协议替身实测任务状态、评论、手动运行及签名 Webhook，核对重复投递、暂停、独立调度、只读配置及私有历史。实际桌面定时器跨过真实分钟并执行一次。 | 使用已登录的 Codex 验证实际规则执行及只读权限。用实际部署的 HTTPS 接收地址与签名发送端验证外部投递。 |
| 小助手设置 → 触发器与消息 → Slack 私信；外部应用集成 → Slack → Slack 私信 | 0.2.157 Windows 便携版用本地团队服务、Slack HTTP 响应替身和 Codex 协议进程验证权限状态、空间绑定、等待本机执行、隔离目录、只读运行、同一线程续聊、回复和解绑。回环 HTTP 测试覆盖签名、重复事件、账号隔离、授权撤回、限流和不确定发送。 | 使用可公开访问的团队 HTTPS 服务完成工作区 OAuth 和个人 Slack 授权。用真实 Slack 应用验证 `message.im` 及原线程回复，用已登录的 Codex 核对所选空间资料与只读运行。 [Slack 私信事件](https://docs.slack.dev/reference/events/message.im/) [Slack 回复](https://docs.slack.dev/reference/methods/chat.postMessage/) |
| 登录 CrewMesh → 使用 Slack 登录；第三方账号绑定 → 我的 Slack 账号 → 启用 Slack 登录 | 0.2.159 Windows 便携版用 Slack 授权替身和本机 HTTP 回环覆盖密码确认、取消、登录、重启恢复、撤销会话和密码登录。团队 HTTP 测试覆盖签名身份、工作区隔离、一次性凭证、回执过期和解除绑定。 | 在真实 Slack App 注册身份回调并通过公网 HTTPS 部署，验证系统浏览器授权后返回同一台电脑，核对组织成员权限变更和登录撤销。 [Slack 登录](https://docs.slack.dev/authentication/sign-in-with-slack/) [桌面回环回调](https://www.rfc-editor.org/rfc/rfc8252.html#section-7.3) |
| 小助手设置 → 工具与知识库 → 空间知识文档 | 0.2.153 Windows 便携版用本机 Codex 协议替身核对文档链接、版本与正文摘录。验证编辑后重新创建线程、移出空间后停止发送、撤除绑定、重启及账号隔离。 | 使用已登录的 Codex 核对回答实际引用正确的文档及版本，并用获准连接器凭据验证真实 MCP 调用。 |
| 小助手设置 → 机器、Runtime 与工作目录 → 小助手默认工作目录 | 0.2.151 Windows 便携版和本机 Codex 协议替身验证目录选择、按账号与空间隔离、重启持久化、继承机器设置、临时目录、单次覆盖与续聊原路径。检查了新建线程及恢复线程的实际子进程目录。 | 使用已登录的 Codex 和隔离测试目录，确认真实模型在新建、续聊与调整权限后访问预期目录。 |
| 空间 → Agents → 机器、Runtime 与工作目录 → 指定工作时间 | 本机团队服务验证时段外排队、其他 Agent 可运行、工作时段变动唤醒、计划任务保留、协作成员准入以及运行租约持续检查。时区测试覆盖跨午夜和夏令时。 | 使用已登录的 Codex 账号和多个真实 Codex 进程，在跨越工作时段边界时确认新运行准入、既有运行完成和部署机器的系统时钟行为。 |
| 设置 → 机器 → 此电脑 → 任务运行设置（图 608） | 0.2.201 Windows 便携版验证两项分钟时限、协议进程回收、保留原线程及设置重启持久化。团队测试验证运行中到期会等待本轮完成。 | 以实际登录的 Codex CLI 验证长对话的上下文续接、本机进程与内存占用及更新后的原生配置兼容性。 |
| 空间 → Agents → 分身详情 → 机器、Runtime 与工作目录（图 601、602、606） | 0.2.200 Windows 便携版验证继承本机和配对机、自定义、恢复、离线状态和配对机 Codex 协议只读回复。团队测试覆盖改绑撤销旧设备租约、跨账号隔离、模型保持独立。已有本机测试覆盖环境变量、参数、工作时段和授权撤回。 | 使用真实团队 HTTPS 服务与登录 Codex 的第二台设备验证跨设备改绑后的在线状态、实际回复和撤销旧设备执行。使用本机 Codex 验证模型目录、合法测试环境变量以及跨客户端撤权后停止分身或协作阶段。 |
| Agent → 默认协作模式；会话 → 计划模式 | 本机 Codex 0.169.1 实际返回默认、计划两种模式。协议替身验证了只读计划轮、原生问答、计划正文、重复提交隔离和同一会话切回默认。 | 用已登录的真实模型完成一次会提问的规划，在不含敏感数据的测试目录中确认模型行为、选择确认、停止和切回默认后的实际执行。 [Codex App Server](https://developers.openai.com/codex/app-server) |
| Agent → 默认审批模式、会话 → 权限模式 | 本机 Codex 0.169.1 的临时线程确认接受 `auto_review`。子进程协议测试覆盖命令、文件和网络审批、结构化权限逐项授权、保留文件限制、拒绝与取消，以及只读轮次和新轮次隔离。界面使用 ReUI 复选框和按钮。 | 用已登录的模型与隔离目录和测试网络目标验证 Windows 沙箱对勾选子集的实际执行、原生进程退出后的授权回收与自动审查的真实决定。 [Codex App Server 权限请求](https://developers.openai.com/codex/app-server#permission-requests) |
| 设置 → 第三方账号绑定或外部应用集成 → Jira Cloud API 导入 | 0.2.158 Windows 便携版用 Jira HTTP 替身和真实桌面凭据存储覆盖令牌遮罩、鉴权失败、持久化、重启补验、解除和两个入口往返。回环团队服务验证按账号 ID 匹配本人处理人、取消保留处理人和跳过重复导入。 | 用真实 Jira Cloud 站点通用 API 令牌核对账号身份、项目可见性、工作项分页及 Jira 处理人匹配。 [Jira 身份 API](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-myself/) [Jira 查询 API](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/) |
| 设置 → 导入与导出 → GitHub Issues | 使用当前账号的连接器凭据发现仓库、分页读取 Issue、排除 Pull Request，并跳过重复工作项。数据保留本地修改。 | 核对私有仓库授权、Issues 读取和限流。 [GitHub REST Issues](https://docs.github.com/en/rest/issues/issues#list-repository-issues) |
| 设置 → 外部应用集成 → Linear；设置 → 导入与导出 → Linear API | 模拟 GraphQL 验证项目发现、按项目筛选、分页预览、超时和错误。桌面与本机团队服务验证按工作项 ID 去重。真实 API 与 CSV 适配代码的测试验证同一标准工作项链接的双向去重。凭据按桌面账号隔离。 | 核对真实工作区访问范围、私有项目、项目分页和状态类型。使用真实导出核对链接完整性与改名后的工作项链接。 [Linear 项目筛选](https://linear.app/developers/filtering) [Linear 分页](https://linear.app/developers/pagination) |
| 设置 → 外部应用集成 → 协作工具 → Slack → 空间消息分拣 | 也可从空间分拣台设置进入。本地 HTTP 验证原始请求签名、URL challenge、工作区与频道隔离、过滤机器人、去重和停用。接受的人类消息只创建待分拣任务。 | 通过真实 Slack 应用和公开 HTTPS 团队服务配置事件订阅，验证正确频道收到请求、错误频道不会创建任务、重试不会重复。 [Slack 请求签名](https://api.slack.com/authentication/verifying-requests-from-slack) [Slack 消息事件](https://docs.slack.dev/reference/events/message/) |
| 设置 → 通知 → Slack | 桌面测试替身验证本机账号的 Webhook 配置、选定事件自动投递、测试发送、去重、隐私摘要和错误处理。 | 使用获授权的 Slack Incoming Webhook 验证真实频道投递、服务拒绝与限流。仅发送事件类别和数量。 [Slack Incoming Webhook](https://api.slack.com/messaging/webhooks) |
| 设置 → 通知 → 桌面端 | 桌面测试替身验证后台推送、手动测试、事件筛选和点击打开当前收件箱。 | 在已注册通知的 Windows 设备上核对系统实际显示、勿扰行为和点击。 [Electron 通知与 Windows 注册条件](https://www.electronjs.org/docs/latest/tutorial/notifications) |
| 设置 → 网络代理 | Windows 客户端经本机 HTTP CONNECT 代理访问 GitHub 公共 API。确认 Notion 检测发起代理隧道、本机回环服务保持直连、保存后重启恢复。 | 用部署现场的系统 PAC、HTTPS 或 SOCKS5 代理核对认证方式与各目标站可达性。Codex、独立连接器进程、团队服务及浏览器使用各自的网络配置。 [Electron Session.setProxy](https://www.electronjs.org/docs/latest/api/session#sessetproxyconfig) |
| 空间设置 → 分拣台 → Webhook 任务入口 | 本地 HTTP 覆盖签名篡改、过期、重复、密钥轮换和空间停用。 | 以真实发送端和公开 HTTPS 地址验证反向代理保留原始请求体、时间误差、网络重试、签名密钥轮换。 |
| 空间 → Agent 自动化 → Webhook 接收地址 | 真实回环 HTTP 验证签名、范围检查、并发重试、重启去重、轮换、暂停和队列上限。远程守护进程协议实测领取、续租和完成。 | 使用实际发送端与公开 HTTPS 团队服务，核对网关保留原始请求体及签名头、时钟偏差、限流、密钥轮换和离线机器恢复。 |
| 设置 → 成员 → 邀请成员 → 通过邮件发送邀请码 | 真实邮件适配器使用模拟响应验证成功、幂等重试和失败回退。发件服务接受请求后显示待收件人确认。 | 团队服务配置 `CREWMESH_RESEND_API_KEY` 与 `CREWMESH_INVITE_FROM`，用获授权的测试收件箱核对抵达、退信、链接或代码兑换及撤销。 [Resend 幂等键](https://resend.com/changelog/idempotency-keys) |
| 全部设置 → 通知 → 邮件 | 0.2.160 Windows 便携版和回环团队服务验证登记邮箱、验证码、按事件订阅、测试邮件和退出后自动投递。Resend HTTP 替身验证事件摘要、范围隔离和幂等重试。 | 团队服务配置 `CREWMESH_RESEND_API_KEY` 与 `CREWMESH_NOTIFICATION_FROM`，以授权测试收件箱确认验证码、测试邮件和摘要均可抵达，核对发件域、退信与垃圾邮件处理。 [Resend 邮件 API](https://resend.com/docs/api-reference/emails/send-email) |
| 设置 → 个人访问令牌 | 桌面验证创建、一次性显示、复制和撤销确认。本机团队 HTTP 与真实 CLI 验证只读令牌、单空间创建令牌、任务分页、拒绝越权、撤销、到期和请求重放。 | 通过实际部署的 HTTPS 团队服务核对反向代理、授权头、分页和到期。 |
| 普通会话 → 允许本次创建一个任务 | 真实 CLI 子进程调用本机单轮桥接。团队服务验证空间、操作者、轮次、创建与会话关联的原子事务，以及结束后拒绝。 | 使用已登录的真实 Codex，在现场沙箱和 shell 环境策略下验证 CLI 帮助、创建、活动展开与任务跳转。 |
| 设置 → 机器 → 连接机器、设备详情、配置 Codex CLI 路径 | 用真实回环团队服务与 CLI 验证一次性配对、可见性、心跳、重新配对和撤销。模拟 Codex 执行文件测试绝对路径与版本校验，浏览器验证列表、配置和导航。 | 使用第二台机器和实际部署的 HTTPS 服务验证连接稳定、经代理请求与断开后重连。通过现场安装的 Codex CLI 核对可用模型、登录状态和模型选择后的真实执行。 |
| 设置 → 机器 → 本机 → 本机 Agent | 团队数据层测试覆盖授权、批量原子性、旧记录、会话租约和自动化。桌面通过实际子进程协议替身验证运行停止、退出排队和重新绑定。 | 在同一实际部署团队连接两台已登录的桌面，使用真实 Codex 验证解绑对其他客户端的运行撤销和恢复。 |
| 设置 → 机器 → 已配对设备 → 远程 Agent 运行 | 真实 Windows 守护进程和回环团队服务验证无桌面时的派发、权限回读、输出回传和取消。HTTP 测试覆盖租约、轮换、归属、服务重启和请求幂等。Codex 执行使用本地协议替身。 | 使用实际团队 HTTPS 服务和两台 Windows 设备，核对目标用户的 Codex 登录、模型、真实沙箱、代理条件及桌面退出后的执行。 |
| Agent 设置 → 机器、Runtime 与工作目录 → Runtime；普通会话 | 本机配对守护进程和回环团队服务验证普通对话的派发和结果。Codex 执行使用协议替身。团队和桌面测试覆盖本机暂停、历史衔接、重复提交、取消、离线拒绝和重新绑定。 | 用两台 Windows 设备、实际团队 HTTPS 服务及目标机登录的 Codex，核对排队、多轮回答、断线和取消，以及结果在发起端的同步。 |
| 空间 → Agent 自动化 → 执行位置 → Agent 的远程机器 | 团队和机器 HTTP 测试验证独立设备领取手动、每日、任务状态及评论触发，覆盖事件跨重启、权限、运行撤销和结果通知。独立 Windows 守护进程配合 Codex 协议替身跑通评论触发及关联任务的结果。 | 用实际 HTTPS 团队服务和第二台登录 Codex 的 Windows 设备，核对关闭桌面后的长期运行、目标机离线再上线、网络抖动、系统时钟和结果通知。 |
| 设置 → 机器 → 本机 → CrewMesh CLI | Windows 用实际 DPAPI 和回环团队服务验证配对、重启沿用凭据、停止离线、撤销、日志和凭据读取失败。0.2.162 便携版从本机详情重启实进程并保留机器 ID，从详情及机器列表停止后给团队服务上报离线。桌面控制层用启动项替身验证保存、退出桌面时按偏好停止或保持运行，以及注册失败回滚。 | 实际注销并重新登录 Windows，核对当前用户启动项、后台窗口行为、配对凭据和 Windows 禁用后恢复。移动便携版目录后核对启动项修复。 [Electron 登录项 API](https://www.electronjs.org/docs/latest/api/app#appsetloginitemsettingssettings-macos-windows) |
| 设置 → 机器 → 本机 → 网络代理 | Windows 后台 CLI 实测 TLS 配对、经 HTTP CONNECT 心跳、损坏代理进入重试、保存可用代理恢复在线和正常下线。测试覆盖桌面设置迁移、当前用户系统代理结果的使用、回环绕过以及拒绝不受信任的证书。 | 使用实际 Windows 用户的 PAC 或 WPAD 配置和有权限的团队 HTTPS 服务，核对自动解析、绕过规则及企业证书链。使用现场无凭据代理测试连接。 [Windows 系统代理 API](https://learn.microsoft.com/en-us/dotnet/api/system.net.webrequest.getsystemwebproxy?view=netframework-4.8.1) |
| 设置 → 机器 → 本机 → 任务运行设置 | 真实本机团队存储配合运行替身验证并发、排队、取消、按会话停止、降低配额、目录冲突和自动化暂停。注入采样值验证内存和 CPU 门槛。 | 使用已登录的 Codex 验证多个独立目录中的实际并行推理，核对账号限流、进程取消以及真实负载下的排队恢复。 |
| 设置 → 机器 → 本机 → Codex 配置 | Windows 上用 `.cmd` 协议替身验证 ACP 会话启动、参数及环境变量注入、配置读取和模型查询。存储测试覆盖加密接口调用、保留或清除变量、安全快照及拒绝保留变量名。 | 在已登录且获授权的 Codex 安装上验证连接检测、不同模型对四种设置的支持，以及需要环境变量的自定义 Provider。 [Codex 命令行配置](https://github.com/openai/codex/blob/main/codex-rs/utils/cli/src/config_override.rs) |
| 图 609、610，设置 → 机器 → 此电脑 → GitHub Copilot；或 Agent 详情 → 查看 Copilot 设置 | 0.2.166 Windows 实测安装入口、程序路径、模型选择、批量参数和加密环境变量。官方 Copilot CLI 1.0.114 验证未登录反馈及原生会话创建、断开和重新连接。隔离协议替身验证流式回复、审批、Agent 覆盖、停止及跨桌面重启续接。 | 使用有 Copilot 权限的 GitHub 账号验证真实模型列表、组织模型策略、推理、审批和续接。 [Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli) |
| 设置 → 机器 → 本机 → 支持更多 Runtime → 添加自定义 Runtime | 0.2.161 Windows 使用独立的内置与自定义 CLI 进程，验证图标、搜协议、带空格的命令路径、保存错误、连接测试、默认切换、重启、编辑和删除。实际桌面发送流程验证两个程序各自启动、同程序续聊、跨程序按可见对话恢复。未登录的实际 Codex 0.169.1 已通过 App Server 配置读取。 | 使用已登录的实际 Codex App Server 兼容启动程序验证模型访问、真实推理、权限字段及会话恢复。 [Codex App Server](https://developers.openai.com/codex/app-server/) |
| 图 606、607，分身 → 选择 Runtime 机器 → Pi | 0.2.167 Windows 便携版使用内置 Pi SDK 1.5.2 和回环模型验证模型列表、默认值、分身保存、流式文本和跨应用重启续接。回归测试核对没有模型工具、外部扩展或命令型凭据执行。 | 使用真实提供商凭据核对支持的模型权限、流式回复和真实会话。OAuth 令牌过期后在 Pi 管理。 [Pi 模型配置](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/providers.md) |
| 图 371，空间技能 → 从 Runtime 导入 | 0.2.167 Windows 用独立目录导入四种本机来源。切换时清空旧选择，预览正文及支持文件后写入当前空间。 | 本地文件路径和复制已通过实测。Antigravity 运行时执行和权限隔离仍是实现缺口。 [Antigravity 技能位置](https://antigravity.google/docs/skills) |
| 空间 → Agents → Agent 详情 → 机器、Runtime 与工作目录 | 团队数据层与本机运行替身验证保存、普通编辑保留、本机身份和访问权限包含关系、Agent 配置优先、两类并发与过期请求。浏览器替身验证保存和行内控件。 | 使用已授权的实际 Codex 安装验证 Agent 独立 Provider、真实多进程额度和协作成员启动设置。 |
| 关于 CrewMesh → 检查更新 | Windows 桌面通过真实本机 HTTP 清单验证未配置、已有最新版、发现新版和格式错误。 | 发布版本清单和页面，在配置 `CREWMESH_UPDATE_FEED` 的桌面端验证真实 HTTPS 连接、版本和发布页面。 |
| 任务 → 召唤 Agent；小队 → 创建或指派任务 | Windows 桌面用 Codex App Server 替身验证 Agent 或小队指派、快捷指令、自动打开偏好、队长执行及手动交接。服务测试验证并发修订和私有可见性。 | 使用升级后的团队服务和已登录的 Codex，核对真实模型的执行、同设备任务目录及撤销权限后的处理和跨设备会话可见性。 |
| 任务 → 召唤 Agent → 远程 Agent | 团队与机器 HTTP 覆盖指派原子性、任务权限、设备离线、重试、任务归档和停止。独立 Windows 守护进程及 Codex 协议替身完成指派后返回结果，随后在同一任务里追问。主进程测试覆盖本机暂停与解绑后拒绝本机续跑。 | 使用实际团队 HTTPS 和已登录 Codex 的第二台 Windows 设备，验证真实任务内容、排队、断网恢复、取消和两端对话结果同步。 |
| 小队 → 任务运行设置 → 自动协作 | Windows 桌面使用 Codex App Server 替身验证同一任务会话内委派、队友回复、队长汇总及重启历史。服务测试覆盖停止、任务归档和权限撤回。 | 用已登录的真实 Codex 验证模型是否按要求委派与汇总，在配置 MCP 的设备上核对队友和汇总线程的工具限制和只读权限。 |
| 小队 → 成员；会话 → 邀请小队成员 | Windows 桌面与两个本地测试账号验证成员添加、搜索、移除和定向邀请。服务测试验证接受前后的会话访问、私有 Agent 的使用权限及角色降级后移除小队权限。 | 用两台客户端连接已升级的团队服务，核对成员改动、收件箱邀请和会话权限的同步。 |
| 空间技能 → 本地上传或从 Runtime 导入；Agents → 技能绑定 → 新会话 | Windows 便携版验证文件上传、技能绑定和重开。实际 Codex 安装验证隔离技能发现及导入。通过本地 App Server 协议替身验证技能指令、运行中、回复、环境准备和进程重启后的记录。 | 使用独立授权的 Codex 测试配置核对模型对技能指令的实际响应、权限、共享工作目录及停止行为。 |
| 空间 → Agents → 分身 → 指令及技能 | Windows 验证创建、覆盖、恢复和只读技能。替身 App Server 确认原 Agent 变更绑定后，同一产品会话的下一轮使用新技能正文。服务测试覆盖同空间角色和归档。 | 在真实 Codex 登录环境中核对模型遵循已继承技能的行为。 |
| 空间 → Agents → 分身 → 工具与 MCP、Git 仓库与设置 | 本机验证连接、仓库覆盖与恢复，以及新会话读取更换后的仓库。团队测试验证原 Agent 授权变更会终止基于该授权的运行。 | 使用获准的真实 MCP 服务验证连接重载和撤权后的请求结果，并使用真实 Codex 核对有工具调用的场景。 |
| 空间 → Agents → 创建 Agent 或 Git 仓库与设置 | 使用真实 Git 验证本机和经证书校验的回环 HTTPS 克隆、独立工作目录、作者和联名提交、源仓库保持原样。缓存测试覆盖按账号和组织隔离、已撤权拒绝、过期清理和已有检出的独立性。 | 用部署环境的公开 HTTPS 仓库及企业证书链核对可达性。使用真实 Codex 验证编辑和提交行为。 |
| 设置 → 外部应用集成 → GitHub → 个人 GitHub 账号；Agent → GitHub 仓库 | Windows 用模拟 REST 验证连接、仓库选择、持久化、移除和账号隔离。真实 Git 回环 TLS 验证发送仓库范围认证、拒绝重定向及凭据不写入仓库配置。 | 用获授权的真实 GitHub 测试账号和私有仓库核对令牌权限、组织审批及实际克隆。 [GitHub HTTPS 认证](https://docs.github.com/en/get-started/git-basics/about-remote-repositories#cloning-with-https-urls) |
| 设置 → 外部应用集成 → GitHub → Webhook；任务详情 → GitHub 代码关联 | 回环 HTTP 验证签名、轮换、仓库与空间隔离、匹配任务编号、重复投递及 PR 状态。 | 通过获授权的 GitHub 组织或仓库实际投递 `ping`、`pull_request` 和 `push`，核对公网 HTTPS、反向代理原始字节和密钥轮换。当前接收上限 5 MiB。 [创建 GitHub Webhook](https://docs.github.com/en/webhooks/using-webhooks/creating-webhooks) [验证 GitHub Webhook 签名](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) |
| 设置 → 外部应用集成 → GitHub → 同步 Issue 数据、Issue 回链、Pull Request 回链 | 用真实本机团队 HTTP、签名通知及可注入的 GitHub API 验证仓库验证、历史分页、字段级并行更新、重启重试、公开仓库写入控制和回链。浏览器用模拟桌面接口检查设置。 | 使用获授权的 GitHub App 和测试仓库核对安装、API 权限、真实 `issues` 通知、写回和评论；从实际评论链接启动便携版并验证授权与无权限场景。 [GitHub App 安装令牌](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app) [GitHub REST Issue 评论](https://docs.github.com/en/rest/issues/comments#create-an-issue-comment) |
| 设置 → 外部应用集成 → GitHub → 个人 GitHub 授权和同步链路 | 在本机 HTTP 与模拟 GitHub API 验证账户隔离、授权取消、加密续期、个人署名、撤销时停止待处理操作、签名处理人映射和保留额外处理人。浏览器检查设备码、错误重试和已连接界面。 | 在已启用 Device Flow 的真实 App 和获准测试仓库中验证开始、授权、续期、撤销、GitHub 署名、无写权限处理，以及 `assigned`／`unassigned` 投递。 [GitHub App 的用户授权](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app) [Issue 处理人 API](https://docs.github.com/en/rest/issues/assignees) |
| 空间 → 技能 → 连接器 → 添加连接器 → Notion | Windows 桌面使用模拟官方搜索响应验证检测、令牌占位和 Agent 绑定。打包版 Electron 的 Node 模式运行了内嵌 MCP 桥并验证工具、搜索动作及写工具拒绝。 | 用只读内部集成和已共享的真实页面核对搜索、分页、页面和块读取，确认 Codex 通过 stdio 调用。 [Notion 搜索接口](https://developers.notion.com/reference/post-search) [内容块接口](https://developers.notion.com/reference/get-block-children) |
| 空间任务 → 让 Agent 起草 | Windows 桌面通过实际 IPC 和本地 App Server 协议替身完成生成、审核与自动创建。服务测试覆盖失效权限、属性变化和结构无效的结果。 | 使用已登录的本机 Codex 核对真实模型目录、图片内容理解、生成结果的结构化率和执行中停止。 |

### 通用 Webhook 约定

向分拣台界面给出的 URL 发 `POST`，内容为 UTF-8 `application/json`，请求体包含 `title` 和可选的 `description`。设置 `X-CrewMesh-Timestamp` 为 Unix 秒数、`X-CrewMesh-Delivery` 为投递标识。签名头 `X-CrewMesh-Signature` 的值为 `sha256=` 加十六进制 HMAC-SHA256，以事件签名密钥签署原始字节内容 `timestamp.delivery.rawBody`。同一投递标识成功处理后，重试返回重复标记。密钥只在启用或轮换时显示。

自动化规则的 Webhook 地址使用同一签名格式。请求体上限为 4 KiB，接收空对象或包含同空间 `taskId` 的对象。成功排队返回 HTTP 202，重复投递返回 HTTP 200 和 `duplicate: true`。重试复用原投递标识和请求体。去重保留七天。规则或触发器暂停时不会接受新事件。

### 任务 API 约定

在「设置 → 个人访问令牌」中选择空间并复制请求地址。请求用 `Authorization: Bearer <令牌>`。`GET /api/tasks` 返回 `tasks` 和 `nextCursor`，将游标作为下一页的 `after` 参数。`GET /api/cli/spaces` 返回令牌可访问的空间及任务类型、状态。`POST /api/tasks` 要求单空间创建令牌，接收 `organizationId`、`spaceId`、`title` 和可选的 `description`、`type`、`status`、`requestId`。相同请求编号在有效期内复用原任务，最长 24 小时。每次请求按当前组织和空间权限校验。

## 仍待实现

- 移动端、网页、飞书、钉钉、Lark 和个人动态邮件渠道。Slack 自动授权安装、消息回复和通用通知路由仍待实现。
- Jira 与 Linear 的持续增量同步、回写和冲突解决。目前两者支持按需导入。GitHub Issue 同步与回链已实现，见上表的真实环境验收项。
- 守护进程独立自动更新、远程工作目录与仓库修改、远程附件、远程小队执行和其他 Runtime 适配。ACP 协议配置及 ACP 会话导出已退出验收范围。
- 各设备之间同步本机私有技能库及其绑定。空间共享技能包的跨设备执行见上表。
- GitHub.com 之外的私有 Git 托管账户授权、团队设备间的仓库与作者默认配置同步。

联调记录应注明版本、授权范围、预期和观察结果，并覆盖成功、失效和撤销场景。链接或截图中保留脱敏证据。

# 小助手界面验收

Runtime 操作参考附件图二至图五。Electron 视口 1280 × 850，设备像素比为 1。截图 `crewmesh-runtime-selector.png`、`crewmesh-runtime-workspace.png`、`crewmesh-runtime-models.png`、`crewmesh-runtime-permissions.png` 核对了本机 Runtime 状态、默认目录与覆盖选项、实时模型列表和权限入口。实际使用本机 Codex 验证了直接发送、后端工作目录自动分配、模型默认值、原生续聊和旧记录迁移。

首页导航参考 `codex-clipboard-d5c2c311-9207-4aed-8f0f-676a3aa4f6f5.png` 和 `codex-clipboard-7ab84439-427a-4961-bc0c-e9e1b8457b50.png` 的局部裁切。`comparison-home-navigation.png` 放在一起核对入口顺序、选中状态、新建与收起按钮、图标、文字和间距。`crewmesh-home-navigation.png` 及 `crewmesh-tasks-placeholder.png` 的 Electron 视口为 1280 × 850，`crewmesh-navigation-compact.png` 为 740 × 570，设备像素比均为 1，截图使用测试会话。

- 已验证四个主入口、首页各子入口、空白页面、会话展开和更多、搜索回到历史会话、新建会话、侧栏收起和紧凑窗口。切回小助手时保留了草稿。左栏底部的本机运行时卡片已删除。

分界线参考附件 `codex-clipboard-5054499e-2164-4d0a-b88f-bb58d79eaf83.png`，原图为 16 × 852 像素。Electron 实拍 `crewmesh-lucide-expanded.png` 和 `crewmesh-lucide-collapsed.png` 的视口与像素尺寸为 1280 × 850，紧凑窗口 `crewmesh-lucide-compact.png` 为 740 × 570，设备像素比均为 1。展开态使用足够多的测试会话让侧栏出现滚动条。

- `comparison-lucide-divider.png` 将参考图与新版的交界局部等比例放大对比。分界线为 1 像素 `#e2e2e2`，滚动条滑块为 6 像素宽、`#e9e9e9`，两者之间有 2 像素的侧栏底色。新版去掉了中段常驻握柄，并将分界线的透明命中区移向白色主区，避开滚动条。
- 在整窗和紧凑视图检查了图标与文字、留白及输入区对齐。顶栏、导航、会话、设置和输入区所用 SVG 均为 `lucide-react` 组件，展开与收起采用 Lucide 各自的侧栏图标。
- 验证了侧栏滚动、分界线拖宽和拖窄、到阈值收起、键盘调整和取消、动画状态与减少动效偏好。紧凑窗口的发送按钮完整可见。
- 收起态见 `crewmesh-collapsed-without-divider.png`。Electron 实测侧栏到达阈值时立即结束拖动并移除分界线，反向移动和新一轮左缘拖动均保持收起。顶部开关恢复上次宽度，键盘收起时焦点转到该开关。
- Electron 渲染期间未采集到异常，本机 Codex 状态正常。

截图和对照图保存在本次任务的可视化目录中。没有发现阻塞项。

final result: passed

## 0.2.6 任务筛选与相关工作流

参考图在逐图索引中使用原编号。桌面截图使用本机测试数据，视口为 1442×901 和 740×570。

1. 图 129–131。旧版筛选集中在一列原生下拉框，选完后缺少常驻条件。新版按类别查找和勾选，显示选项计数并把生效条件放在列表上方。已验证键盘打开、组合筛选、移除和清空，以及窄窗面板边界与内侧间距。截图见 `output/playwright/task-filters/`。
2. 图 348–351。保存组合条件后，从空间视图重新打开，任务列表恢复相同筛选。添加标签并更新视图后核对了持久化。截图见 `output/playwright/task-filters/350-saved-filters-reopened.png` 和 `351-saved-label-filter-updated.png`。
3. 图 115。处理人列表分组展示成员和 Agent。已验证搜索、方向键、回车保存、Escape、空搜索保留当前处理人及窄窗边界。截图见 `output/playwright/assignee-distribution/115-assignee-compact.png` 和 `output/playwright/feature-verification/115-assignee-no-unintended-change.png`。
4. 图 334–335。目录菜单展开时跨过列表容器边界，上传预览中的文件路径可换行。已从文档节点导入实际测试文件夹，确认上级文档、子目录和文件可打开。截图见 `output/playwright/feature-verification/`。
5. 图 65、483–485。实测保存自动化的任务筛选，确认规则保存所选条件。专项标签和迭代分组均只展示匹配任务，并可返回全部。截图见 `output/playwright/feature-verification/65-automation-task-filter.png` 和 `output/playwright/assignee-distribution/`。

这些检查覆盖所列窗口、键盘操作与测试数据。真实服务与更广的辅助技术兼容性仍需相应环境验证。图 132、134、135、138 的显示设置仍有分组、排序、属性列和甘特时间尺度待核查或补齐。

## 0.2.7 任务显示设置

基线取自 0.2.6 Windows 程序，使用 1442×901 测试窗口。新版本补验同尺寸和 740×570。截图在 `output/playwright/task-display/`、`output/playwright/table/` 和 `output/playwright/gantt/`。

1. 图 132。显示设置的常用项位于上部，属性开关按固定顺序排列，窄窗保留独立滚动和底部操作。已实测列、行分组，空行与空列，过滤已完成任务和子任务，及保存后恢复显示设置。
2. 图 132。手动模式通过键盘上移任务，再拖到不同状态列。校对了任务实际顺序和属性变更。选择处理人分组中的新建入口时，任务表单带入同一处理人。
3. 图 134。任务名和可选编号随横向滚动固定。实测列隐显、列头排序、选择及打开任务。管理员设置空间默认后，离开再进入任务页恢复布局与属性。
4. 图 135 和 138。空排期时保留尺度和日期操作。使用跨月、跨年和多年任务验证日期定位、日周月、显示已完成、任务跳转与保存视图后恢复尺度。窄窗下时间轴独立滚动。

验证范围为上述视口、测试任务与键盘操作。逐图核查的其余布局和辅助技术场景继续保留原状态。

## 0.2.8 任务创建与 ReUI 控件

截图与测试记录在 `output/playwright/reui-task-draft/`。常规窗口为 1380×880，窄窗为 740×570。使用独立本机账号及 Codex App Server 协议替身。

- 图 707–715。验证类型管理、类型和需求在两种模式间保留、指派成员及 Agent、在空间内创建所缺 Agent、选择专项和用键盘搜索迭代。确认审核创建后属性确实写入任务。
- 图 716–723。验证生成状态、审核及直接创建、查看运行环境、打开任务、查看绑定的会话、返回看板及从看板回到任务详情。
- 验证下拉框键盘打开、确认后回焦，日历点选日期后提交实际任务，嵌套筛选及显示菜单可逐层按 Escape 关闭。组织、账号、运行时、目录、权限、模型、附件和快捷回复八个菜单的边界及回焦通过窄窗检查。
- 图 706 的选择范围为本机 Codex。图 719 的任务保留生成会话关联。真实模型、图片理解及模型生成的活动记录见联调清单。

## 0.2.9 市场、技能、专项与通知

- 图 07、08、110、123、439、443、444、446。实测市场排序及类别入口、安装后按添加者筛选、Agent 搜索结果全选与回查绑定。证据位于 `output/playwright/market-skills/`。
- 图 369。实测专项选择器的搜索与空状态、添加目标空间、关联该空间任务及回到目标任务。证据位于 `output/playwright/epic-cross-space/`。
- 图 90。实测九个设置入口、收件箱计数、桌面和 Slack 的测试通知与新事件去重、点击打开收件箱、重启恢复、740×570 设置对话框。系统及 Slack 响应由测试替身提供。证据位于 `output/playwright/notifications/`。
- 0.2.9 打包版另在当前 Windows 请求了一次原生桌面测试通知，Electron 收到 `show` 事件。不同安装位置、系统勿扰和原生点击仍需要在实际使用环境验收。

## 0.2.10 技能导入、连接器、快捷键和设置向导

- 图 107、122。验证了无效 URL、公开来源解析、预览编辑、底部保存按钮、来源持久化和 Agent 明确保存后才完成绑定。证据在 `output/playwright/skill-url/`。
- 图 111–113。验证技能与连接器在同一空间切换、通过导航历史返回、打开目录、搜索并进入 Notion 详情、检测与绑定、返回目录时保留搜索，以及实际打包程序 Node 模式下的只读工具。Notion HTTP 响应使用替身。证据在 `output/playwright/notion-connector/`。
- 图 88、89。验证了积分更新、待办跳转、录制与冲突反馈、查找焦点、会话及评论发送、跨空间移动，以及 740×570 重启后设置。证据在 `output/playwright/shortcuts-and-guide/`。

## 0.2.11 工作台外观、代理和技能文件树

- 图 87。切换五种主题模式，验证系统配色变化实时应用。选择翠绿强调色和紧凑密度，重启恢复，设置导航行高从 28px 变为 26px。检查深海蓝 Agent 目录和 740×570 偏好设置。证据在 `output/playwright/appearance-and-proxy/`。
- 图 93。打开登录前与设置内入口，验证拒绝含凭据地址、候选测试隔离、实际 HTTP CONNECT 至 GitHub、Notion 检测走代理、回环团队服务直连及重启恢复。证据在 `output/playwright/appearance-and-proxy/`。
- 图 107、125。预览并安装市场的代码审查技能，回查支持文件。用真实 Skills.sh 76 文件快照核对预览、保存、编辑主文件后支持文件保留；验证 ZIP 的文本和二进制、旧单文件技能及 520×570 保存按钮。证据在 `output/playwright/skill-files-qa/`。
- 图 122。Windows 打包版从 Agent 详情导入真实 Skills.sh 多文件技能和 ZIP，验证预览支持文件、保存技能后绑定仍为草稿，保存 Agent 后才持久化。

## 0.2.12 任务会话、个人访问令牌与更新检查

- 图 87、116–119、724–726。使用 Windows 桌面与 Codex App Server 替身验证空状态、同空间创建 Agent、指派并执行、新开会话首次发送、快捷指令增改删与执行、两个开关独立变更与重启恢复。关闭自动打开后仍可从任务对话记录打开执行结果。
- 图 91。验证设置独立入口、创建与复制、关闭后密钥不可回看、撤销确认和取消。复制由隔离 Electron 进程的剪贴板替身接收。
- 图 94。通过本机 HTTP 清单验证未配置、已是最新版、发现新版及格式错误，未打开外部发布页。
- 740×570 验证搜索与账号控件无重叠、任务菜单边界、偏好开关与令牌布局。截图在 `output/playwright/task-conversation-and-settings/`。

## 0.2.13 小队指派、任务与交接

- 图 18、19、52–54。核查共享与私有空状态、Agent 成员与队长、小队指令、空间 Agents 中的小队入口，以及同任务共享本机目录设置。
- 图 87、115、116、724。验证只更新处理人与指派并执行两条路径、自动打开偏好、正确队长、执行会话和原任务持久化。
- 图 342–347。验证同空间任务搜索与链接、完整创建表单、创建并执行、任务旁会话、手动交接、前后环节与上下文、状态标记和窄窗边界。截图在 `output/playwright/crew-task-assignment/`。

## Agent 模板预览与导入

- 在 1440×889 的 Electron 视口打开真实的 `dr eggbot` 模板，并与图一并排比较。核对头像、标题、简介、标签、逐行技能和右下主按钮。模板数据采用市场当前的头像和文案，滚动区域沿用 CrewMesh 隐藏滚动条的样式。
- 验证技能行没有详情入口，Agent 指令紧随列表。导入沿用相同布局，创建按钮正确关联表单，滚动时页脚保持固定。实测 Escape 从导入返回预览，再按一次关闭。检查了 740×570 的导入弹窗，并从已导入 Agent 的设置中确认模板更新入口。验收未向工作区写入 Agent。
- 在对照中发现关闭按钮自动获得焦点，导致静态画面出现蓝色焦点框。改为对话框打开时先聚焦标题，复验截图。证据在 `output/playwright/agent-template-layout/`。

final result: passed

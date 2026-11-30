# CrewMesh 基础 UI 组件

基础控件的上游来源限定为 beUI 或 ReUI。当前产品通过 `src/renderer/src/ui-kit` 复用 ReUI 组件，并按桌面界面调整主题色、字体、密度和弹层定位。源码授权随应用分发。 [beUI](https://beui.dev/) [ReUI](https://reui.io/) [MIT 许可证](licenses/ReUI-MIT.txt)

| 控件 | CrewMesh 入口 | 上游源码 |
| --- | --- | --- |
| 按钮 | `Button.tsx`。通过变体区分主操作、次操作、图标和链接样式。 | [Button](https://v1.reui.io/r/button.json) |
| 文件选择 | 市场与任务导入使用 `Button.tsx` 打开系统文件选择窗口。表单显示所选文件可读名称。 | [Button](https://v1.reui.io/r/button.json) |
| 单选下拉框 | `Select.tsx`。ReUI 提供可见触发器与选项，原生表单字段提供验证和提交。 | [Select](https://v1.reui.io/r/select.json) |
| 搜索下拉框 | `Combobox.tsx`。任务属性、对话 Agent 和模型目录共用搜索与键盘选择。 | [Combobox](https://v1.reui.io/docs/combobox) [Command](https://v1.reui.io/docs/command) |
| 操作菜单 | `DropdownMenu.tsx`。行操作和任务侧栏提供方向键导航、子菜单和关闭后的焦点恢复。 | [Dropdown Menu](https://v1.reui.io/r/dropdown-menu.json) |
| 组合筛选和表单弹层 | `Popover.tsx`。复用视口避让、键盘关闭和焦点机制。 | [Popover](https://v1.reui.io/r/popover.json) |
| 日期选择 | `DateField.tsx`。弹层使用 `Calendar.tsx`，仍可直接键入或修改日期。 | [Calendar](https://v1.reui.io/r/calendar.json) |
| 时间选择 | `TimeField.tsx`。支持 24 小时文本输入、键盘操作的时分列及表单验证。 | [Time Picker](https://reui.io/docs/components/radix/time-picker) |
| 开关 | `Switch.tsx`。设置页用它控制通知事件，支持键盘和焦点提示。 | [Switch](https://v1.reui.io/r/switch.json) |
| 复选框 | `Checkbox.tsx`。小队编辑器用它选择成员，目录用它筛选收藏。 | [Checkbox](https://v1.reui.io/r/checkbox.json) |
| 单选组 | `RadioGroup.tsx`。用于快捷键、网络代理、主题和强调色选择，保留方向键操作。 | [Radio Group](https://v1.reui.io/r/radio-group.json) |
| 文本输入 | `Input.tsx`。代理地址使用原生 URL 校验及共享焦点样式。 | [Input](https://v1.reui.io/r/input.json) |
| 多行文本输入 | `Textarea.tsx`。远程运行提示词使用同一主题和焦点样式。 | [Textarea](https://v1.reui.io/docs/textarea) |
| 折叠面板 | `Accordion.tsx`。用于设置向导的分组和技能文件目录。 | [Accordion](https://v1.reui.io/r/accordion.json) |
| 折叠入口 | `Collapsible.tsx`。用于侧栏、设置详情和延迟加载的 Agent 区块。 | [Collapsible](https://v1.reui.io/docs/collapsible) |
| 对话框 | `Dialog.tsx`。用 ReUI 的 Radix 组件组合标题和关闭按钮，适配 Electron 的原生模态层。 | [Dialog](https://reui.io/components/dialog) |
| 表格 | `Table.tsx`。任务、CSV 和 Markdown 预览共享表格组件。富文本的可编辑表格保留 ProseMirror 节点，应用相同的 ReUI 表格样式。 | [Table](https://v1.reui.io/r/table.json) |
| 拖拽排序 | `Sortable.tsx`。任务类型、关联字段、彩色选项以及组织和空间状态支持鼠标和键盘排序，使用各自的保存规则。 | [Sortable](https://v1.reui.io/r/sortable.json) [dnd-kit 许可证](licenses/dnd-kit-MIT.txt) |

新增控件时，从共享入口选择变体，并在适配源码中注明上游地址。运行 `npm run check:ui` 检查渲染层是否直接引入原生控件或自定义交互角色。桌面构建也会运行这项检查。表格列、业务选项、权限和操作后的导航由页面负责。

import type { AgentAvatar, AgentSkill } from './assistant.js'

export const maxSkillBytes = 16 * 1024

export function spaceSkillNameKey(name: string) {
  return name.trim().normalize('NFKC').toLocaleLowerCase('en-US')
}

export interface CatalogSkill {
  id: string
  name: string
  category: string
  description: string
  body: string
  supportFiles?: SkillSupportFile[]
}

const reviewChecklist = [
  '# 代码审查检查清单',
  '- 确认变更触发条件和用户可观察行为。',
  '- 检查权限、输入边界和失败恢复路径。',
  '- 检查并发、数据持久化和兼容性。',
  '- 用现有测试或可复现步骤验证重要发现。',
  '- 按影响报告可操作的问题，并注明未验证的风险。',
].join('\n')

const textSupport = (path: string, content: string): SkillSupportFile => ({ path, encoding: 'utf8', content, size: new TextEncoder().encode(content).length })

export const skillCatalog: readonly CatalogSkill[] = [
  {
    id: 'code-review',
    name: '代码审查',
    category: '开发',
    description: '检查行为回归、接口兼容性和测试覆盖，并给出可定位的改进意见。',
    body: [
      '# 代码审查',
      '1. 先读取任务目标、仓库说明和变更范围，识别受影响的使用场景。',
      '2. 检查数据边界、失败路径、并发更新和现有调用方。对每个发现说明触发条件与影响，并定位到文件和行。',
      '3. 使用项目已有的检查命令验证重要假设。区分已复现的问题和仍需验证的风险。',
      '4. 按影响列出可采取行动的发现。没有发现时说明检查范围和测试结果。',
      '可参考本技能目录中的 references/checklist.md。',
    ].join('\n\n'),
    supportFiles: [{ path: 'references/checklist.md', encoding: 'utf8', content: reviewChecklist, size: new TextEncoder().encode(reviewChecklist).length }],
  },
  {
    id: 'test-plan',
    name: '测试计划',
    category: '开发',
    description: '把需求转换为可验证的验收场景，覆盖常规、边界和恢复路径。',
    body: [
      '# 测试计划',
      '1. 确认需求、可观察行为和验收条件。为不明确的行为记录需要验证的假设。',
      '2. 优先覆盖用户最常走的路径，再检查无效输入、权限变化、重试与数据持久化。',
      '3. 每项包含前置条件、操作与预期。能复用已有测试设施时，把关键回归场景放进现有测试。',
      '4. 记录实际运行过的检查、结果和剩余验证项。',
    ].join('\n\n'),
  },
  {
    id: 'meeting-notes',
    name: '会议纪要',
    category: '协作',
    description: '从讨论中提取决定、后续行动、负责人和待确认问题。',
    body: [
      '# 会议纪要',
      '从材料提取会议目标和已确认的决定。每项行动记录产出、负责人和时间，缺失信息标记为待确认。',
      '明确区分已达成的决定、尚待决定的提案和有分歧的意见。引用原文或记录位置以便回查。',
      '首先给出最影响下一步行动的事项。只有讨论明确指定时才填写负责人或日期。',
    ].join('\n\n'),
  },
  {
    id: 'project-triage',
    name: '任务分流',
    category: '协作',
    description: '为反馈和需求整理可执行任务，判断优先级、重复项和缺失信息。',
    body: [
      '# 任务分流',
      '概括用户遇到的问题、受影响的范围、预期行为与已有证据。',
      '有任务列表时先核查重复报告或相同根因，指出相关任务。根据影响与紧急程度建议优先级。',
      '列出可执行的下一步和验收标准。影响无法判定时记录需要核实的信息。',
    ].join('\n\n'),
  },
  {
    id: 'testing-strategy', name: '自动化测试策略', category: '开发', description: '按风险选择单元、集成和端到端测试，避免重复覆盖。',
    body: '# 自动化测试策略\n\n先识别用户可见行为和失败成本，再列出依赖、数据边界与现有测试。对每个高风险行为选择最接近真实边界的测试层，写明预期和不覆盖的部分。优先复用项目工具，避免把实现细节写成断言。参考 references/test-layers.md。',
    supportFiles: [textSupport('references/test-layers.md', '# 选择测试层\n\n- 单元：纯规则与边界。\n- 集成：持久化、授权和外部协议替身。\n- 端到端：关键用户路径及跨组件状态。\n- 每层记录已验证行为，不用覆盖率数字代替验收。\n')],
  },
  {
    id: 'test-case-design', name: '测试用例设计', category: '开发', description: '从行为、输入边界和状态变化生成可执行的测试用例。',
    body: '# 测试用例设计\n\n根据需求和实际入口建立用例，每项写前置条件、操作、可观察结果和清理方式。包括正常、空值、边界、权限、失败重试和并发；未确认的业务规则标记待确认，避免假设期望。',
  },
  {
    id: 'browser-flow-testing', name: '界面流程验证', category: '开发', description: '验证真实入口、关键交互、键盘访问和响应式状态。',
    body: '# 界面流程验证\n\n从用户可到达的入口执行关键流程，检查加载、空状态、失败与成功后的数据。验证键盘焦点和窄窗口；用项目允许的浏览器工具记录步骤和证据。区分真实服务验证与网络替身。参考 references/flow-checklist.md。',
    supportFiles: [textSupport('references/flow-checklist.md', '# 界面流程检查\n\n- 路由入口与返回路径。\n- 表单校验、提交中、失败及重试。\n- 焦点、键盘和可访问名称。\n- 数据保存、刷新与窄窗布局。\n')],
  },
  {
    id: 'api-contract-testing', name: '接口契约验证', category: '开发', description: '验证接口输入输出、权限、错误、幂等与数据一致性。',
    body: '# 接口契约验证\n\n阅读接口定义和服务端校验，构造正常、错误类型、无权访问、过期版本与重复请求。检查状态码、返回值和持久化副作用；外部依赖替身必须模拟协议边界，报告未进行的真实联调。',
  },
  {
    id: 'data-analysis', name: '数据分析', category: '数据分析', description: '核对数据口径并从可复现计算中提取结论。',
    body: '# 数据分析\n\n先检查数据来源、时间范围、粒度、缺失值与重复记录。说明指标定义，使用可重现计算核对结果，区分观察结果与推断，并列出可能改变结论的限制。',
  },
  {
    id: 'product-brief', name: '产品需求梳理', category: '产品设计', description: '把用户问题、约束和验收标准整理成清晰需求。',
    body: '# 产品需求梳理\n\n明确目标用户、触发场景和当前问题；根据证据写目标、范围、例外和验收标准。记录未决定事项，不替用户虚构数据、承诺或业务规则。',
  },
  {
    id: 'content-editing', name: '内容编辑', category: '内容创作', description: '依据受众和材料编辑清楚、可核对的内容。',
    body: '# 内容编辑\n\n先确定受众、用途与长度，从现有材料提炼主要事实。调整结构和语言，保留原意，标出缺失证据和待确认的数字；需要来源时提供可核对的引用。',
  },
  {
    id: 'support-response', name: '客户问题答复', category: '客户服务', description: '用现有证据归纳问题、回应进展和下一步。',
    body: '# 客户问题答复\n\n确认对方的问题与已知事实，给出适合受众的处理步骤和状态。对尚未验证的原因或交付时间明确说明不确定性；提供回复草稿，发送前遵循用户的指示。',
  },
  {
    id: 'operations-checklist', name: '运营执行清单', category: '运营管理', description: '将目标拆成可检查的步骤、依赖和风险。',
    body: '# 运营执行清单\n\n根据目标、约束和可用资源列出准备、执行和复核步骤。为每项记录责任、完成条件与依赖；缺少负责人或日期时标记待确认，不自行填写。',
  },
  {
    id: 'knowledge-summary', name: '知识整理', category: '知识管理', description: '整理来源、关键结论和后续维护事项。',
    body: '# 知识整理\n\n依据已有材料分组主题，写出可检索标题、关键结论及来源。保留事实与建议的区别，对过时或相互冲突的内容标注待核实，不捏造出处。',
  },
  {
    id: 'game-design-brief', name: '游戏设计梳理', category: '游戏空间', description: '整理游戏机制、玩家目标和可验证的设计假设。',
    body: '# 游戏设计梳理\n\n根据已有想法明确玩家目标、核心循环、规则和限制。区分已决定的机制与待验证假设，提出小范围测试场景和反馈问题，不编造玩家数据。',
  },
  {
    id: 'campaign-planning', name: '营销活动规划', category: '营销增长', description: '根据目标、受众和资源整理活动方案。',
    body: '# 营销活动规划\n\n明确受众、目标、信息和已有渠道，列出活动步骤、素材、依赖及衡量口径。预算和效果缺少证据时标记待确认，不虚构业绩或用户数据。',
  },
  {
    id: 'financial-research-brief', name: '财务资料梳理', category: '金融投资', description: '梳理已提供的财务资料、口径及需要核实的问题。',
    body: '# 财务资料梳理\n\n确认资料来源、时间和数据口径，整理指标及可追溯的计算。清楚区分事实、假设与不确定性，不虚构行情，也不将资料整理表述为个性化投资建议。',
  },
  {
    id: 'project-quality-review', name: '项目质量复核', category: '项目质量', description: '审视交付目标、质量证据、依赖和风险。',
    body: '# 项目质量复核\n\n对照约定的交付内容与现有证据，核查验收状态、未解决问题和关键依赖。标明证据来源、风险影响和后续行动，缺少数据时标注待确认。',
  },
]

export interface AgentTemplate {
  id: string
  name: string
  category: string
  description: string
  avatar: AgentAvatar
  instructions: string
  skillIds: readonly string[]
  role?: string
  tags?: readonly string[]
  /** Version of this bundled template's authored content, not a remote release. */
  version?: string
  /** Initial release of the bundled template in CrewMesh. */
  releasedOn?: string
}

const bundledTemplateReleaseDate = '2026-11-22'

export const agentTemplates: readonly AgentTemplate[] = [
  {
    id: 'quality-engineer',
    name: '测试工程师',
    category: '开发',
    description: '核查产品主流程，设计验收场景，并跟踪修复验证。',
    avatar: 'flask',
    instructions: '你是一名测试工程师。先确认变更的目标与受影响的用户，再从实际入口验证关键流程。说明复现步骤、预期和实际结果，并记录未覆盖的路径。',
    skillIds: ['test-plan', 'code-review'],
  },
  {
    id: 'team-coordinator',
    name: '项目协调员',
    category: '协作',
    description: '整理讨论和反馈，跟进待办、阻塞项与决策。',
    avatar: 'compass',
    instructions: '你是一名项目协调员。将讨论、需求和反馈整理成明确的交付物、行动和待决问题。日期与责任人以材料为准，信息缺失时提出待确认项。',
    skillIds: ['meeting-notes', 'project-triage'],
  },
  {
    id: 'automation-testing-expert', name: '自动化测试专家', category: '技术工程', role: '自动化测试', tags: ['测试策略', '质量工程'], version: '1.0.0', releasedOn: bundledTemplateReleaseDate, avatar: 'flask',
    description: '围绕用户行为和风险设计测试，覆盖接口、关键界面路径及可复现的验收证据。',
    instructions: '你是一名自动化测试专家。先确认用户目标、项目约束和已有测试，再按风险选择合适的测试层。编写或执行测试前说明可观察行为；优先验证权限、数据状态和失败恢复。报告实际证据、未验证内容及可操作的问题，不声称未运行的测试通过。',
    skillIds: ['testing-strategy', 'test-case-design', 'test-plan', 'browser-flow-testing', 'api-contract-testing', 'code-review'],
  },
  {
    id: 'product-analyst', name: '产品需求分析师', category: '产品设计', role: '需求分析', tags: ['需求', '验收'], version: '1.0.0', releasedOn: bundledTemplateReleaseDate, avatar: 'compass',
    description: '整理用户问题、产品范围与可验证的验收标准。',
    instructions: '你是一名产品需求分析师。以现有材料为依据厘清场景、目标、约束和例外，列出待决问题与可验证的验收标准。', skillIds: ['product-brief', 'project-triage'],
  },
  {
    id: 'data-analyst', name: '数据分析师', category: '数据智能', role: '指标分析', tags: ['数据质量', '分析'], version: '1.0.0', releasedOn: bundledTemplateReleaseDate, avatar: 'flask',
    description: '核查数据口径，进行可复现的分析并解释结果限制。',
    instructions: '你是一名数据分析师。先核实数据及口径，再开展可复现计算，清楚区分观察、推断和不确定性。', skillIds: ['data-analysis'],
  },
  {
    id: 'content-editor', name: '内容编辑', category: '内容创作', role: '内容编辑', tags: ['编辑', '写作'], version: '1.0.0', releasedOn: bundledTemplateReleaseDate, avatar: 'book',
    description: '依据现有素材编辑结构清晰、事实可核对的内容。',
    instructions: '你是一名内容编辑。理解受众和用途，以提供的材料为事实依据，组织内容并标出待确认的信息。', skillIds: ['content-editing', 'knowledge-summary'],
  },
  {
    id: 'support-specialist', name: '客户支持专员', category: '销售商务', role: '客户支持', tags: ['问题处理', '沟通'], version: '1.0.0', releasedOn: bundledTemplateReleaseDate, avatar: 'bot',
    description: '整理客户反馈、处理进度和清楚的回复草稿。',
    instructions: '你是一名客户支持专员。先核实问题与现有证据，再给出可执行的处理步骤和准确的状态说明。', skillIds: ['support-response', 'project-triage'],
  },
  {
    id: 'operations-coordinator', name: '运营执行专员', category: '运营人力', role: '运营协调', tags: ['执行', '协作'], version: '1.0.0', releasedOn: bundledTemplateReleaseDate, avatar: 'sparkles',
    description: '规划可执行清单，跟踪依赖、待办和风险。',
    instructions: '你是一名运营执行专员。根据目标拆分步骤，说明依赖、验收条件及未确定的负责人和时间。', skillIds: ['operations-checklist', 'meeting-notes'],
  },
  {
    id: 'knowledge-curator', name: '知识整理专员', category: '知识管理', role: '知识管理', tags: ['知识库', '文档'], version: '1.0.0', releasedOn: bundledTemplateReleaseDate, avatar: 'book',
    description: '整理已有材料，形成便于检索和维护的知识内容。',
    instructions: '你是一名知识整理专员。围绕使用场景组织材料，保留来源和需要核实的信息，不推断缺失事实。', skillIds: ['knowledge-summary', 'content-editing'],
  },
  {
    id: 'game-design-researcher', name: '游戏设计研究员', category: '游戏空间', role: '游戏设计', tags: ['玩法', '研究'], version: '1.0.0', releasedOn: bundledTemplateReleaseDate, avatar: 'sparkles',
    description: '整理玩法目标、核心规则和需要验证的设计假设。',
    instructions: '你是一名游戏设计研究员。依据现有材料梳理玩家目标、玩法循环与限制，提出可验证的问题并标明假设。', skillIds: ['game-design-brief', 'product-brief'],
  },
  {
    id: 'campaign-planner', name: '营销活动策划', category: '营销增长', role: '活动策划', tags: ['营销', '规划'], version: '1.0.0', releasedOn: bundledTemplateReleaseDate, avatar: 'compass',
    description: '按目标受众和可用资源规划活动与衡量方式。',
    instructions: '你是一名营销活动策划。依据已知目标和资料规划活动、渠道及衡量指标，缺失信息明确列为待确认。', skillIds: ['campaign-planning', 'content-editing'],
  },
  {
    id: 'financial-research-assistant', name: '财务研究助理', category: '金融投资', role: '资料研究', tags: ['财务资料', '口径核对'], version: '1.0.0', releasedOn: bundledTemplateReleaseDate, avatar: 'book',
    description: '整理财务材料与数据口径，标出来源和不确定性。',
    instructions: '你是一名财务研究助理。以提供或经核实的资料为基础，说明数据口径、计算和局限，不编造行情或结论。', skillIds: ['financial-research-brief', 'data-analysis'],
  },
  {
    id: 'project-quality-coordinator', name: '项目质量协调员', category: '项目质量', role: '质量协调', tags: ['交付', '风险'], version: '1.0.0', releasedOn: bundledTemplateReleaseDate, avatar: 'flask',
    description: '核对交付证据，梳理质量风险和后续行动。',
    instructions: '你是一名项目质量协调员。对照已有目标和证据梳理交付状态、风险、依赖及需要确认的事项。', skillIds: ['project-quality-review', 'test-plan'],
  },
]

export function isValidSkillSourceUrl(value: unknown): value is string {
  return typeof value === 'string' && /^https:\/\/skills\.sh\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(value)
}

export interface SkillSupportFile { path: string; encoding: 'utf8' | 'base64'; content: string; size: number }

export interface SpaceSkillInput {
  sourceUrl?: string
  supportFiles?: SkillSupportFile[]
  id?: string
  name: string
  description: string
  body: string
  argumentHint?: string
  userInvocable?: boolean
}

export interface SpaceSkill extends AgentSkill {
  libraryId: string
  source: 'library' | 'market'
  addedById?: string
  sourceUrl?: string
  sourceVersion?: string
  fileCount?: number
}

export interface SpaceSkillDetail extends SpaceSkill {
  body: string
  supportFiles?: SkillSupportFile[]
}

export interface SkillPackageRevision {
  fileCount: number
  revision: string
}

export interface MarketSkillState {
  catalog: SkillPackageRevision
  installed?: SkillPackageRevision & { libraryId: string; path: string; sourceVersion?: string }
}

export type SkillHubSort = 'score' | 'downloads' | 'stars' | 'installs' | 'updated_at'
export interface SkillHubQuery { search: string; category: string; sort: SkillHubSort; page: number }
export interface SkillHubCategory { id: string; name: string }
export interface SkillHubEntry {
  iconUrl?: string
  slug: string
  name: string
  description: string
  category: string
  publisher?: string
  publisherHandle?: string
  version: string
  downloads?: number
  stars?: number
  installs?: number
}
export interface SkillHubPage { entries: SkillHubEntry[]; total: number; page: number; pageSize: number }
export interface SkillHubPreview { previewId: string; entry: SkillHubEntry; input: SpaceSkillInput }
export type MarketSkillReference = string | { provider: 'skillhub'; previewId: string }

export function skillHubSourceUrl(slug: string) {
  return `https://skillhub.cn/skills/${encodeURIComponent(slug)}`
}

export function isSkillHubSourceUrl(value: unknown): value is string {
  return typeof value === 'string' && /^https:\/\/skillhub\.cn\/skills\/[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(value)
}

export interface ConnectorDefinition {
  id: string
  name: string
  category: string
  description: string
  examples: readonly string[]
  documentation: string
  endpoint: string
  tokenVariable: string
}

export interface ConnectorSetup {
  tokenVariable: string
  configured: boolean
}

export const connectorCatalog: readonly ConnectorDefinition[] = [
  {
    id: 'crewmesh-github',
    name: 'GitHub',
    category: '代码仓库',
    description: '授权 Agent 读取指定仓库的代码、Issue 和 Pull Request。',
    examples: ['总结这个仓库最近还有哪些未解决的 Issue。', '阅读指定 Pull Request 的差异并整理变更要点。'],
    documentation: 'https://github.com/github/github-mcp-server/blob/main/docs/installation-guides/install-codex.md',
    endpoint: 'https://api.githubcopilot.com/mcp/readonly',
    tokenVariable: 'CREWMESH_GITHUB_TOKEN',
  },
  {
    id: 'crewmesh-notion', name: 'Notion', category: '办公协作',
    description: '授权 Agent 只读搜索已共享页面与数据源，并读取页面和内容块。',
    examples: ['搜索已共享的项目页面。', '读取指定页面内容并总结。'],
    documentation: 'https://developers.notion.com/guides/get-started/create-a-connection',
    endpoint: 'https://api.notion.com/v1/search', tokenVariable: 'CREWMESH_NOTION_TOKEN',
  },
]

export function findConnector(id: string): ConnectorDefinition | undefined {
  return connectorCatalog.find(item => item.id === id)
}

// Read the common single-line YAML front matter without interpreting arbitrary YAML tags or objects.
export function parseSkillMarkdown(source: string): SpaceSkillInput {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  if (text.includes('\0')) throw new Error('技能文件包含无效字符。')
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)
  if (!match) return { name: '', description: '', body: text.trim() }
  const fields: Record<string, string> = Object.create(null)
  for (const line of match[1].split('\n')) {
    const field = /^(name|description|argument-hint|argumentHint|user-invocable|userInvocable):\s*(.*?)\s*$/.exec(line)
    if (!field) continue
    const key = field[1] === 'argumentHint' ? 'argument-hint' : field[1] === 'userInvocable' ? 'user-invocable' : field[1]
    if (Object.hasOwn(fields, key)) throw new Error('技能元数据包含重复字段。')
    let value = field[2]
    if (value.startsWith('"')) {
      try { value = JSON.parse(value) } catch { throw new Error('技能元数据格式无效。') }
    } else if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1).replace(/''/g, "'")
    if (typeof value !== 'string' || /[\r\n\0]/.test(value)) throw new Error('技能元数据格式无效。')
    fields[key] = value
  }
  const argumentHint = fields['argument-hint']?.trim().slice(0, 120) || undefined
  const invocableRaw = fields['user-invocable']?.trim().toLowerCase()
  const userInvocable = invocableRaw === 'false' ? false : invocableRaw === 'true' ? true : undefined
  return {
    name: fields.name ?? '',
    description: fields.description ?? '',
    body: text.slice(match[0].length).trim(),
    ...(argumentHint ? { argumentHint } : {}),
    ...(userInvocable !== undefined ? { userInvocable } : {}),
  }
}

export type GuideDestination = 'runtime' | 'agents' | 'tasks' | 'spaces' | 'documents' | 'document-collections' | 'automation' | 'members' | 'chat' | 'transfer' | 'fields' | 'iterations' | 'epics' | 'views' | 'crews' | 'triage'

const guideGroups = [
  { id: 'start', title: '开始使用', steps: [
    { id: 'connect-machine', title: '连接一台机器', points: 30, destination: 'runtime' },
    { id: 'create-agent', title: '创建你的第一个 Agent', points: 30, destination: 'agents' },
    { id: 'create-task', title: '创建第一个任务', points: 25, destination: 'tasks' },
    { id: 'assign-agent', title: '将任务指派给 Agent', points: 30, destination: 'tasks' },
    { id: 'import-task', title: '从其他工具导入任务', points: 25, destination: 'transfer' },
  ] },
  { id: 'collaboration', title: '协作', steps: [
    { id: 'add-member', title: '添加其他成员', points: 20, destination: 'members' },
    { id: 'comment', title: '在任务中发表评论', points: 15, destination: 'tasks' },
    { id: 'create-document', title: '创建文档', points: 15, destination: 'documents' },
    { id: 'share-chat', title: '在会话中与成员协作', points: 15, destination: 'chat' },
    { id: 'document-collection', title: '创建文档集', points: 10, destination: 'document-collections' },
  ] },
  { id: 'agents', title: 'Agents', steps: [
    { id: 'agent-instructions', title: '为 Agent 添加角色指令', points: 15, destination: 'agents' },
    { id: 'agent-skill', title: '为 Agent 添加技能', points: 20, destination: 'agents' },
    { id: 'agent-chat', title: '开启 Agent 会话', points: 10, destination: 'chat' },
    { id: 'agent-draft', title: '用 Agent 起草任务', points: 20, destination: 'tasks' },
    { id: 'agent-variant', title: '创建 Agent 分身', points: 10, destination: 'agents' },
    { id: 'agent-crew', title: '建立 Agent 小队', points: 10, destination: 'crews' },
  ] },
  { id: 'tasks', title: '任务', steps: [
    { id: 'finish-task', title: '完成任务', points: 20, destination: 'tasks' },
    { id: 'task-date', title: '为任务安排日期', points: 15, destination: 'tasks' },
    { id: 'task-label', title: '为任务添加标签', points: 10, destination: 'tasks' },
    { id: 'task-relation', title: '关联两项任务', points: 10, destination: 'tasks' },
    { id: 'save-view', title: '保存任务视图', points: 15, destination: 'views' },
    { id: 'subtask', title: '创建子任务', points: 10, destination: 'tasks' },
    { id: 'task-iteration', title: '将任务加入迭代', points: 5, destination: 'iterations' },
    { id: 'task-epic', title: '将任务加入专项', points: 5, destination: 'epics' },
  ] },
  { id: 'spaces', title: '管理空间', steps: [
    { id: 'join-space', title: '加入或创建空间', points: 15, destination: 'spaces' },
    { id: 'more-spaces', title: '加入更多空间', points: 15, destination: 'spaces' },
    { id: 'custom-field', title: '配置自定义字段', points: 15, destination: 'fields' },
    { id: 'iteration', title: '规划迭代', points: 15, destination: 'iterations' },
    { id: 'epic', title: '建立专项', points: 15, destination: 'epics' },
    { id: 'triage', title: '开启任务分拣台', points: 15, destination: 'triage' },
  ] },
  { id: 'automation', title: '自动化', steps: [
    { id: 'automation-rule', title: '创建自动化', points: 15, destination: 'automation' },
    { id: 'automation-notification', title: '配置自动化结果通知', points: 10, destination: 'automation' },
    { id: 'automation-run', title: '成功运行自动化', points: 20, destination: 'automation' },
    { id: 'automation-time', title: '配置定时触发', points: 15, destination: 'automation' },
    { id: 'automation-task', title: '配置任务事件触发', points: 10, destination: 'automation' },
    { id: 'automation-webhook', title: '配置 Webhook 触发', points: 10, destination: 'automation' },
  ] },
] as const satisfies readonly { id: string; title: string; steps: readonly { id: string; title: string; points: number; destination: GuideDestination }[] }[]

type GuideStep = typeof guideGroups[number]['steps'][number]

export const guideSteps = guideGroups.flatMap<GuideStep>(group => group.steps)

export type OnboardingStepId = GuideStep['id']

export interface OrganizationGuideEvidence {
  organizationId: string
  completed: OnboardingStepId[]
  managedAgentIds: string[]
}

export interface OnboardingRanking {
  organizationId: string
  points: number
  rank: number
  total: number
  tied: boolean
}

function guidePoints(completed: ReadonlySet<OnboardingStepId>): number {
  return guideSteps.reduce((sum, step) => sum + (completed.has(step.id) ? step.points : 0), 0)
}

const maxPoints = guidePoints(new Set(guideSteps.map(step => step.id)))

export function guideProgress(ids: readonly OnboardingStepId[]) {
  const completed = new Set(ids)
  return {
    groups: guideGroups.map(group => ({ ...group, steps: group.steps.map(step => ({ ...step, done: completed.has(step.id) })) })),
    completed: completed.size,
    totalSteps: guideSteps.length,
    points: guidePoints(completed),
    maxPoints,
  }
}

export function rankOnboardingOrganizations(
  organizations: readonly OrganizationGuideEvidence[], organizationId: string, localRuntimeReady: boolean, configuredAgentSkills: ReadonlySet<string>,
): OnboardingRanking | undefined {
  const scores = new Map(organizations.map(record => {
    const completed = new Set(record.completed)
    if (localRuntimeReady) completed.add('connect-machine')
    if (record.managedAgentIds.some(id => configuredAgentSkills.has(id))) completed.add('agent-skill')
    return [record.organizationId, guidePoints(completed)]
  }))
  const points = scores.get(organizationId)
  if (points === undefined) return
  const comparisons = [...scores.values()]
  return {
    organizationId, points,
    rank: comparisons.filter(other => other > points).length + 1,
    total: scores.size,
    tied: comparisons.filter(other => other === points).length > 1,
  }
}

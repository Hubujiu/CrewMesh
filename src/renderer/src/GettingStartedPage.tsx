import type { AssistantApi, Snapshot } from '../../shared/application-api'
import type { GuideDestination, OnboardingRanking } from '../../shared/onboarding-guide'
import { Bot, Check, Circle, ClipboardList, Ellipsis, Folder, Rocket, Trophy, UsersRound, Zap } from './ui-kit/icons'
import { useEffect, useState, type CSSProperties } from 'react'
import { onboarding } from '../../shared/onboarding'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui-kit/Accordion'
import { Badge } from './ui-kit/Badge'
import { Button } from './ui-kit/Button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { OrganizationMark } from './OrganizationMark'
import { useWorkspaceAction } from './workspace-ui'
import './getting-started.css'

const icons = { start: Rocket, collaboration: UsersRound, agents: Bot, tasks: ClipboardList, spaces: Folder, automation: Zap }

export function GettingStartedPage({ api, snapshot, open }: { api: AssistantApi; snapshot: Snapshot; open?: (destination: GuideDestination) => void }) {
  const guide = onboarding(snapshot)
  const organization = snapshot.workspace.organizations.find(item => item.id === snapshot.workspace.organizationId)
  const scope = JSON.stringify([snapshot.account.current?.id, organization?.id,
    snapshot.workspace.organizations.map(item => item.id).sort(), guide.points])
  const canRank = !!organization && !!snapshot.workspace.supportsOnboardingRanking
  const [rankState, setRankState] = useState<{ scope: string; value?: OnboardingRanking }>()
  const [expanded, setExpanded] = useState(['start'])
  const [rankRefresh, setRankRefresh] = useState(0)
  const { pending, error, run } = useWorkspaceAction()
  useEffect(() => {
    if (!canRank) return
    let active = true
    let timer: number | undefined
    async function refreshRank() {
      const value = await api.onboardingRanking().catch(() => undefined)
      if (!active) return
      setRankState({ scope, value })
      timer = window.setTimeout(refreshRank, 8_000)
    }
    void refreshRank()
    return () => { active = false; window.clearTimeout(timer) }
  }, [api, canRank, scope, rankRefresh])
  const currentRank = rankState?.scope === scope ? rankState : undefined
  const rankValue = currentRank?.value
  const rank = canRank && rankValue?.organizationId === organization?.id && rankValue?.points === guide.points ? rankValue : undefined
  const label = rank && `${rank.tied ? '并列' : ''}第 ${rank.rank} 名`
  return <div className="getting-started">
    <aside className="onboarding-overview" aria-label="设置积分概览">
      <div className="onboarding-ring" style={{ '--points-angle': `${360 * guide.points / guide.maxPoints}deg` } as CSSProperties}>
        <div><OrganizationMark brand={organization?.brand} /><strong role="meter" aria-label="设置积分" aria-valuenow={guide.points} aria-valuemax={guide.maxPoints} aria-valuemin={0}>{guide.points}<small> / {guide.maxPoints}</small></strong></div>
      </div>
      <div className="onboarding-organization">
        {organization && <h2>{organization.name}</h2>}
        <p className="team-muted">已完成 {guide.completed} / {guide.totalSteps} 项</p>
      </div>
      {organization && <div className="onboarding-rank" aria-label="组织积分排名" role="status">
        {rank && label ? <>
          <Badge variant={rank.rank === 1 ? 'warning' : 'secondary'} appearance="outline" shape="circle"><Trophy aria-hidden="true" />{label}</Badge>
          <small>在 {rank.total} 个可访问组织中</small>
        </> : <span data-feedback="warning">{!canRank || currentRank && !currentRank.value ? '组织排名暂不可用' : '正在更新组织排名…'}</span>}
      </div>}
    </aside>
    <section className="onboarding-guide" aria-label="设置向导">
      <div className="onboarding-guide-heading">
        <div><h2>设置向导</h2><p className="team-muted">完成各组中的操作，逐步配置你的工作区。</p></div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button type="button" size="icon" variant="ghost" aria-label="向导操作"><Ellipsis size={17} aria-hidden="true" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" aria-label="设置向导操作">
            <DropdownMenuItem disabled={expanded.length === guide.groups.length} onSelect={() => setExpanded(guide.groups.map(group => group.id))}>全部展开</DropdownMenuItem>
            <DropdownMenuItem disabled={!expanded.length} onSelect={() => setExpanded([])}>全部收起</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={pending} onSelect={() => void run(async () => {
              await api.refreshWorkspace?.(true)
              setRankRefresh(value => value + 1)
            })}>{pending ? '正在刷新…' : '刷新积分与排名'}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {error && <p className="team-error" role="alert" data-feedback="error">{error}</p>}
      <Accordion type="multiple" value={expanded} onValueChange={setExpanded}>
        {guide.groups.map(group => {
          const Icon = icons[group.id as keyof typeof icons]
          const finished = group.steps.filter(step => step.done).length
          return <AccordionItem key={group.id} value={group.id}>
            <AccordionTrigger><Icon size={17} aria-hidden="true" /><strong>{group.title}</strong><small className="onboarding-group-progress">{finished}/{group.steps.length}</small></AccordionTrigger>
            <AccordionContent><ul className="onboarding-items">
              {group.steps.map(step => <li key={step.id} data-done={step.done || undefined}>
                {step.done ? <Check size={15} aria-label="已完成" /> : <Circle size={15} aria-label="尚未完成" />}
                <span>{step.title}</span><small>+{step.points}</small>
                {open && <Button type="button" className="project-text-button" aria-label={`${step.done ? '查看' : '前往'}${step.title}`} onClick={() => open(step.destination)}>{step.done ? '查看' : '前往'}</Button>}
              </li>)}
            </ul></AccordionContent>
          </AccordionItem>
        })}
      </Accordion>
    </section>
  </div>
}

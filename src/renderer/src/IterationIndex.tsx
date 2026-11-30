import { useUiLanguage } from './ui-language'
import { iterationScheduleLabel, iterationStatusLabel } from './planning-language'
import { CalendarRange, MoreHorizontal, Pencil, Search, Star } from './ui-kit/icons'
import { useMemo, useRef, useState } from 'react'
import { hasIterationSchedule, isOpenIteration } from '../../shared/project'
import type { Iteration, ProjectView } from '../../shared/project'
import type { Space, WorkspaceView } from '../../shared/workspace'
import { IterationFilter, matchIteration } from './IterationFilter'
import type { IterationFilterValue } from './IterationFilter'
import { groupOf } from './project-ui'
import { Button } from './ui-kit/Button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Input } from './ui-kit/Input'
import { Progress } from './ui-kit/Progress'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui-kit/Table'
import './iteration-index.css'

export type IterationAction = 'edit' | 'schedule' | 'start' | 'finish' | 'endDate' | 'delete' | 'copy' | 'cancel'
export type RunIterationAction = (id: string, action: IterationAction, trigger: HTMLButtonElement | null) => void
type IterationCapabilities = Pick<WorkspaceView, 'supportsIterationCancellation' | 'supportsCompletedIterationMetadata' | 'supportsPlannedIterationReschedule'>

export function iterationTaskCounts(project: ProjectView, spaceId: string) {
  const counts = new Map<string, { done: number; total: number }>()
  for (const task of project.tasks) {
    if (task.spaceId !== spaceId || !task.iterationId || task.archived || task.deletedAt !== undefined) continue
    const count = counts.get(task.iterationId) ?? { done: 0, total: 0 }
    count.total++
    if (groupOf(task, project) === 'done') count.done++
    counts.set(task.iterationId, count)
  }
  return counts
}

export function IterationScheduleMenu({ active, pending, open }: { active: boolean; pending: boolean; open: () => void }) {
  const { t } = useUiLanguage()
  return <DropdownMenuSub>
    <DropdownMenuSubTrigger disabled={pending} onPointerLeave={event => {
      const target = event.relatedTarget
      if (target instanceof Element && target.closest('[data-slot="dropdown-menu-sub-content"]')?.getAttribute('aria-labelledby') === event.currentTarget.id) {
        event.preventDefault()
      }
    }}><CalendarRange size={14} aria-hidden="true" />{t('更改迭代日期', 'Change iteration dates')}</DropdownMenuSubTrigger>
    <DropdownMenuSubContent sideOffset={0} aria-label={t('更改迭代日期', 'Change iteration dates')}>
      <DropdownMenuItem onSelect={open}>{active ? t('移动结束日期', 'Move end date') : t('设置起止日期', 'Set date range')}</DropdownMenuItem>
    </DropdownMenuSubContent>
  </DropdownMenuSub>
}

export function IterationMenu({ iteration, favorite, openIteration, toggleFavorite, actionIteration, writable, management, pending, capabilities }: {
  iteration: Iteration; favorite: boolean; openIteration: (id: string, tab: 'tasks' | 'summary') => void
  toggleFavorite?: (id: string) => void; actionIteration: RunIterationAction
  writable: boolean; management: boolean; pending: boolean; capabilities: IterationCapabilities
}) {
  const { t } = useUiLanguage()
  const trigger = useRef<HTMLButtonElement>(null)
  const opensDialog = useRef(false)
  const canEdit = isOpenIteration(iteration) || iteration.status === 'completed' && capabilities.supportsCompletedIterationMetadata
  const canReschedule = iteration.status === 'active' && management || iteration.status === 'planned' && capabilities.supportsPlannedIterationReschedule
  const run = (action: IterationAction) => {
    opensDialog.current = action !== 'copy'
    actionIteration(iteration.id, action, trigger.current)
  }
  return <DropdownMenu modal={false}>
    <DropdownMenuTrigger asChild><Button ref={trigger} type="button" variant="ghost" mode="icon" size="sm" aria-label={t(`${iteration.name}的操作`, `Actions for ${iteration.name}`)}><MoreHorizontal size={16} /></Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end" onCloseAutoFocus={event => {
      if (opensDialog.current) event.preventDefault()
      opensDialog.current = false
    }}>
      <DropdownMenuItem onSelect={() => openIteration(iteration.id, 'tasks')}>{t('查看任务', 'View tasks')}</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => openIteration(iteration.id, 'summary')}>{t('查看概览', 'View overview')}</DropdownMenuItem>
      {writable && canEdit && <DropdownMenuItem disabled={pending} onSelect={() => run('edit')}><Pencil size={14} aria-hidden="true" />{t('编辑迭代名称和说明', 'Edit iteration name and description')}</DropdownMenuItem>}
      {writable && canReschedule && <IterationScheduleMenu active={iteration.status === 'active'} pending={pending} open={() => run(iteration.status === 'active' ? 'endDate' : 'schedule')} />}
      {writable && iteration.status === 'planned' && <DropdownMenuItem disabled={pending} onSelect={() => run('start')}>{t('启动迭代', 'Start iteration')}</DropdownMenuItem>}
      {writable && iteration.status === 'active' && <DropdownMenuItem disabled={pending} onSelect={() => run('finish')}>{t('完成迭代', 'Complete iteration')}</DropdownMenuItem>}
      <DropdownMenuItem onSelect={() => run('copy')}>{t('复制链接', 'Copy link')}</DropdownMenuItem>
      {writable && capabilities.supportsIterationCancellation && isOpenIteration(iteration) && <DropdownMenuItem disabled={pending} onSelect={() => run('cancel')}>{t('取消迭代', 'Cancel iteration')}</DropdownMenuItem>}
      {writable && management && <DropdownMenuItem disabled={pending} onSelect={() => run('delete')}>{t('删除迭代', 'Delete iteration')}</DropdownMenuItem>}
      {toggleFavorite && <DropdownMenuItem onSelect={() => toggleFavorite(iteration.id)}><Star size={14} />{favorite ? t('取消收藏', 'Remove favorite') : t('收藏迭代', 'Favorite iteration')}</DropdownMenuItem>}
    </DropdownMenuContent>
  </DropdownMenu>
}

export function IterationIndex({ iterations, project, space, favorites, openIteration, toggleFavorite, actionIteration, writable, management, pending, filter, changeFilter,
  actorId, capabilities, createIteration, planIterations }: {
  iterations: readonly Iteration[]
  project: ProjectView
  space: Space
  favorites: readonly string[]
  openIteration: (id: string, tab: 'tasks' | 'summary') => void
  toggleFavorite?: (id: string) => void
  actionIteration: RunIterationAction
  writable: boolean
  management: boolean
  pending: boolean
  filter: IterationFilterValue; changeFilter: (next: IterationFilterValue) => void; actorId?: string; capabilities: IterationCapabilities
  createIteration: () => void; planIterations: () => void
}) {
  const { t, language } = useUiLanguage()
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const favoriteIds = new Set(favorites)
  const counts = useMemo(() => iterationTaskCounts(project, space.id), [project, space.id])
  const results = iterations.filter(iteration => matchIteration(iteration, filter, actorId) && (!favoritesOnly || favoriteIds.has(iteration.id)))

  return <section className="iteration-index" aria-label={t('迭代列表', 'Iteration list')}>
    <div className="iteration-index-toolbar">
      <span className="team-muted" role="status">{t(`${results.length} 个迭代`, `${results.length} iterations`)}</span>
      <div className="team-inline">
        <label className="iteration-index-search"><Search size={15} aria-hidden="true" /><Input type="search" aria-label={t('搜索迭代名称', 'Search iterations')} placeholder={t('搜索名称或 #编号', 'Search name or #number')}
          value={filter.query} onChange={event => changeFilter({ ...filter, query: event.target.value })} maxLength={120} /></label>
        <IterationFilter value={filter} change={changeFilter} actorId={actorId} supportsCancellation={capabilities.supportsIterationCancellation === true} />
        {toggleFavorite && <Button type="button" variant="outline" mode="icon" size="sm" aria-label={t('只看收藏', 'Favorites only')} aria-pressed={favoritesOnly}
          onClick={() => setFavoritesOnly(!favoritesOnly)}><Star size={15} fill={favoritesOnly ? 'currentColor' : 'none'} /></Button>}
      </div>
    </div>
    {iterations.length ? <Table className="iteration-index-table" aria-label={t('迭代明细', 'Iteration details')}
      wrapperProps={{ role: 'region', 'aria-label': t('迭代表格，可横向滚动', 'Iterations table, horizontally scrollable'), tabIndex: 0 }}>
      <TableHeader><TableRow>
        <TableHead scope="col">{t('迭代名称', 'Iteration name')}</TableHead><TableHead scope="col">{t('状态', 'Status')}</TableHead><TableHead scope="col">{t('负责人', 'Owner')}</TableHead>
        <TableHead scope="col">{t('起止日期', 'Dates')}</TableHead><TableHead scope="col">{t('完成进度', 'Progress')}</TableHead><TableHead scope="col" aria-label={t('操作', 'Actions')} />
      </TableRow></TableHeader>
      <TableBody>{results.map(iteration => {
        const count = counts.get(iteration.id) ?? { done: 0, total: 0 }
        const favorite = favoriteIds.has(iteration.id)
        const owner = iteration.ownerId && space.members?.find(member => member.id === iteration.ownerId)
        return <TableRow key={iteration.id}>
          <TableCell><div className="iteration-index-title"><Button type="button" variant="ghost" className="iteration-index-name" title={iteration.name} onClick={() => openIteration(iteration.id, 'tasks')}>
            <CalendarRange size={15} aria-hidden="true" /><span>{iteration.name}</span>{favorite && <Star size={13} fill="currentColor" aria-label={t('已收藏', 'Favorite')} />}
          </Button>{iteration.sequence !== undefined && <span className="team-muted">#{iteration.sequence}</span>}</div></TableCell>
          <TableCell><span className="team-tag" data-status={iteration.status}>{iterationStatusLabel(iteration.status, language)}</span></TableCell>
          <TableCell>{owner ? owner.name : '—'}</TableCell>
          <TableCell className="iteration-index-dates">{hasIterationSchedule(iteration) ? <><time dateTime={iteration.startDate}>{iteration.startDate}</time> {t('至', 'to')} <time dateTime={iteration.endDate}>{iteration.endDate}</time></> : iterationScheduleLabel(iteration, language)}</TableCell>
          <TableCell><div className="iteration-index-progress"><Progress aria-label={t(`${iteration.name}完成进度`, `${iteration.name} progress`)} max={Math.max(1, count.total)} value={count.done}
            getValueLabel={() => count.total ? t(`完成 ${count.done} 项，共 ${count.total} 项`, `${count.done} of ${count.total} tasks complete`) : t('无任务', 'No tasks')} /><span>{count.done}/{count.total}</span></div></TableCell>
          <TableCell className="iteration-index-actions"><IterationMenu iteration={iteration} favorite={favorite} openIteration={openIteration} toggleFavorite={toggleFavorite}
            actionIteration={actionIteration} writable={writable} management={management} pending={pending} capabilities={capabilities} /></TableCell>
        </TableRow>
      })}{!results.length && <TableRow><TableCell colSpan={6}><p className="project-empty">{t('没有符合筛选条件的迭代', 'No iterations match the filters')}</p></TableCell></TableRow>}</TableBody>
    </Table> :
      <div className="iteration-index-empty">
        <p>{t('暂无迭代', 'No iterations yet')}</p>
        <div className="team-inline">
          {writable && <Button type="button" size="sm" variant="primary" disabled={pending} onClick={createIteration}>{t('新建迭代', 'New iteration')}</Button>}
          <Button type="button" size="sm" variant="outline" onClick={planIterations}>{t('规划迭代', 'Plan iterations')}</Button>
        </div>
      </div>}
  </section>
}

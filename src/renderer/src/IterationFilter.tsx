import { ListFilter } from './ui-kit/icons'
import { iterationStatusNames } from '../../shared/project'
import type { Iteration } from '../../shared/project'
import { iterationStatusLabel } from './planning-language'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Input } from './ui-kit/Input'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { useUiLanguage } from './ui-language'

export type IterationFilterValue = { query: string; statuses: Iteration['status'][]; mine: boolean }
export function defaultIterationFilter(status?: Iteration['status']): IterationFilterValue {
  return { query: '', statuses: status ? [status] : ['active', 'planned'], mine: false }
}

export function matchIteration(iteration: Iteration, filter: IterationFilterValue, actorId?: string): boolean {
  if (!filter.statuses.includes(iteration.status) || filter.mine && iteration.ownerId !== actorId) return false
  const query = filter.query.trim().toLocaleLowerCase()
  return iteration.name.toLocaleLowerCase().includes(query) || (iteration.sequence !== undefined && query === `#${iteration.sequence}`)
}

export function IterationFilter({ value, change, actorId, supportsCancellation, search }: {
  value: IterationFilterValue; change: (next: IterationFilterValue) => void; actorId?: string; supportsCancellation: boolean; search?: boolean
}) {
  const { t, language } = useUiLanguage()
  const label = t('迭代状态筛选', 'Filter iteration status')
  const available = (['active', 'planned', 'completed', 'canceled'] satisfies (keyof typeof iterationStatusNames)[])
    .filter(status => status !== 'canceled' || supportsCancellation)
  const changed = value.statuses.length !== 2 || !value.statuses.includes('active') || !value.statuses.includes('planned')
  return <Popover>
    <PopoverTrigger asChild><Button type="button" variant="outline" size="sm" aria-label={label} title={label}>
      <ListFilter size={15} aria-hidden="true" />{t('状态', 'Status')}
      {(changed || value.mine) && <small>{value.statuses.length + Number(value.mine)}</small>}
    </Button></PopoverTrigger>
    <PopoverContent align="end" className="iteration-list-filter" aria-label={t('迭代状态筛选选项', 'Iteration status filters')}>
      {search && <Input type="search" aria-label={t('搜索侧栏迭代', 'Search sidebar iterations')} placeholder={t('搜索迭代名称或编号', 'Search name or #number')}
        value={value.query} maxLength={120} onChange={event => change({ ...value, query: event.target.value })} />}
      <fieldset>
        <legend>{t('显示迭代状态', 'Show iterations with these statuses')}</legend>
        {available.map(status => {
          const name = iterationStatusLabel(status, language)
          return <label className="team-checkbox" key={status}>
            <Checkbox size="sm" aria-label={name} checked={value.statuses.includes(status)} onCheckedChange={checked => change({
              ...value, statuses: checked === true ? [...value.statuses, status] : value.statuses.filter(item => item !== status),
            })} />{name}
          </label>
        })}
      </fieldset>
      {actorId && <label className="team-checkbox">
        <Checkbox size="sm" aria-label={t('我负责的', 'Owned by me')} checked={value.mine}
          onCheckedChange={checked => change({ ...value, mine: checked === true })} />{t('我负责的', 'Owned by me')}
      </label>}
      {(changed || value.mine || search && value.query) && <Button type="button" variant="ghost" size="sm" onClick={() =>
        change(search ? defaultIterationFilter() : { ...defaultIterationFilter(), query: value.query })}>{t('恢复默认筛选', 'Reset filters')}</Button>}
    </PopoverContent>
  </Popover>
}

import { useRef, useState } from 'react'
import { Check, ListTodo, Search } from './ui-kit/icons'
import type { ProjectTask } from '../../shared/project'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'

export function TaskTriageDuplicatePicker({ options, selected, choose, statusLabel, pending }: {
  options: ProjectTask[]
  selected: string
  choose: (id: string) => void
  statusLabel: (task: ProjectTask) => string
  pending: boolean
}) {
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const rows = useRef<HTMLDivElement>(null)
  const term = query.trim().toLowerCase()
  const matches = options.filter(item => !term || `${item.key} ${item.title}`.toLowerCase().includes(term))
    .toSorted((first, second) => second.updatedAt - first.updatedAt || first.key.localeCompare(second.key))
  const visible = matches.slice(0, 60)

  return <div className="triage-duplicate-picker">
    <div className="triage-duplicate-query"><Search size={16} aria-hidden="true" />
      <Input ref={input} data-initial-focus type="search" aria-label="搜索原任务" value={query} placeholder="搜索原任务的编号或标题" maxLength={200} disabled={pending}
        onChange={event => { setQuery(event.target.value); choose('') }} onKeyDown={event => {
          if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'ArrowDown')) return
          event.preventDefault()
          if (!visible.length) return
          const index = event.key === 'Enter' ? Math.max(0, visible.findIndex(item => item.id === selected)) : 0
          if (event.key === 'Enter') choose(visible[index].id)
          rows.current?.querySelectorAll('button').item(index)?.focus()
        }} />
    </div>
    <div className="triage-duplicate-results" ref={rows} role="group" aria-label={term ? '匹配任务' : '最近更新的任务'} onKeyDown={event => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      const button = (event.target as Element).closest('button')
      if (!button) return
      const next = event.key === 'ArrowDown' ? button.nextElementSibling : button.previousElementSibling
      event.preventDefault()
      if (next instanceof HTMLButtonElement) next.focus()
      else if (event.key === 'ArrowUp') input.current?.focus()
    }}>
      {!term && <p className="team-muted">最近更新</p>}
      {visible.map(item => <Button key={item.id} type="button" variant="ghost" size="content" autoHeight disabled={pending}
        aria-pressed={selected === item.id} onClick={() => choose(item.id)}>
        <ListTodo size={15} aria-hidden="true" /><span className="triage-duplicate-task"><small>{item.key}</small><strong>{item.title}</strong></span>
        <span className="triage-duplicate-status">{statusLabel(item)}</span>{selected === item.id && <Check size={15} aria-hidden="true" />}
      </Button>)}
      {!matches.length && <p className="team-muted" role="status">没有匹配的任务。</p>}
      {matches.length > 60 && <p className="team-muted" role="status">显示前 60 项。可用编号缩小范围。</p>}
    </div>
    {!!visible.length && <p className="team-muted triage-duplicate-help"><kbd>Enter</kbd> 选择原任务，确认后标记重复。</p>}
  </div>
}

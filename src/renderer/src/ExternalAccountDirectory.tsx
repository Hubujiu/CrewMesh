import type { Member } from '../../shared/workspace-access'
import { useState } from 'react'
import type { ExternalAccountDirectoryEntry } from '../../shared/workspace'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Select } from './ui-kit/Select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui-kit/Table'
import './external-account-directory.css'

const sourceLabels = { authorization: '个人授权', 'issue-sync': 'GitHub Issue 同步' } as const
const providerLabels = { github: 'GitHub', slack: 'Slack' } as const

export function ExternalAccountDirectory({ accounts, members = [], openIntegrations }: {
  accounts: ExternalAccountDirectoryEntry[]
  members?: Member[]
  openIntegrations?: () => void
}) {
  const [query, setQuery] = useState('')
  const [provider, setProvider] = useState('')
  const [source, setSource] = useState('')
  const [linked, setLinked] = useState('')
  const emails = new Map(members.map(member => [member.id, member.email ?? '']))
  const needle = query.trim().toLocaleLowerCase()
  const visible = accounts.filter(account => {
    const email = account.member ? emails.get(account.member.id) ?? '' : ''
    return (!provider || account.provider === provider) && (!source || account.sources.some(item => item === source)) &&
      (!linked || (linked === 'linked') === !!account.member) &&
      [account.account, account.displayName, account.member?.name, email].some(value => value?.toLocaleLowerCase().includes(needle))
  })
  return <section className="external-account-directory" aria-label="外部账号">
    <p className="team-muted">查看组织中通过外部应用发现的账号。未关联的外部账号不会占用组织成员名额。</p>
    <div className="external-account-filters">
      <Input type="search" aria-label="搜索外部账号" placeholder="搜索账号、名称或成员邮箱" value={query} onChange={event => setQuery(event.target.value)} />
      <Select aria-label="筛选外部账号平台" value={provider} onChange={event => setProvider(event.target.value)}>
        <option value="">全部平台</option><option value="github">GitHub</option><option value="slack">Slack</option>
      </Select>
      <Select aria-label="筛选外部账号来源" value={source} onChange={event => setSource(event.target.value)}>
        <option value="">全部来源</option><option value="authorization">个人授权</option><option value="issue-sync">GitHub Issue 同步</option>
      </Select>
      <Select aria-label="筛选外部账号关联状态" value={linked} onChange={event => setLinked(event.target.value)}>
        <option value="">全部关联状态</option><option value="linked">已关联</option><option value="unlinked">未关联</option>
      </Select>
    </div>
    <Table aria-label="外部账号列表" className="external-account-table" wrapperProps={{ tabIndex: 0, role: 'region', 'aria-label': '外部账号记录' }}>
      <TableHeader><TableRow><TableHead scope="col">外部账号</TableHead><TableHead scope="col">来源</TableHead><TableHead scope="col">关联方式</TableHead><TableHead scope="col">内部成员</TableHead></TableRow></TableHeader>
      <TableBody>{visible.map(account => <TableRow key={`${account.provider}:${account.id}`}>
        <TableCell><strong>{account.displayName || account.account}</strong><small>{providerLabels[account.provider]}{account.displayName && account.displayName !== account.account && ` · ${account.account}`}</small></TableCell>
        <TableCell>{account.sources.map(item => sourceLabels[item]).join('、')}</TableCell>
        <TableCell>{account.member ? '授权关联' : '未关联'}</TableCell>
        <TableCell>{account.member ? <><span>{account.member.name}</span>{emails.get(account.member.id) && <small>{emails.get(account.member.id)}</small>}</> : '—'}</TableCell>
      </TableRow>)}
      {!visible.length && <TableRow><TableCell colSpan={4} className="external-account-empty">
        {accounts.length ? '没有符合条件的外部账号。' : '暂无外部账号。个人授权或 GitHub Issue 同步发现账号后会显示在这里。'}
        {!accounts.length && openIntegrations && <div><Button type="button" variant="outline" onClick={openIntegrations}>查看外部应用集成</Button></div>}
      </TableCell></TableRow>}</TableBody>
    </Table>
  </section>
}

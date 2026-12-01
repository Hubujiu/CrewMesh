import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { Select } from './ui-kit/Select'
import { Input } from './ui-kit/Input'
import { Button } from './ui-kit/Button'
import { Combobox } from './ui-kit/Combobox'
import { Checkbox } from './ui-kit/Checkbox'
import { Badge } from './ui-kit/Badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui-kit/Table'
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, Download, FileText, Upload } from './ui-kit/icons'
import { defaultProjectConfig, defaultTaskType, enabledTaskTypes, taskStatusesForType } from '../../shared/project'
import { decodeTransferFile, exportTaskCsv, exportTaskFile, maxBulkImportTasks, maxBulkTransferBytes, maxImportTasks, maxTransferBytes, transferAdapters, transferBatches } from '../../shared/transfer'
import type { TaskTransferPreview } from '../../shared/transfer'
import { formatError } from './workspace-ui'
import { JiraCloudConnection } from './JiraCloudConnection'
import './transfer.css'

type LinearProjectList = Awaited<ReturnType<AssistantApi['linearProjects']>>['items']
type ImportPage = 'file' | 'github' | 'jira' | 'linear' | 'tapd'
const importDirectory: { label: string; detail: string; page?: ImportPage; adapter?: string }[] = [
  { label: 'TAPD', detail: '从 Excel 或 CSV 导入', page: 'tapd' },
  { label: 'Jira CSV', detail: '从文件导入', page: 'file', adapter: 'jira' },
  { label: 'Jira Cloud API', detail: '从已连接的 Jira 导入', page: 'jira' },
  { label: '禅道', detail: '从任务、缺陷或需求 CSV 导入', page: 'file', adapter: 'zentao' },
  { label: '云效', detail: '待适配' },
  { label: 'Teambition', detail: '待适配' },
  { label: 'PingCode', detail: '待适配' },
  { label: 'ONES', detail: '待适配' },
  { label: 'GitHub Issues', detail: '从仓库导入', page: 'github' },
  { label: 'Linear CSV', detail: '从文件导入', page: 'file', adapter: 'linear' },
  { label: 'Linear API', detail: '从已连接的 Linear 导入', page: 'linear' },
  { label: 'Trello', detail: '从看板 JSON 导入', page: 'file', adapter: 'trello' },
  { label: 'CrewMesh JSON', detail: '从文件导入', page: 'file', adapter: 'native' },
]

export function TransferPage({ api, snapshot, openTasks, initialSource, returnTo, openJiraAccount }: {
  api: AssistantApi
  snapshot: Snapshot
  openTasks: (spaceId: string) => void
  initialSource?: 'linear' | 'jira' | 'tapd'
  returnTo?: { label: string; open: () => void }
  openJiraAccount?: () => void
}) {
  const spaces = snapshot.workspace.spaces.filter(space => space.role)
  const [target, setTarget] = useState(spaces.find(space => !space.archived && space.role !== 'guest')?.id ?? spaces[0]?.id ?? '')
  const [sourcePage, setSourcePage] = useState<'directory' | ImportPage | 'export'>('directory')
  const [lastSource, setLastSource] = useState('')
  const [adapterId, setAdapterId] = useState(transferAdapters[0].id)
  const [fileName, setFileName] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const [tapdKind, setTapdKind] = useState<'story' | 'bug'>('story')
  const [tapdProject, setTapdProject] = useState('')
  const [sourceNamespace, setSourceNamespace] = useState('')
  const [targetType, setTargetType] = useState('')
  const [listStatuses, setListStatuses] = useState<Record<string, string>>({})
  const [exportFormat, setExportFormat] = useState<'json' | 'csv'>('json')
  const [exportBatch, setExportBatch] = useState(0)
  const [loadedPreview, setPreview] = useState<TaskTransferPreview & { jiraRevision?: number; linearRevision?: number }>()
  const [repositories, setRepositories] = useState<{ fullName: string; private: boolean }[]>([])
  const [repository, setRepository] = useState('')
  const [repoPage, setRepoPage] = useState(1)
  const [repoHasNext, setRepoHasNext] = useState(false)
  const [issuePage, setIssuePage] = useState(1)
  const [issueHasNext, setIssueHasNext] = useState(false)
  const [jiraProject, setJiraProject] = useState('')
  const [keepJiraAssignee, setKeepJiraAssignee] = useState(true)
  const [jiraNext, setJiraNext] = useState<{ cursor: string; revision?: number } | null>(null)
  const [linearNext, setLinearNext] = useState<string | null>(null)
  const [linearVariable, setLinearVariable] = useState('')
  const [linearProjectId, setLinearProjectId] = useState('')
  const [linearProjects, setLinearProjects] = useState<LinearProjectList>([])
  const [linearProjectsNext, setLinearProjectsNext] = useState<string | null>(null)
  const [linearProjectsLoaded, setLinearProjectsLoaded] = useState(false)
  const previewHeading = useRef<HTMLElement>(null)
  const linearHeading = useRef<HTMLHeadingElement>(null)
  const [notice, setNotice] = useState('')
  const [failure, setFailure] = useState('')
  const [pending, setPending] = useState(false)
  const mounted = useRef(false)
  const working = useRef(false)
  const linearOnly = initialSource === 'linear' || sourcePage === 'linear'
  const jiraOnly = initialSource === 'jira' || sourcePage === 'jira'
  const dedicatedSource = linearOnly || jiraOnly
  const tapdOnly = initialSource === 'tapd' || sourcePage === 'tapd'
  const directory = !initialSource && sourcePage === 'directory'
  const fileOnly = !initialSource && sourcePage === 'file'
  const githubOnly = !initialSource && sourcePage === 'github'
  const exportOnly = !initialSource && sourcePage === 'export'
  const jiraConnection = snapshot.jiraConnection
  const jiraRevision = jiraConnection?.revision
  const linearConnection = snapshot.linearConnection
  const linearRevision = linearConnection?.revision
  const jiraCursor = jiraNext?.revision === jiraRevision ? jiraNext?.cursor : undefined
  const preview = (loadedPreview?.jiraRevision === undefined || loadedPreview.jiraRevision === jiraRevision) &&
    (loadedPreview?.linearRevision === undefined || loadedPreview.linearRevision === linearRevision) ? loadedPreview : undefined
  const matchedJiraAssignees = jiraOnly ? preview?.items.filter(item => item.assignedToImporter).length ?? 0 : 0
  const selectedLinearProject = linearProjectId === 'all' || !linearProjectId ? undefined : linearProjectId
  const adapter = transferAdapters.find(item => item.id === adapterId)!
  const bulk = tapdOnly || fileOnly && adapter.bulk === true
  const space = spaces.find(item => item.id === target)
  const canImport = !!space && !space.archived && space.role !== 'guest'
  const tasks = (snapshot.workspace.project?.tasks ?? []).filter(task => task.spaceId === target && !task.archived)
  const batchCount = Math.ceil(tasks.length / maxImportTasks)
  const batchStart = Math.max(0, Math.min(exportBatch, batchCount - 1)) * maxImportTasks
  const exportTasks = tasks.slice(batchStart, batchStart + maxImportTasks)
  const config = snapshot.workspace.project?.configs.find(item => item.spaceId === target) ?? defaultProjectConfig(target)
  const types = enabledTaskTypes(config).filter(item => taskStatusesForType(config, item.id).length)
  const suggestedType = types.find(item => item.id === preview?.source?.suggestedType)
  const canChooseType = bulk && snapshot.workspace.supportsTaskImportTypes === true
  const defaultType = defaultTaskType(config)
  const selectedType = !canChooseType ? defaultType : targetType ? types.find(item => item.id === targetType) : suggestedType ?? defaultType
  const allowed = selectedType ? taskStatusesForType(config, selectedType.id) : []
  const resolveStatus = (status?: string) => status
    ? (allowed.find(value => value.id === status) ?? allowed.find(value => value.group === status))?.id
    : undefined
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => {
    if (jiraOnly) return
    let active = true
    void api.linearCredentialName().then(name => { if (active) setLinearVariable(name) }).catch(() => undefined)
    return () => { active = false }
  }, [api, jiraOnly])
  const previousLinearRevision = useRef(linearRevision)
  useEffect(() => {
    if (previousLinearRevision.current === linearRevision) return
    previousLinearRevision.current = linearRevision
    setLinearProjects([]); setLinearProjectsNext(null); setLinearProjectsLoaded(false)
    setLinearProjectId(''); setLinearNext(null)
    setPreview(current => current?.linearRevision === undefined ? current : undefined)
  }, [linearRevision])
  useEffect(() => { if (preview) previewHeading.current?.focus() }, [preview])
  useEffect(() => { if (dedicatedSource) linearHeading.current?.focus() }, [dedicatedSource])

  async function run(action: () => Promise<void>) {
    if (working.current) return
    working.current = true
    setFailure('')
    setNotice('')
    setPending(true)
    try { await action() }
    catch (error) { setFailure(formatError(error)) }
    finally { working.current = false; setPending(false) }
  }

  function resetBulkOptions() {
    setTargetType('')
    setListStatuses({})
  }

  async function load(file: File) {
    setPreview(undefined)
    resetBulkOptions()
    await run(async () => {
      const limit = adapter.bulk ? maxBulkTransferBytes : maxTransferBytes
      if (file.size > limit) throw new Error(`文件超过 ${limit / 1024 ** 2} MB，请拆分后导入。`)
      const source = decodeTransferFile(await file.arrayBuffer(), adapter.legacyEncoding)
      setPreview(adapter.parse(source, sourceNamespace))
    })
  }

  function chooseLinearProject(id: string) {
    setLinearProjectId(id)
    setLinearNext(null)
    setPreview(undefined)
    setNotice('')
    setFailure('')
  }

  function loadLinearProjects(cursor: string | null) {
    void run(async () => {
      const result = await api.linearProjects(cursor)
      setLinearProjects(previous => [...new Map([...(cursor ? previous : []), ...result.items].map(project => [project.id, project])).values()])
      setLinearProjectsNext(result.nextCursor)
      setLinearProjectsLoaded(true)
      if (!cursor && selectedLinearProject && !result.items.some(project => project.id === selectedLinearProject)) chooseLinearProject('')
    })
  }

  function previewLinearTasks(cursor: string | null) {
    void run(async () => {
      setPreview(undefined)
      const result = await api.previewLinear(cursor, selectedLinearProject)
      setPreview({ ...result, linearRevision })
      setLinearNext(result.nextCursor)
    })
  }

  function previewJiraTasks(cursor: string | null) {
    void run(async () => {
      setPreview(undefined)
      if (cursor === null) setKeepJiraAssignee(true)
      const result = await api.previewJira(jiraProject.trim(), cursor)
      setPreview({ ...result, jiraRevision })
      setJiraNext(result.nextCursor ? { cursor: result.nextCursor, revision: jiraRevision } : null)
    })
  }

  function openSource(page: ImportPage | 'export', fileAdapter?: string) {
    const key = page === 'file' ? `file:${fileAdapter}` : page
    if (lastSource && lastSource !== key) {
      setPreview(undefined); setNotice(''); setFailure(''); setFileName('')
      setJiraNext(null); setLinearNext(null); setIssueHasNext(false)
      resetBulkOptions()
    }
    if (fileAdapter) setAdapterId(fileAdapter)
    setLastSource(key); setSourcePage(page)
  }

  async function confirmImport() {
    if (!preview || !canImport || !selectedType || !preview.items.length || preview.errors.length) return
    const items = preview.items.map(({ assignedToImporter, sourceGroupId, ...item }) => {
      const chosen = sourceGroupId && Object.hasOwn(listStatuses, sourceGroupId) ? listStatuses[sourceGroupId] : item.status
      return {
        ...item,
        status: resolveStatus(chosen) ?? (!bulk && item.status === 'duplicate' ? item.status : undefined),
        typeId: canChooseType ? selectedType.id : item.typeId,
        assignedToImporter: jiraOnly && keepJiraAssignee ? assignedToImporter : undefined,
      }
    })
    if (!bulk && new TextEncoder().encode(JSON.stringify(items)).length > maxTransferBytes) throw new Error('解析后的任务超过 4 MB，请拆分文件。')
    const batches = bulk ? transferBatches(items) : [items]
    let imported = 0
    let skipped = 0
    let processed = 0
    for (const batch of batches) {
      if (!mounted.current) return
      try {
        const result = await api.workspaceCommand({ type: 'task.import', spaceId: target, items: batch })
        imported += result.imported ?? 0
        skipped += result.skipped ?? 0
        processed += batch.length
      } catch (failure) {
        if (!processed) throw failure
        throw new Error(`已处理 ${processed} / ${items.length} 条。重试会跳过已导入的任务。${formatError(failure)}`)
      }
      if (processed < items.length) setNotice(`已处理 ${processed} / ${items.length} 条。正在导入剩余任务…`)
    }
    setNotice(`已导入 ${imported} 条，跳过 ${skipped} 条重复任务。`)
    setPreview(undefined)
  }

  const previewContent = preview && <>
    {preview.source && <div className="transfer-preview-origin"><strong>{preview.source.name}</strong>
      {!!preview.source.skippedArchived && <small>已略过 {preview.source.skippedArchived} 张归档卡片。</small>}
      {!preview.items.length && !preview.errors.length && <small>此看板没有可导入的开放卡片。</small>}
    </div>}
    <strong ref={previewHeading} tabIndex={-1}>{preview.items.length} 条通过校验，{preview.errors.length} 条待修正</strong>
    {bulk && preview.items.length > 0 && <label>目标任务类型
      <Select aria-label="目标任务类型" value={selectedType?.id ?? ''} disabled={pending || !canChooseType || !types.length} onChange={event => {
        setTargetType(event.target.value); setListStatuses({})
      }}>
        {!selectedType && <option value="">{types.length ? '选择可用任务类型' : '此空间没有可用任务类型'}</option>}
        {types.map(type => <option key={type.id} value={type.id}>{type.name}</option>)}
      </Select>
      {!canChooseType && <span className="team-muted" data-feedback="warning">当前团队服务使用空间默认任务类型。升级后可选择其他类型。</span>}
    </label>}
    {!!preview.source?.groups?.length && <Table aria-label="Trello 列表状态映射" wrapperProps={{ className: 'transfer-status-table' }}>
      <TableHeader><TableRow><TableHead>看板列表</TableHead><TableHead>卡片</TableHead><TableHead>目标状态</TableHead></TableRow></TableHeader>
      <TableBody>{preview.source.groups.map(group => <TableRow key={group.id}>
        <TableCell>{group.name}</TableCell><TableCell>{group.total}</TableCell>
        <TableCell><Select aria-label={`${group.name}的目标状态`} disabled={pending || !selectedType}
          value={Object.hasOwn(listStatuses, group.id) ? listStatuses[group.id] : resolveStatus(group.status) ?? ''}
          onChange={event => { const status = event.target.value; setListStatuses(old => ({ ...old, [group.id]: status })) }}>
          <option value="">使用默认状态</option>{allowed.map(status => <option key={status.id} value={status.id}>{status.name}</option>)}
        </Select></TableCell>
      </TableRow>)}</TableBody>
    </Table>}
    {preview.errors.length > 0 && <section aria-label="待修正的任务">
      <h3>待修正（{preview.errors.length}）</h3>
      <ul className="product-preview-list team-error">{preview.errors.slice(0, 8).map((error, index) => <li key={`${index}-${error}`}>{error}</li>)}</ul>
      {preview.errors.length > 8 && <p className="team-muted" data-feedback="error">还有 {preview.errors.length - 8} 条错误未显示，请修正文件后重新预览。</p>}
    </section>}
    {preview.items.length > 0 && <section aria-label="通过校验的任务">
      <h3>通过校验（{preview.items.length}）</h3>
      <ul className="product-preview-list">{preview.items.slice(0, 8).map((item, index) => <li key={index}>
        {item.external?.id && item.external.provider !== 'trello' && <span>{item.external.id}　</span>}{item.title}{jiraOnly && item.assignedToImporter && <Badge className="transfer-assignee-tag">匹配本人</Badge>}
      </li>)}</ul>
      {preview.items.length > 8 && <p className="team-muted">还有 {preview.items.length - 8} 条通过校验的任务未显示。</p>}
    </section>}
    {matchedJiraAssignees > 0 && <label className="team-checkbox">
      <Checkbox checked={keepJiraAssignee} disabled={pending} onCheckedChange={checked => setKeepJiraAssignee(checked === true)} />
      保留已匹配的本人处理人（{matchedJiraAssignees} 条）
    </label>}
    <div className="team-actions"><Button type="button" className="team-primary" disabled={pending || !canImport || !selectedType || !preview.items.length || !!preview.errors.length}
      onClick={() => void run(confirmImport)}>确认导入到{space?.name ?? '空间'}</Button></div>
  </>

  return <section className="team-page">
    <header className="team-page-heading">
      {dedicatedSource ? <h1 ref={linearHeading} tabIndex={-1}>{jiraOnly ? 'Jira Cloud API 导入' : 'Linear API 导入'}</h1> : <h1>{directory ? '导入与导出' : exportOnly ? '导出任务' : githubOnly ? 'GitHub Issues 导入' : tapdOnly ? 'TAPD 文件导入' : adapter.label}</h1>}
      {!initialSource && !directory && <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => setSourcePage('directory')}><ArrowLeft size={14} aria-hidden="true" />返回导入与导出</Button>}
      {returnTo && <Button type="button" variant="outline" size="sm" onClick={returnTo.open}><ArrowLeft size={14} aria-hidden="true" />{returnTo.label}</Button>}
    </header>
    {directory && <div className="transfer-directory">
      <section aria-labelledby="transfer-import-heading">
        <h2 id="transfer-import-heading">导入</h2>
        <p className="team-muted">从其他系统或任务文件导入任务，预览后再确认导入目标空间。</p>
        <div className="transfer-source-list" aria-label="导入来源">
          {importDirectory.map(({ label, detail, page, adapter: sourceAdapter }) => {
            if (!page) return <div className="transfer-source-row transfer-source-pending" key={label}>
              <FileText size={19} aria-hidden="true" /><span><strong>{label}</strong></span><Badge appearance="outline">{detail}</Badge>
            </div>
            const Icon = page === 'file' ? FileText : Upload
            return <Button key={label} type="button" variant="ghost" className="transfer-source-row" aria-label={label}
              onClick={() => openSource(page, sourceAdapter)}>
              <Icon size={19} aria-hidden="true" /><span><strong>{label}</strong><small>{detail}</small></span><ChevronRight size={16} aria-hidden="true" />
            </Button>
          })}
        </div>
      </section>
      <section aria-labelledby="transfer-export-heading">
        <h2 id="transfer-export-heading">导出</h2>
        <p className="team-muted">将空间任务保存为文件。</p>
        <div className="transfer-source-list"><Button type="button" variant="ghost" className="transfer-source-row" onClick={() => openSource('export')}><Download size={19} aria-hidden="true" /><span><strong>导出任务</strong><small>CrewMesh JSON 或 Jira CSV</small></span><ChevronRight size={16} aria-hidden="true" /></Button></div>
      </section>
    </div>}
    {!directory && <div className="team-form">
      <label>{dedicatedSource || bulk ? '目标空间' : '空间'}<Select aria-label={dedicatedSource || bulk ? '目标空间' : '空间'} value={target} onChange={event => {
        setTarget(event.target.value); setExportBatch(0); setJiraNext(null); setLinearNext(null); setIssueHasNext(false)
        if (!bulk) setPreview(undefined)
        resetBulkOptions(); setNotice(''); setFailure('')
      }} disabled={pending}>
        <option value="" disabled>选择空间</option>{spaces.map(item => <option key={item.id} value={item.id}>{item.name}{item.archived ? '（已停用）' : ''}</option>)}</Select></label>
    </div>}
    {tapdOnly && <section className="team-card team-form">
      <h2 className="product-section-heading"><Upload size={17} />导入 TAPD 文件</h2>
      <p className="team-muted">选择 TAPD 导出的 XLSX 或 CSV 文件；不支持旧版 XLS。请保留 19 位 ID 的文本格式或使用完整 TAPD 链接，数字精度丢失的行需要修正。</p>
      <label>数据类型<Select aria-label="TAPD 数据类型" value={tapdKind} disabled={pending} onChange={event => { setTapdKind(event.target.value as 'story' | 'bug'); setPreview(undefined); setFileName('') }}><option value="story">需求</option><option value="bug">缺陷</option></Select></label>
      <label>TAPD 项目 ID（可选）<Input aria-label="TAPD 项目 ID" value={tapdProject} disabled={pending} onChange={event => { setTapdProject(event.target.value); setPreview(undefined); setFileName('') }} /></label>
      <div className="transfer-file-picker"><span>任务文件</span><div><Button type="button" variant="outline" disabled={pending || !canImport} onClick={() => fileInput.current?.click()}><Upload size={15} />选择 TAPD 文件</Button>
        <input ref={fileInput} type="file" hidden accept=".xlsx,.csv" disabled={pending || !canImport} onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) { setFileName(file.name); setPreview(undefined); resetBulkOptions(); void run(async () => { if (file.size > maxBulkTransferBytes) throw new Error(`文件超过 ${maxBulkTransferBytes / 1024 ** 2} MB，请拆分后导入。`); setPreview(await api.previewTapdWorkbook({ bytes: await file.arrayBuffer(), kind: tapdKind, ...(tapdProject.trim() ? { projectId: tapdProject.trim() } : {}) })) }) } }} /><span role="status">{fileName ? `已选择：${fileName}` : '尚未选择文件'}</span></div></div>
      {previewContent}
    </section>}
    {fileOnly && <section className="team-card team-form">
      <h2 className="product-section-heading"><Upload size={17} />导入任务</h2>
      <label>来源<Select value={adapterId} disabled={pending} onChange={event => openSource('file', event.target.value)}>
        {transferAdapters.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</Select></label>
      <p className="team-muted">{adapter.help} {bulk ? `每份文件最多导入 ${maxBulkImportTasks.toLocaleString()} 条，系统会分批处理。` : `每次最多导入 ${maxImportTasks} 条。`}重复标识会跳过。无法匹配的状态使用目标空间默认值。</p>
      {adapter.namespace && <label>禅道来源标识
        <Input aria-label="禅道来源标识" value={sourceNamespace} placeholder="例如 研发部禅道" maxLength={64} disabled={pending}
          onChange={event => { setSourceNamespace(event.target.value); setPreview(undefined); setFileName(''); setNotice(''); setFailure('') }} />
        <small className="team-muted">同一套禅道使用相同标识，不同实例使用不同标识。</small>
      </label>}
      <div className="transfer-file-picker"><span>任务文件</span><div><Button type="button" variant="outline" disabled={pending || !canImport || adapter.namespace && !sourceNamespace.trim()} onClick={() => fileInput.current?.click()}><Upload size={15} />选择任务文件</Button>
        <input ref={fileInput} key={adapterId} type="file" hidden accept={adapter.accept} disabled={pending || !canImport || adapter.namespace && !sourceNamespace.trim()} onChange={event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) { setFileName(file.name); void load(file) }
        }} /><span role="status">{fileName ? `已选择：${fileName}` : '尚未选择文件'}</span></div></div>
      {previewContent}
      {space && !canImport && <p className="team-muted">此空间只读。</p>}
    </section>}
    {githubOnly && <section className="team-card team-form">
      <h2 className="product-section-heading">GitHub Issues 导入</h2>
      <p className="team-muted">使用当前账户的 GitHub 连接器密钥（仓库元数据及 Issues 读取权限）。每页最多 100 条，包括已关闭的 issue；跳过 pull request。重复导入跳过已有任务，不覆盖本地修改；不会向 GitHub 写入。</p>
      <div className="team-inline"><Button className="secondary-button" type="button" disabled={pending || !canImport} onClick={() => void run(async () => { const result = await api.githubRepositories(1); setRepositories(result.items); setRepoPage(1); setRepoHasNext(result.hasNext); setRepository(''); setIssueHasNext(false); setPreview(undefined) })}>查找仓库</Button>
      {repoHasNext && <Button className="secondary-button" type="button" disabled={pending} onClick={() => void run(async () => { const next = repoPage + 1; const result = await api.githubRepositories(next); setRepositories(result.items); setRepoPage(next); setRepoHasNext(result.hasNext); setRepository(''); setPreview(undefined); setIssueHasNext(false) })}>下一页仓库</Button>}</div>
      {!!repositories.length && <label>仓库（第 {repoPage} 页）<Select value={repository} disabled={pending} onChange={event => { setRepository(event.target.value); setPreview(undefined); setIssueHasNext(false) }}><option value="">选择仓库</option>{repositories.map(item => <option value={item.fullName} key={item.fullName}>{item.fullName}{item.private ? '（私有）' : ''}</option>)}</Select></label>}
      <div className="team-inline"><Button className="secondary-button" type="button" disabled={pending || !canImport || !repository} onClick={() => void run(async () => { setPreview(undefined); const result = await api.githubIssues(repository, 1); setPreview(result); setIssuePage(1); setIssueHasNext(result.hasNext) })}>预览 issues</Button>
      {issueHasNext && <Button className="secondary-button" type="button" disabled={pending || !canImport} onClick={() => void run(async () => { setPreview(undefined); const next = issuePage + 1; const result = await api.githubIssues(repository, next); setPreview(result); setIssuePage(next); setIssueHasNext(result.hasNext) })}>预览下一页 issues</Button>}</div>
      {previewContent}
    </section>}
    {jiraOnly && <section className="team-card team-form">
      <div className="transfer-jira-heading">
        <h2 className="product-section-heading">导入 Jira 工作项</h2>
        {openJiraAccount && <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={openJiraAccount}>管理 Jira 账号 <ChevronRight size={14} aria-hidden="true" /></Button>}
      </div>
      {jiraConnection && <JiraCloudConnection api={api} connection={jiraConnection} disabled={pending} />}
      {!jiraConnection && <p className="team-muted">启动前为当前账户设置 CREWMESH_JIRA_SITE、CREWMESH_JIRA_EMAIL 和 CREWMESH_JIRA_API_TOKEN。</p>}
      <p className="team-muted">每页最多 100 条，确认后导入目标空间。同一 Jira 站点内重复的工作项键会跳过。</p>
      {jiraOnly && !canImport && <p className="team-muted">请选择可编辑的目标空间。</p>}
      <label>项目键<Input value={jiraProject} maxLength={40} disabled={pending} placeholder="例如 PROJ" onChange={event => { setJiraProject(event.target.value); setJiraNext(null); setPreview(undefined) }} /></label>
      <div className="team-inline"><Button className="secondary-button" type="button" disabled={pending || !canImport || !jiraProject.trim() || jiraConnection?.source === 'none'} onClick={() => previewJiraTasks(null)}>预览 Jira 工作项</Button>
      {jiraCursor && <Button className="secondary-button" type="button" disabled={pending || !canImport} onClick={() => previewJiraTasks(jiraCursor)}>预览下一页</Button>}</div>
      {jiraOnly ? previewContent : <p className="team-muted">结果显示在上方导入区域，确认后才导入。请先导入当前页再预览下一页。</p>}
    </section>}
    {linearOnly && <section className="team-card team-form">
      <h2 className="product-section-heading">{linearOnly ? '预览与导入' : 'Linear API 导入'}</h2>
      <p className="team-muted">{linearConnection?.source === 'saved' ? '使用当前账号保存的 Linear 连接。' : linearConnection?.source === 'environment' ? '使用当前账号配置的 Linear 环境凭据。' : linearConnection?.source === 'none' ? '请先在外部应用集成中配置 Linear 连接。' : linearVariable ? `启动前在 ${linearVariable} 中配置当前账号的个人 API 密钥。` : '请先配置当前账号的 Linear 个人 API 密钥。'}每次可预览最多 100 条任务，确认后一次性导入。重复 API 导入会跳过已有任务。CSV 与 API 使用不同的编号来源。</p>
      {linearOnly && !canImport && <p className="team-muted">请选择可编辑的目标空间。</p>}
      {linearOnly && <>
        <label>来源项目<Combobox label="来源项目" value={linearProjectId} onValueChange={chooseLinearProject} disabled={pending}
          placeholder="选择项目或全部任务" searchPlaceholder="搜索已加载的项目"
          groups={[
            { options: [{ value: 'all', label: '全部可访问任务' }] },
            ...(linearProjects.length ? [{ label: 'Linear 项目', options: linearProjects.map(project => ({ value: project.id, label: project.name })) }] : []),
          ]} /></label>
        <div className="team-inline">
          <Button type="button" variant="outline" size="sm" disabled={pending || linearConnection?.source === 'none'} onClick={() => loadLinearProjects(null)}>{linearProjectsLoaded ? '重新查找 Linear 项目' : '查找 Linear 项目'}</Button>
          {linearProjectsNext && <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => loadLinearProjects(linearProjectsNext)}>加载更多 Linear 项目</Button>}
          {linearProjectsLoaded && !linearProjects.length && <span role="status" className="team-muted">没有可访问的项目，可以预览全部任务。</span>}
        </div>
      </>}
      <div className="team-inline">
        <Button type="button" variant="primary" size="sm" disabled={pending || !canImport || linearConnection?.source === 'none' || linearOnly && !linearProjectId} onClick={() => previewLinearTasks(null)}>预览 Linear 任务</Button>
        {linearNext && <Button type="button" variant="outline" size="sm" disabled={pending || !canImport} onClick={() => previewLinearTasks(linearNext)}>预览下一页</Button>}
      </div>
      {linearOnly ? previewContent : <p className="team-muted">预览结果显示在上方导入区域，确认后才导入。请先导入当前页再预览下一页。</p>}
    </section>}
    {exportOnly && <section className="team-card team-form">
      <h2 className="product-section-heading"><Download size={17} />导出任务</h2>
      <p className="team-muted">任务文件包含标题、描述、状态及优先级。当前空间有 {tasks.length} 条未归档任务。</p>
      <label>导出格式<Select value={exportFormat} disabled={pending} onChange={event => setExportFormat(event.target.value === 'csv' ? 'csv' : 'json')}>
        <option value="json">CrewMesh JSON</option><option value="csv">兼容 Jira 的 CSV</option></Select></label>
      {batchCount > 1 && <label>任务范围<Select value={batchStart / maxImportTasks} onChange={event => setExportBatch(Number(event.target.value))}>
        {Array.from({ length: batchCount }, (_, index) => <option key={index} value={index}>{index * maxImportTasks + 1}–{Math.min(tasks.length, (index + 1) * maxImportTasks)}</option>)}
      </Select></label>}
      <div className="team-inline"><Button type="button" className="secondary-button" disabled={!tasks.length || pending}
        onClick={() => void run(async () => {
          const contents = exportFormat === 'csv' ? exportTaskCsv(exportTasks.map(task => ({ ...task, status: config.statuses.find(item => item.id === task.status)?.group ?? task.status }))) : exportTaskFile(exportTasks)
          if (new TextEncoder().encode(contents).length > maxTransferBytes) throw new Error('导出文件超过 4 MB。')
          if (await api.saveTextFile(exportFormat === 'csv' ? 'csv' : 'tasks', contents)) setNotice('已保存任务文件。')
        })}>导出 {exportFormat.toUpperCase()}</Button>
        {space && !space.archived && <Button type="button" className="secondary-button" onClick={() => openTasks(space.id)}>打开空间任务</Button>}
      </div>
    </section>}
    {failure && <p className="team-error" role="alert" data-feedback="error">{failure}</p>}
    {notice && <div className="team-inline"><FeedbackNotice message={notice} />
      {(dedicatedSource || bulk && !pending && !preview) && space && <Button type="button" variant="outline" size="sm" onClick={() => openTasks(space.id)}>打开空间任务</Button>}
    </div>}
  </section>
}

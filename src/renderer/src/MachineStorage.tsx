import { FeedbackNotice } from './Feedback'
import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import type { AssistantApi, BrowserCacheCleanupState, LocalStorageInfo } from '../../shared/application-api'
import { useCallback, useEffect, useRef, useState } from 'react'
import { HardDrive, RefreshCw } from './ui-kit/icons'
import type { ManagedCleanupFilter as ManagedFilter, ManagedCleanupPreview as ManagedPreview, ManagedStorageState as ManagedState, ManagedFullCleanupPreview } from '../../shared/managed-storage'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Switch } from './ui-kit/Switch'
import { Select } from './ui-kit/Select'
import { Checkbox } from './ui-kit/Checkbox'
import { formatStorageBytes as bytes } from './workspace-ui'
import { useMachineSettings } from './machine-settings-data'
import './machine-storage.css'
const time = (value?: number) => value !== undefined ? new Date(value).toLocaleString() : '暂无记录'
const storageRefreshInterval = 30_000

function FullManagedCleanup({ api, refresh, externalBusy, onBusyChange }: { api: AssistantApi; refresh: () => Promise<void>; externalBusy: boolean; onBusyChange: (busy: boolean) => void }) {
  const [preview, setPreview] = useState<ManagedFullCleanupPreview>()
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  useEffect(() => { onBusyChange(busy); return () => onBusyChange(false) }, [busy, onBusyChange])
  const locked = busy || externalBusy
  async function inspect() {
    if (locked) return
    setBusy(true); setError(''); setMessage(''); setConfirmed(false)
    try { setPreview(await api.previewFullManagedCleanup()) } catch (failure) { setError(failure instanceof Error ? failure.message : '无法预览清理内容。') } finally { setBusy(false) }
  }
  async function clean() {
    if (!preview || !confirmed || locked) return
    setBusy(true); setError(''); setMessage('')
    try {
      const result = await api.applyFullManagedCleanup({ token: preview.token, confirm: true })
      setPreview(undefined); setConfirmed(false)
      setMessage(`已清理 ${result.removedWorkspaces} 个工作目录、${result.removedCaches} 个运行缓存，释放 ${bytes(result.reclaimedBytes)}；停止 ${result.stoppedRuns} 个运行，取消 ${result.cancelledQueued} 个排队，跳过 ${result.skipped} 项。`)
      await refresh()
    } catch (failure) { setPreview(undefined); setConfirmed(false); setError(failure instanceof Error ? failure.message : '清理未完成，请重新预览。') }
    finally { setBusy(false) }
  }
  const hasWork = !!preview && !!(preview.workspaceCount || preview.cacheCount || preview.activeCount || preview.queuedCount)
  return <>
    <div className="storage-card storage-full-card"><div className="storage-row"><div><strong>清理全部</strong><small>停止可授权的本机托管运行并清理本机托管工作目录与可丢弃运行缓存。</small></div><Button type="button" variant="destructive" disabled={locked} onClick={() => void inspect()}>预览清理全部</Button></div><p className="machine-note">远程和手动选择的目录、仓库缓存及对话文本会保留。</p></div>
    {error && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}{message && <FeedbackNotice message={message} />}
    {preview && <Modal title="确认清理全部托管内容" className="storage-full-confirm" onClose={() => { if (!busy) setPreview(undefined) }}>
      <div className="storage-full-body"><p>将处理 {preview.workspaceCount} 个工作目录和 {preview.cacheCount} 个运行缓存，约 {bytes(preview.bytes)}；预计停止 {preview.activeCount} 个运行、取消 {preview.queuedCount} 个排队。</p>
        <p>仅涉及当前账号可授权的本机应用托管内容。远程目录、手动选择的目录、仓库缓存和对话文本会保留。</p>
        <p><strong>本地未提交的文件和原生运行上下文将丢失。</strong> 正在使用的本机托管运行会被停止，排队请求会被取消。</p>
        <div className="storage-full-list" aria-label="受影响的工作目录">{preview.workspaces.length ? preview.workspaces.map((item, index) => <div key={`${item.path}-${index}`}><strong>{item.title}</strong><small>{item.path}</small><small>运行中 {item.activeCount} · 排队 {item.queuedCount}</small></div>) : <p className="machine-note">没有符合条件的工作目录。</p>}</div>
        <label className="storage-full-ack"><Checkbox checked={confirmed} disabled={locked || !hasWork} onCheckedChange={checked => setConfirmed(checked === true)} />我已了解运行会被停止，未提交的本地文件及原生上下文会丢失。</label>
      </div><div className="team-actions"><Button type="button" className="secondary-button" disabled={locked} onClick={() => setPreview(undefined)}>取消</Button><Button type="button" variant="destructive" disabled={locked || !confirmed || !hasWork} onClick={() => void clean()}>{busy ? '正在清理…' : '确认清理全部'}</Button></div>
    </Modal>}
  </>
}

function ManagedStorage({ api, storage, refresh, externalBusy, onBusyChange, policyRefresh }: { api: AssistantApi; storage?: LocalStorageInfo; refresh: () => Promise<void>; externalBusy: boolean; onBusyChange: (busy: boolean) => void; policyRefresh: number }) {
  const [state, setState] = useState<ManagedState>()
  const [draft, setDraft] = useState({ enabled: false, intervalHours: '24', retentionDays: '7', repositoryRetentionDays: '30', managedLimitGiB: '0', minFreeGiB: '0', cacheLimitGiB: '0' })
  const [filter, setFilter] = useState<ManagedFilter['mode']>('cache')
  const [days, setDays] = useState('30')
  const [statuses, setStatuses] = useState<('completed' | 'cancelled' | 'archived')[]>(['completed'])
  const [preview, setPreview] = useState<ManagedPreview>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  useEffect(() => { onBusyChange(busy); return () => onBusyChange(false) }, [busy, onBusyChange])
  const locked = busy || externalBusy
  const loadedPolicy = useRef(false)
  const applyState = (value: ManagedState) => { setState(value); setDraft({ enabled: value.enabled, intervalHours: String(value.intervalHours), retentionDays: String(value.retentionDays), repositoryRetentionDays: String(value.repositoryRetentionDays ?? 30), managedLimitGiB: String(value.managedLimitGiB ?? 0), minFreeGiB: String(value.minFreeGiB), cacheLimitGiB: String(value.cacheLimitGiB) }) }
  const load = useCallback(async (resetDraft = false) => {
    setBusy(true); setError('')
    try { const value = await api.managedStoragePolicy(); if (resetDraft || !loadedPolicy.current) applyState(value); else setState(value); loadedPolicy.current = true } catch (e) { setError(e instanceof Error ? e.message : '无法读取工作目录清理设置。') } finally { setBusy(false) }
  }, [api])
  useEffect(() => { void load() }, [load, policyRefresh])
  async function save() {
    if (locked) return
    setMessage('')
    const policy = { enabled: draft.enabled, intervalHours: Number(draft.intervalHours), retentionDays: Number(draft.retentionDays), repositoryRetentionDays: Number(draft.repositoryRetentionDays), managedLimitGiB: Number(draft.managedLimitGiB), minFreeGiB: Number(draft.minFreeGiB), cacheLimitGiB: Number(draft.cacheLimitGiB) }
    if (!Number.isInteger(policy.intervalHours) || policy.intervalHours < 1 || policy.intervalHours > 8760 || !Number.isInteger(policy.retentionDays) || policy.retentionDays < 1 || policy.retentionDays > 3650 || !Number.isInteger(policy.repositoryRetentionDays) || policy.repositoryRetentionDays < 30 || policy.repositoryRetentionDays > 3650 || !Number.isFinite(policy.managedLimitGiB) || policy.managedLimitGiB < 0 || policy.managedLimitGiB > 1048576 || !draft.managedLimitGiB.trim() || !Number.isFinite(policy.minFreeGiB) || policy.minFreeGiB < 0 || policy.minFreeGiB > 1048576 || !Number.isFinite(policy.cacheLimitGiB) || policy.cacheLimitGiB < 0 || policy.cacheLimitGiB > 1048576 || !draft.minFreeGiB.trim() || !draft.cacheLimitGiB.trim()) { setError('请输入有效的清理频率、保留天数和空间限制。仓库缓存保留天数须为 30–3650 的整数。'); return }
    setBusy(true); setError(''); setMessage('')
    try { applyState(await api.setManagedStoragePolicy(policy)); setMessage('缓存自动清理设置已保存。') } catch (e) { setError(e instanceof Error ? e.message : '无法保存清理设置。') } finally { setBusy(false) }
  }
  async function inspect() {
    if (locked) return
    const parsedDays = Number(days)
    if (filter === 'age' && (!Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > 3650)) { setError('清理天数必须是 1 到 3650 之间的整数。'); return }
    if (filter === 'status' && !statuses.length) { setError('请至少选择一种任务状态。'); return }
    const request: ManagedFilter = filter === 'age' ? { mode: 'age', days: parsedDays } : filter === 'status' ? { mode: 'status', statuses } : { mode: filter }
    setBusy(true); setError(''); setMessage('')
    try { setPreview(await api.previewManagedCleanup(request)) } catch (e) { setError(e instanceof Error ? e.message : '无法预览清理内容。') } finally { setBusy(false) }
  }
  async function clean() {
    if (!preview || locked) return
    setBusy(true); setError(''); setMessage('')
    try {
      const result = await api.applyManagedCleanup(preview.token)
      setPreview(undefined)
      setMessage(result.removedWorkspaces || result.removedCaches ? `已清理 ${result.removedWorkspaces} 个工作目录和 ${result.removedCaches} 个缓存，释放 ${bytes(result.reclaimedBytes)}；跳过 ${result.skipped} 项。` : `没有清理任何内容；跳过 ${result.skipped} 项。`)
      await refresh(); await load()
    } catch (e) { setPreview(undefined); setError(e instanceof Error ? e.message : '清理失败，请重新预览后重试。') } finally { setBusy(false) }
  }
  const managed = storage?.managed
  const managedCurrent = storage?.device ? storage.categories.workspaces + storage.device.repositoryBytes + storage.device.daemonRunBytes : undefined
  const capacity = state?.capacity
  const capacityResult = !capacity ? undefined : capacity.limitBytes === 0 ? '未启用' : capacity.usedBytes === undefined ? '不确定' : capacity.usedBytes > capacity.limitBytes ? '超额' : capacity.incomplete ? '不确定' : '已达标'
  return <>
    <div className="storage-card"><div className="storage-row"><div><strong>清理托管工作目录</strong><small>仅处理当前账号在本机符合条件的已结束任务工作目录，以及可丢弃的守护进程运行缓存，不包含代码仓库缓存。</small></div>{managed && <span>{managed.disposableIncomplete ? '至少 ' : ''}{managed.disposableCount} 项 · {bytes(managed.disposableBytes)}</span>}</div>
      <p className="machine-note">不会清理正在使用的目录或用户手动选择的工作目录。清理工作目录可能移除本地文件和运行上下文；对话文本会保留。</p>
      <label className="storage-filter">清理范围<Select aria-label="清理范围" value={filter} disabled={locked} onChange={event => setFilter(event.target.value as ManagedFilter['mode'])}><option value="cache">仅运行缓存</option><option value="age">按时间</option><option value="status">按任务状态</option><option value="all">全部可清理内容</option></Select></label>
      {filter === 'age' && <label className="storage-filter">闲置天数<Input aria-label="闲置天数" type="number" min={1} max={3650} step={1} value={days} disabled={locked} onChange={event => setDays(event.target.value)} /></label>}
      {filter === 'status' && <div className="storage-status-options" role="group" aria-label="任务状态">{([['completed', '已完成'], ['cancelled', '已取消'], ['archived', '已归档']] as const).map(([value, label]) => <label key={value}><Checkbox checked={statuses.includes(value)} disabled={locked} onCheckedChange={checked => setStatuses(items => checked === true ? [...items, value] : items.filter(item => item !== value))} />{label}</label>)}</div>}
      <div className="storage-actions"><Button type="button" className="secondary-button" disabled={locked} onClick={() => void inspect()}>预览清理</Button></div>
    </div>
    <div className="storage-card"><div className="storage-row"><div><strong>自动清理缓存</strong><small>清理闲置的守护进程运行目录和超过保留天数的未使用仓库缓存，不影响正在使用或用户工作目录。</small></div><Switch aria-label="启用自动清理缓存" checked={draft.enabled} disabled={locked || !state} onCheckedChange={enabled => setDraft({ ...draft, enabled })} /></div>
      {([['intervalHours','清理频率（小时）','1–8760',1,8760],['retentionDays','终态运行保留天数','1–3650',1,3650],['minFreeGiB','最低可用空间（GiB）','0 表示禁用；仅对守护进程缓存生效',0,1048576],['repositoryRetentionDays','代码仓库缓存保留天数','30–3650，超时未使用的缓存会自动清理',30,3650],['managedLimitGiB','托管存储上限（GiB）','0 表示禁用',0,1048576],['cacheLimitGiB','守护进程缓存上限（GiB）','0 表示禁用',0,1048576]] as const).map(([key,label,hint,min,max]) => <div className="storage-row" key={key}><label htmlFor={`managed-${key}`}>{label}<small>{hint}</small></label><Input id={`managed-${key}`} type="number" min={min} max={max} step={key === 'intervalHours' || key === 'retentionDays' || key === 'repositoryRetentionDays' ? 1 : 'any'} value={draft[key]} disabled={locked || !state} onChange={event => setDraft({ ...draft, [key]: event.target.value })} /></div>)}
      <div className="storage-capacity"><strong>设备级托管存储</strong><p>当前占用：{managedCurrent === undefined ? '暂无法统计' : `${storage?.dataIncomplete ? '至少 ' : ''}${bytes(managedCurrent)}`}</p>
        <p>超过上限时，仅回收已安全确认的运行缓存；仓库缓存按保留期清理，任务工作目录可手动确认清理。正在运行的内容受到保护，清理后仍可能超额。</p>
        {capacity && <p>上次检查：{time(capacity.checkedAt)} · {capacityResult} · 检查时上限 {bytes(capacity.limitBytes)}{capacity.usedBytes !== undefined ? ` · 占用 ${capacity.incomplete ? '至少 ' : ''}${bytes(capacity.usedBytes)}` : ''} · 已回收 {bytes(capacity.reclaimedBytes)}</p>}
        {!capacity && <p>尚无容量检查记录。</p>}
      </div>
      {state && <p className="machine-note">上次清理：{time(state.lastCleanupAt)} · 下次清理：{state.enabled ? time(state.nextCleanupAt) : '未启用'}</p>}
      {state?.lastError && <p className="team-inline-error" role="alert" data-feedback="error">上次清理提示：{state.lastError}</p>}
      <div className="storage-actions"><Button type="button" className="team-primary" disabled={locked} onClick={() => void (state ? save() : load(true))}>
        {state ? '保存缓存策略' : '重新读取策略'}
      </Button></div>
    </div>
    {error && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}{message && <FeedbackNotice message={message} />}
    {preview && <Modal title="确认清理托管内容" className="storage-clean-confirm" onClose={() => { if (!busy) setPreview(undefined) }}><p>预计清理 {preview.workspaceCount} 个已结束任务工作目录和 {preview.cacheCount} 个可丢弃运行缓存，共约 {bytes(preview.bytes)}。</p><p>仅清理当前账号在本机符合条件的已结束工作目录及可丢弃运行缓存；活动目录与手动选择的工作目录不会清理。已结束工作目录可能包含未提交的文件，清理会丢弃本地运行上下文；对话文本会保留。</p><p className="machine-note">确认信息有效期为 5 分钟，实际清理时会再次检查并跳过不再符合条件的项目。</p><div className="team-actions"><Button type="button" className="secondary-button" disabled={locked} onClick={() => setPreview(undefined)}>取消</Button><Button type="button" variant="destructive" disabled={locked || (!preview.workspaceCount && !preview.cacheCount)} onClick={() => void clean()}>{busy ? '正在清理…' : '确认清理'}</Button></div></Modal>}
  </>
}

export function MachineStorage({ api }: { api: AssistantApi }) {
  const { data, update } = useMachineSettings()
  const location = data?.location
  const [locationError, setLocationError] = useState('')
  const [locationLoading, setLocationLoading] = useState(false)
  const [storage, setStorage] = useState<LocalStorageInfo>()
  const [settings, setSettings] = useState<BrowserCacheCleanupState>()
  const [enabled, setEnabled] = useState(false)
  const [hours, setHours] = useState('24')
  const [loading, setLoading] = useState(true)
  const [settingsLoading, setSettingsLoading] = useState(false)
  const [error, setError] = useState('')
  const [settingsError, setSettingsError] = useState<{ detail: string; resetDraft?: boolean }>()
  const [actionError, setActionError] = useState('')
  const settingsRequest = useRef(0)
  const measurementRequest = useRef(0)
  const [status, setStatus] = useState('')
  const [open, setOpen] = useState(false)
  const [quickPreview, setQuickPreview] = useState<{ managed: ManagedPreview; browserBytes: number; browserIncomplete: boolean }>()
  const [clearing, setClearing] = useState(false)
  const [managedBusy, setManagedBusy] = useState(false)
  const [fullBusy, setFullBusy] = useState(false)
  const [policyRefresh, setPolicyRefresh] = useState(0)
  const [saving, setSaving] = useState(false)
  async function refreshLocation() {
    setLocationLoading(true)
    setLocationError('')
    try { update({ location: await api.storageLocation() }) }
    catch { setLocationError('无法读取数据目录，请重试。') }
    finally { setLocationLoading(false) }
  }
  const refresh = useCallback(async (useLastMeasurement = false) => {
    const request = ++measurementRequest.current
    setLoading(true)
    setError('')
    try {
      const value = await api.localStorageInfo(useLastMeasurement)
      if (request !== measurementRequest.current) return
      setStorage(value)
      const age = Date.now() - value.scannedAt
      if (useLastMeasurement && (age < 0 || age >= storageRefreshInterval)) {
        const current = await api.localStorageInfo()
        if (request === measurementRequest.current) setStorage(current)
      }
    } catch {
      if (request === measurementRequest.current) setError('无法读取存储信息，请重试。')
    } finally {
      if (request === measurementRequest.current) setLoading(false)
    }
  }, [api])
  const loadSettings = useCallback(async (resetDraft = false) => {
    const request = ++settingsRequest.current
    setSettingsLoading(true)
    setSettingsError(undefined)
    try {
      const value = await api.browserCacheCleanup()
      if (request !== settingsRequest.current) return
      setSettings(value)
      if (resetDraft) {
        setEnabled(value.enabled)
        setHours(String(value.intervalHours))
      }
    } catch {
      if (request === settingsRequest.current) setSettingsError({ detail: '无法读取自动清理设置，请重试。', resetDraft })
    } finally {
      if (request === settingsRequest.current) setSettingsLoading(false)
    }
  }, [api])
  useEffect(() => {
    if (!open) return
    void refresh(true)
    void loadSettings(true)
    return () => { measurementRequest.current++; settingsRequest.current++ }
  }, [open, refresh, loadSettings])
  async function previewQuickCleanup() {
    if (!storage || clearing || saving || loading || managedBusy || fullBusy) return
    setClearing(true); setActionError(''); setStatus('')
    try {
      const [managed, latest] = await Promise.all([api.previewManagedCleanup({ mode: 'cache' }), api.localStorageInfo(true)])
      setStorage(latest)
      setQuickPreview({ managed, browserBytes: latest.cacheBytes, browserIncomplete: !!latest.device?.browserCacheIncomplete })
    } catch (failure) { setActionError(failure instanceof Error ? failure.message : '无法预览缓存，请重试。') }
    finally { setClearing(false) }
  }
  async function clearQuickCleanup() {
    if (!quickPreview || clearing) return
    setClearing(true); setActionError(''); setStatus('')
    const details: string[] = []
    const failures: string[] = []
    if (quickPreview.managed.cacheCount || quickPreview.managed.workspaceCount) {
      try {
        const result = await api.applyManagedCleanup(quickPreview.managed.token)
        details.push(`运行缓存清理 ${result.removedCaches} 项，释放 ${bytes(result.reclaimedBytes)}，跳过 ${result.skipped} 项`)
      } catch (failure) { failures.push(`运行缓存：${failure instanceof Error ? failure.message : '清理失败'}`) }
    }
    if (quickPreview.browserBytes > 0 || quickPreview.browserIncomplete) {
      try { await api.clearBrowserCache(); details.push('浏览器网络缓存已清理') }
      catch (failure) { failures.push(`浏览器网络缓存：${failure instanceof Error ? failure.message : '清理失败'}`) }
    }
    setQuickPreview(undefined)
    if (details.length) setStatus(details.join('；') + '。')
    if (failures.length) setActionError(failures.join('；'))
    await refresh(); await loadSettings()
    setClearing(false)
  }
  async function save() {
    const intervalHours = Number(hours)
    if (!Number.isInteger(intervalHours) || intervalHours < 1 || intervalHours > 720) { setSettingsError({ detail: '清理频率必须是 1 到 720 之间的整数。' }); return }
    ++settingsRequest.current; setSettingsLoading(false); setSaving(true); setSettingsError(undefined); setStatus('')
    try { const value = await api.setBrowserCacheCleanup({ enabled, intervalHours }); setSettings(value); setEnabled(value.enabled); setHours(String(value.intervalHours)); setStatus('自动清理设置已保存。') }
    catch { setSettingsError({ detail: '无法保存自动清理设置，请重试。' }) } finally { setSaving(false) }
  }
  const repositoryMetrics = storage?.managed
  const device = storage?.device
  const disposableIncomplete = repositoryMetrics?.disposableIncomplete === true
  const browserIncomplete = device?.browserCacheIncomplete === true
  const repositoryIncomplete = !device && repositoryMetrics?.repositoryIncomplete === true
  const storageIncomplete = !!storage?.dataIncomplete || repositoryIncomplete || browserIncomplete
  const noQuickCache = !!storage?.managed && !disposableIncomplete && !browserIncomplete && storage.cacheBytes === 0 && storage.managed.disposableBytes === 0
  const storageTotal = storage ? storage.dataBytes + storage.cacheBytes + (device ? 0 : (storage.managed?.disposableBytes ?? 0) + (repositoryMetrics?.repositoryBytes ?? 0)) : 0
  const repoBytes = device ? device.repositoryBytes : repositoryMetrics?.repositoryBytes
  const distribution = storage ? [
    ['对话和账号数据', storage.categories.history], ['技能', storage.categories.skills], ['应用管理的工作目录', storage.categories.workspaces],
    ['守护进程运行目录', device?.daemonRunBytes ?? storage.managed?.disposableBytes ?? 0], ['代码仓库缓存', repoBytes ?? 0], ['浏览器网络缓存', storage.cacheBytes],
  ] as const : []
  const settingsLocked = !settings || settingsLoading || saving || clearing || managedBusy || fullBusy || settingsError?.resetDraft === true
  const directory = location?.home ?? location?.path
  const directoryName = directory?.split(/[\\/]/).filter(Boolean).at(-1) ?? '数据目录'
  async function openDirectory() {
    setLocationError('')
    try { await api.openProfileFolder() }
    catch { setLocationError('无法打开数据目录，请重试。') }
  }
  return <section className="machine-storage" aria-label="CrewMesh 数据目录">
    <div className="machine-section-heading">
      <h3><HardDrive size={16} />{directoryName}</h3>
      <div className="storage-actions">
        <Button type="button" className="secondary-button" disabled={locationLoading} onClick={() => void (location ? openDirectory() : refreshLocation())}>
          {location ? '打开目录' : '重新读取目录'}
        </Button>
        <Button type="button" className="secondary-button" onClick={() => setOpen(true)}>管理存储</Button>
      </div>
    </div>
    {locationError && <p className="team-inline-error" role="alert" data-feedback="error">{locationError}</p>}
    {open && <Modal title="管理存储" className="machine-storage-dialog" onClose={() => setOpen(false)}>
      <p className="storage-intro">查看这台设备的应用存储占用并管理可清理内容。</p>
      <div className="storage-dialog-body">
        <div className="storage-actions">
          <Button type="button" className="secondary-button" disabled={loading || saving || clearing || managedBusy || fullBusy}
            onClick={() => { void refresh(); setPolicyRefresh(value => value + 1); void loadSettings(settingsError?.resetDraft === true || !settings) }}><RefreshCw size={14} />重新计算</Button>
          <Button type="button" className="secondary-button" disabled={!storage || saving || clearing || loading || managedBusy || fullBusy || noQuickCache}
            onClick={() => void previewQuickCleanup()}>一键清理缓存</Button>
        </div>
        {!storage && loading && <LoadingSkeleton label="正在统计本机存储…" />}
        {storage && <div className="storage-card"><div className="storage-row"><div><strong>已统计存储占用</strong><small>上次计算 {time(storage.scannedAt)}{storageIncomplete ? ' · 统计不完整' : ''}</small></div><span>{storageIncomplete && storageTotal === 0 ? '暂无法统计' : `${storageIncomplete ? '至少 ' : ''}${bytes(storageTotal)}`}</span></div>
          {loading && <p className="machine-note" role="status" data-feedback="warning">正在重新计算，当前显示上次结果。</p>}
          {storage.dataIncomplete && <p className="machine-note">文件类统计不完整，以下分类显示已确认的部分。</p>}
          {storageTotal > 0 && <div className="storage-distribution" role="img" aria-label={`已统计存储分布：${distribution.map(([name, value]) => `${name} ${name === '浏览器网络缓存' && browserIncomplete ? '暂无法统计' : bytes(value)}`).join('，')}${storageIncomplete ? '；统计不完整' : ''}`}>
            {distribution.map(([name, value], index) => value > 0 && <span key={name} className={`storage-segment storage-segment-${index}`} style={{ width: `${value / storageTotal * 100}%` }} />)}
          </div>}
          {storageTotal > 0 && <div className="storage-legend" aria-label="存储分类图例">{distribution.map(([name, value], index) => value > 0 && <span key={name}><i className={`storage-segment-${index}`} aria-hidden="true" />{name}</span>)}</div>}
          <dl className="storage-breakdown"><div><dt>对话和账号数据</dt><dd>{bytes(storage.categories.history)}</dd></div><div><dt>技能</dt><dd>{bytes(storage.categories.skills)}</dd></div><div><dt>应用管理的工作目录</dt><dd>{bytes(storage.categories.workspaces)}</dd></div><div><dt>浏览器网络缓存</dt><dd>{browserIncomplete ? '暂无法统计' : bytes(storage.cacheBytes)}</dd></div>{device && <div><dt>守护进程运行目录总占用</dt><dd>{bytes(device.daemonRunBytes)}</dd></div>}{storage.managed && <div><dt>其中可丢弃的运行缓存</dt><dd>{disposableIncomplete ? '至少 ' : ''}{bytes(storage.managed.disposableBytes)}</dd></div>}{(repoBytes !== undefined || repositoryIncomplete) && <div><dt>代码仓库缓存{!device && repositoryMetrics?.repositoryCount !== undefined ? `（${repositoryMetrics.repositoryCount} 项）` : ''}{repositoryIncomplete ? ' · 统计不完整' : ''}</dt><dd>{repoBytes === undefined ? '暂无法统计' : `${repositoryIncomplete ? '至少 ' : ''}${bytes(repoBytes)}`}</dd></div>}{storage.freeBytes !== undefined && <div><dt>磁盘可用空间</dt><dd>{bytes(storage.freeBytes)}</dd></div>}</dl>
          <p className="machine-note">{device ? `已统计 ${device.serviceCount} 个服务，跳过符号链接和手动选择的目录；浏览器网络缓存由 Chromium 单独统计。` : '统计当前服务的数据，跳过符号链接、手动选择的目录，最多检查 20,000 项。浏览器网络缓存由 Chromium 单独统计。'}</p></div>}
        <ManagedStorage api={api} storage={storage} refresh={refresh} externalBusy={clearing || saving || loading || fullBusy} onBusyChange={setManagedBusy} policyRefresh={policyRefresh} />
        <div className="storage-card"><div className="storage-row"><div><strong>自动清理浏览器缓存</strong><small>仅清理 Chromium 网络缓存，默认关闭。</small></div><Switch aria-label="启用自动清理浏览器缓存" checked={enabled} onCheckedChange={setEnabled} disabled={settingsLocked} /></div>
          <div className="storage-row"><label htmlFor="cache-hours">清理频率（小时）<small>请输入 1–720 的整数</small></label><Input id="cache-hours" type="number" min={1} max={720} step={1} value={hours} onChange={e => setHours(e.target.value)} disabled={settingsLocked} /></div>
          {settings && <p className="machine-note">上次清理：{time(settings.lastClearedAt)} · 下次清理：{settings.enabled ? time(settings.nextCleanupAt) : '未启用'}</p>}
          {settings?.lastError && <p className="team-inline-error" role="alert" data-feedback="error">上次清理失败：{settings.lastError}</p>}
          {settingsError && <p className="team-inline-error" role="alert" data-feedback="error">{settingsError.detail}</p>}
          <div className="storage-actions"><Button type="button" className="team-primary" disabled={settingsLocked} onClick={() => void save()}>{saving ? '正在保存…' : '保存设置'}</Button></div>
        </div>
        <FullManagedCleanup api={api} refresh={refresh} externalBusy={clearing || saving || loading || managedBusy} onBusyChange={setFullBusy} />
        {error && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}{actionError && <p className="team-inline-error" role="alert" data-feedback="error">{actionError}</p>}{status && <FeedbackNotice message={status} />}
      </div>
    </Modal>}
    {quickPreview && <Modal title="确认一键清理缓存" className="storage-clean-confirm" onClose={() => { if (!clearing) setQuickPreview(undefined) }}><p>预计清理 {quickPreview.managed.cacheCount} 个可丢弃运行缓存（约 {bytes(quickPreview.managed.bytes)}）和浏览器网络缓存（{quickPreview.browserIncomplete ? '大小暂无法统计' : `约 ${bytes(quickPreview.browserBytes)}`}）。</p><p>仅处理已登记且闲置的运行缓存和 Chromium 网络缓存；代码仓库缓存、任务工作目录、对话文本和用户工作目录不会清理。</p><div className="team-actions"><Button type="button" className="secondary-button" disabled={clearing} onClick={() => setQuickPreview(undefined)}>取消</Button><Button type="button" variant="destructive" disabled={clearing || (!quickPreview.managed.cacheCount && !quickPreview.browserBytes && !quickPreview.browserIncomplete)} onClick={() => void clearQuickCleanup()}>{clearing ? '正在清理…' : '确认清理'}</Button></div></Modal>}
  </section>
}



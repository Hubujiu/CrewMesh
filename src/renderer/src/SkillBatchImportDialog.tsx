import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useEffect, useRef, useState } from 'react'
import { Files, FolderOpen, Trash2, Upload } from './ui-kit/icons'
import type { ChangeEvent } from 'react'
import { maxSkillBytes, parseSkillMarkdown, spaceSkillNameKey } from '../../shared/ecosystem'
import type { SpaceSkill, SpaceSkillInput } from '../../shared/ecosystem'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Checkbox } from './ui-kit/Checkbox'
import { Input } from './ui-kit/Input'
import { Select } from './ui-kit/Select'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui-kit/Accordion'
import { SkillFilePreview } from './SkillFilePreview'
import { formatError, formatStorageBytes } from './workspace-ui'
import './skill-batch-import.css'

type Item = { id: string; name: string; bytes: number; file?: File; input?: SpaceSkillInput; selected: boolean; state: 'ready' | 'error' | 'saved'; error?: string; libraryId?: string }
type Destination = 'local' | 'shared'
const maxTotal = 16 * 1024 * 1024

function previewSize(input: SpaceSkillInput) {
  const main = new TextEncoder().encode(input.name + input.description + input.body).length
  return main + (input.supportFiles ?? []).reduce((total, file) => total + file.size, 0)
}

export function SkillBatchImportDialog({ api, snapshot, spaceId, canEdit, canShare, existing, close, changed, openSkill }: {
  api: AssistantApi; snapshot: Snapshot; spaceId: string; canEdit: boolean; canShare: boolean; existing?: SpaceSkill[]; close: () => void; changed: () => void
  openSkill: (destination: Destination, id: string, isCurrent: () => boolean, returnFocus?: HTMLButtonElement) => Promise<void>
}) {
  const accountId = snapshot.account.current?.id ?? ''
  const organizationId = snapshot.workspace.organizationId ?? ''
  const [scope] = useState({ accountId, organizationId, spaceId })
  const scopeRef = useRef({ accountId, organizationId, spaceId, canEdit })
  scopeRef.current = { accountId, organizationId, spaceId, canEdit }
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const [items, setItems] = useState<Item[]>([])
  const [destination, setDestination] = useState<Destination>('local')
  const [destinationLocked, setDestinationLocked] = useState(false)
  const filePicker = useRef<HTMLInputElement>(null)
  const [working, setWorking] = useState(false)
  const [message, setMessage] = useState('')
  const contextChanged = accountId !== scope.accountId || organizationId !== scope.organizationId || spaceId !== scope.spaceId || !canEdit
  const contextValid = () => { const current = scopeRef.current; return alive.current && current.accountId === scope.accountId && current.organizationId === scope.organizationId && current.spaceId === scope.spaceId && current.canEdit }
  const destinationReady = destination === 'shared' ? canShare : !!existing
  const savedThisSession = useRef(new Map<string, string>())
  const selectedReady = items.filter(item => item.selected && item.input && item.state !== 'saved')
  const duplicateKeys = new Set(selectedReady.map(item => spaceSkillNameKey(item.input!.name)).filter((name, index, names) => names.indexOf(name) !== index))
  const conflict = (item: Item) => {
    if (!item.input) return false
    const name = spaceSkillNameKey(item.input.name)
    const ownLibraryId = destination === 'shared' ? item.id : `local-${item.id}`
    const inLibrary = destination === 'shared'
      ? snapshot.workspace.sharedSpaceSkills?.some(skill => skill.spaceId === spaceId && skill.id !== ownLibraryId && spaceSkillNameKey(skill.name) === name)
      : existing?.some(skill => skill.libraryId !== ownLibraryId && spaceSkillNameKey(skill.name) === name)
    return duplicateKeys.has(name) || inLibrary ||
      [...savedThisSession.current].some(([id, savedName]) => id !== ownLibraryId && savedName === name)
  }

  async function parse(file: File): Promise<SpaceSkillInput> {
    const archive = /\.(zip|skill)$/i.test(file.name)
    if ((!archive && file.name.toUpperCase() !== 'SKILL.MD') || file.size > (archive ? 1024 * 1024 : maxSkillBytes)) throw new Error('请选择 16 KB 以内的 SKILL.md，或 1 MB 以内的 .skill 或 ZIP 技能包。')
    const bytes = new Uint8Array(await file.arrayBuffer())
    const parsed = archive ? await api.parseSkillArchive(bytes) : parseSkillMarkdown(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    if (!parsed.name.trim() || !parsed.body.trim()) throw new Error('技能须包含名称和指令正文。')
    return parsed
  }

  const batchBytes = items.reduce((total, item) => total + item.bytes, 0)
  function withinLimit(count: number, bytes: number) {
    if (count <= 64 && bytes <= maxTotal) return true
    setMessage('每批最多 64 个技能，解包后的总大小不得超过 16 MB。')
    return false
  }

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (!files.length || working || !contextValid()) return
    const count = items.length + files.length
    if (!withinLimit(count, batchBytes + files.reduce((total, file) => total + file.size, 0))) return
    setWorking(true)
    setMessage('')
    try {
      const parsed: Item[] = []
      let bytes = batchBytes
      for (const file of files) {
        if (!contextValid()) return
        const source = { id: crypto.randomUUID(), file, name: file.name, bytes: file.size }
        let item: Item
        try {
          const input = await parse(file)
          item = { ...source, bytes: Math.max(file.size, previewSize(input)), input, selected: true, state: 'ready' }
        } catch (reason) { item = { ...source, selected: false, state: 'error', error: formatError(reason) } }
        bytes += item.bytes
        if (!contextValid() || !withinLimit(count, bytes)) return
        parsed.push(item)
      }
      setItems(previous => [...previous, ...parsed])
    } finally {
      if (alive.current) setWorking(false)
    }
  }

  async function chooseFolder() {
    if (working || !contextValid() || !withinLimit(items.length + 1, batchBytes)) return
    setWorking(true)
    setMessage('')
    try {
      const preview = await api.chooseSpaceSkillFolder(spaceId)
      if (!preview || !contextValid()) return
      const bytes = previewSize(preview.input)
      if (withinLimit(items.length + 1, batchBytes + bytes)) setItems(previous => [...previous,
        { id: crypto.randomUUID(), ...preview, bytes, selected: true, state: 'ready' }])
    } catch (reason) {
      if (contextValid()) setMessage(formatError(reason))
    } finally {
      if (alive.current) setWorking(false)
    }
  }

  async function retryParse(item: Item) {
    if (!item.file || working || !contextValid()) return
    setWorking(true); setMessage('')
    try {
      const input = await parse(item.file)
      const bytes = Math.max(item.file.size, previewSize(input))
      if (contextValid() && withinLimit(items.length, batchBytes - item.bytes + bytes)) {
        setItems(previous => previous.map(value => value.id === item.id ? { ...value, bytes, input, selected: true, state: 'ready', error: undefined } : value))
      }
    } catch (reason) {
      if (contextValid()) setItems(previous => previous.map(value => value.id === item.id ? { ...value, error: formatError(reason) } : value))
    }
    finally { if (alive.current) setWorking(false) }
  }
  async function openDetails(id: string, returnFocus?: HTMLButtonElement) {
    if (!contextValid()) { setMessage('账号、组织、空间或权限已变更，请关闭后重试。'); return }
    setWorking(true); setMessage('')
    try { await openSkill(destination, id, contextValid, returnFocus) } catch (reason) { if (alive.current) setMessage(`技能已保存，打开详情失败：${formatError(reason)}`) }
    finally { if (alive.current) setWorking(false) }
  }
  async function upload() {
    if (working || contextChanged || !destinationReady || !scope.accountId || !scope.organizationId || !api.saveSpaceSkillBatchItem || !selectedReady.length || selectedReady.some(conflict)) return
    setDestinationLocked(true)
    setWorking(true); setMessage('')
    let singleResult: string | undefined
    for (const item of selectedReady) {
      if (!contextValid()) { if (alive.current) setMessage('账号、组织、空间或权限已变更，剩余项目未上传。'); break }
      try {
        const input = item.input!
        const id = destination === 'shared'
          ? (await api.workspaceCommand({ type: 'spaceSkill.upload', spaceId: scope.spaceId, requestId: item.id,
            ifActorId: scope.accountId, ifOrganizationId: scope.organizationId, input })).id
          : (await api.saveSpaceSkillBatchItem(scope.spaceId, scope.accountId, scope.organizationId, item.id, input)).libraryId
        if (!id) throw new Error('无法确认技能已保存，请重试。')
        if (contextValid()) {
          savedThisSession.current.set(id, spaceSkillNameKey(input.name))
          setItems(previous => previous.map(value => value.id === item.id ? { ...value, state: 'saved', selected: false, error: undefined, libraryId: id } : value))
          if (destination === 'local') changed()
          if (items.length === 1) singleResult = id
        }
      } catch (reason) { if (alive.current) { setItems(previous => previous.map(value => value.id === item.id ? {...value,state:'error',error:formatError(reason)} : value)); changed() } }
    }
    if (alive.current) { setWorking(false); if (singleResult && contextValid()) void openDetails(singleResult) }
  }
  return <Modal title="上传技能文件" className="skill-batch-dialog" onClose={() => { if (!working) close() }}>
    <div className="skill-batch-body">
      <p>选择包含 SKILL.md 的文件夹，或添加 SKILL.md、.skill 和 ZIP 文件。</p>
      {canShare && <label className="skill-batch-destination">保存至<Select aria-label="技能保存位置" value={destination} disabled={working || contextChanged || destinationLocked} onChange={event => {
        setDestination(event.target.value === 'shared' ? 'shared' : 'local')
        setMessage('')
      }}><option value="local">本机技能库</option><option value="shared">空间共享技能</option></Select></label>}
      <p className="team-muted">{destination === 'shared' ? '空间成员可查看完整技能包，Agent 管理者可将它绑定到 Agent。' : '保存后可在此设备为当前空间的 Agent 绑定。'}</p>
      <div className="skill-batch-picker">
        <Button type="button" variant="outline" data-initial-focus disabled={working || contextChanged || !destinationReady} onClick={() => filePicker.current?.click()}>
          <Files size={15} aria-hidden="true" />选择技能文件
        </Button>
        <Button type="button" variant="outline" disabled={working || contextChanged || !destinationReady} onClick={() => void chooseFolder()}>
          <FolderOpen size={15} aria-hidden="true" />选择技能文件夹
        </Button>
        <Input ref={filePicker} type="file" className="skill-batch-file-input" aria-label="选择技能文件" accept=".md,.skill,.zip"
          multiple disabled={working || contextChanged || !destinationReady} onChange={choose} />
        <small>每批最多 64 个技能，解包后共 16 MB。</small>
      </div>
      {!destinationReady && <p role="status" data-feedback="warning">当前无法保存到所选技能库。</p>}
      {contextChanged && <p className="team-error" role="alert" data-feedback="error">账号、组织、空间或权限已变更，请关闭后重新选择。</p>}
      {!api.saveSpaceSkillBatchItem && <p className="team-error" role="alert" data-feedback="error">当前客户端不支持批量上传，请使用单个文件导入。</p>}
      {message && <p className="team-error" role="alert" data-feedback="error">{message}</p>}
      {!!items.length && <p role="status" data-feedback="warning">本批：已上传 {items.filter(item => item.state === 'saved').length} 项 · 失败 {items.filter(item => item.state === 'error').length} 项 · 待处理 {items.filter(item => item.state === 'ready').length} 项</p>}
      {!!items.length && <div className="skill-batch-list" aria-label="选中的技能">{items.map(item => <section key={item.id} className="skill-batch-item">
        <div className="skill-batch-row"><Checkbox aria-label={`选择 ${item.input?.name ?? item.name}`} checked={item.selected} disabled={working || contextChanged || !item.input || item.state === 'saved'} onCheckedChange={checked => setItems(previous => previous.map(value => value.id === item.id ? { ...value, selected: checked === true } : value))} />
          <span><strong>{item.input?.name ?? item.name}</strong><small>{item.name} · {formatStorageBytes(item.bytes)}</small><span data-feedback={item.state === 'saved' ? 'success' : item.state === 'error' ? 'error' : 'info'}>{item.state === 'saved' ? '已上传' : item.state === 'error' ? '失败' : '待上传'}</span></span>
          {item.state === 'saved' && item.libraryId && <Button type="button" size="sm" variant="outline" disabled={working || contextChanged} onClick={event => void openDetails(item.libraryId!, event.currentTarget)}>查看技能</Button>}
          {!item.input && item.file && <Button type="button" size="sm" variant="outline" disabled={working || contextChanged} onClick={() => void retryParse(item)}>重新解析</Button>}
          {item.state !== 'saved' && <Button type="button" size="sm" mode="icon" variant="ghost" aria-label={`移出 ${item.input?.name ?? item.name}`} title="移出上传列表"
            disabled={working || contextChanged} onClick={() => {
              setItems(previous => previous.filter(value => value.id !== item.id))
              setMessage('')
            }}><Trash2 size={14} aria-hidden="true" /></Button>}
        </div>
        {item.selected && conflict(item) && <p className="team-error" role="alert" data-feedback="error">名称与已选项目或技能库重复，请取消选择或更换文件。</p>}
        {item.error && <p className="team-error" role="alert" data-feedback="error">{item.error}{item.input && '；可再次上传重试。'}</p>}
        {item.input && <Accordion type="single" collapsible><AccordionItem value="preview"><AccordionTrigger aria-label={`预览 ${item.input.name}`}>预览内容</AccordionTrigger>
          <AccordionContent>{item.input.description && <p>{item.input.description}</p>}<SkillFilePreview body={item.input.body} files={item.input.supportFiles} /></AccordionContent></AccordionItem></Accordion>}
      </section>)}</div>}
      <div className="team-actions"><Button type="button" variant="outline" disabled={working} onClick={close}>{items.some(item => item.state === 'saved') ? '关闭' : '取消'}</Button><Button type="button" variant="primary" disabled={working || contextChanged || !destinationReady || !api.saveSpaceSkillBatchItem || !scope.accountId || !scope.organizationId || !selectedReady.length || selectedReady.some(conflict)} onClick={() => void upload()}><Upload size={15} aria-hidden="true" />{working ? '处理中…' : selectedReady.length ? `上传所选（${selectedReady.length}）` : '上传所选'}</Button></div>
    </div>
  </Modal>
}

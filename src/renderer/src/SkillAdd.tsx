import type { AssistantApi } from '../../shared/application-api'
import { SkillFilePreview } from './SkillFilePreview'
import { useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ChevronDown, Plus } from './ui-kit/icons'
import type { SpaceSkill, SpaceSkillInput } from '../../shared/ecosystem'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Textarea } from './ui-kit/Textarea'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Modal } from './Modal'
import { formatError } from './workspace-ui'
import './skill-add.css'

export type SkillAddOption = { id: string; label: string; description: string; icon: ReactNode; action: () => void; transfersFocus?: boolean }
export function SkillAddMenu({ options, disabled, label = '添加技能' }: { options: SkillAddOption[]; disabled?: boolean; label?: string }) {
  const transferFocus = useRef(false)
  return <DropdownMenu modal={false}>
    <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="sm" disabled={disabled}><Plus size={15} />{label}<ChevronDown size={13} /></Button></DropdownMenuTrigger>
    <DropdownMenuContent className="skill-add-menu" align="end" aria-label={`${label}来源`}
      onCloseAutoFocus={event => { if (transferFocus.current) { event.preventDefault(); transferFocus.current = false } }}>
      {options.map(option => <DropdownMenuItem key={option.id} textValue={option.label} className="skill-add-menu-item" onSelect={() => {
        transferFocus.current = !!option.transfersFocus
        option.action()
      }}><span className="skill-add-menu-icon">{option.icon}</span><span><strong>{option.label}</strong><small>{option.description}</small></span></DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>
}

type UrlPreview = SpaceSkillInput & { sourceUrl: string; additionalFiles: number; descriptionTruncated?: boolean }
export function SkillUrlImportDialog({ api, spaceId, close, saved, agentDraft = false }: { api: AssistantApi; spaceId: string; close: () => void; saved: (skill: SpaceSkill) => void; agentDraft?: boolean }) {
  const [url, setUrl] = useState('')
  const [preview, setPreview] = useState<UrlPreview>()
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  async function fetchPreview(event: FormEvent) {
    event.preventDefault()
    if (working || !url.trim()) return
    setWorking(true); setError(''); setPreview(undefined)
    try { setPreview(await api.previewSkillUrlImport(spaceId, url.trim())) }
    catch (reason) { setError(formatError(reason)) }
    finally { setWorking(false) }
  }
  async function save() {
    if (!preview || working || !preview.name.trim() || !preview.body.trim()) return
    setWorking(true); setError('')
    try { saved(await api.saveSpaceSkill(spaceId, { name: preview.name, description: preview.description, body: preview.body, sourceUrl: preview.sourceUrl, supportFiles: preview.supportFiles })) }
    catch (reason) { setError(formatError(reason)) }
    finally { setWorking(false) }
  }
  return <Modal title="通过 URL 导入技能" onClose={() => { if (!working) close() }} className="runtime-skill-dialog skill-url-dialog">
    <form className="skill-url-form" onSubmit={fetchPreview}>
      <div className="agent-fields skill-url-body">
      <label className="agent-field">Skills.sh 技能地址<Input type="url" data-initial-focus value={url} disabled={working} required maxLength={2048}
        placeholder="https://skills.sh/vercel-labs/skills/find-skills" onChange={event => { setUrl(event.target.value); setPreview(undefined); setError('') }} /></label>
      <p className="skill-add-note">支持 Skills.sh 的具体技能页面。请先预览内容；Skills.sh 快照可能不包含全部源文件。{agentDraft && '保存后还需保存 Agent 配置。'}</p>
      <Button type="submit" className="secondary-button" disabled={working || !url.trim()}>{working && !preview ? '正在读取…' : '预览技能'}</Button>
      {preview && <><p className="skill-add-note">来源：<span className="skill-add-source">{preview.sourceUrl}</span>{preview.additionalFiles > 0 && ` · ${preview.additionalFiles} 个支持文件`}</p>
        <label className="agent-field">名称<Input required maxLength={80} value={preview.name} disabled={working} onChange={event => setPreview({ ...preview, name: event.target.value })} /></label>
        {preview.descriptionTruncated && <p className="skill-add-note">简介已缩短至 240 字符，可参照来源核对。</p>}<label className="agent-field">简介<Input maxLength={240} value={preview.description} disabled={working} onChange={event => setPreview({ ...preview, description: event.target.value })} /></label>
        <SkillFilePreview body={preview.body} files={preview.supportFiles} disabled={working} onBodyChange={body => setPreview({ ...preview, body })} /></>}
      {error && <p role="alert" className="team-error" data-feedback="error">{error}</p>}
      </div>
      <footer className="agent-dialog-actions skill-url-footer"><Button type="button" className="secondary-button" disabled={working} onClick={close}>取消</Button>
        <Button type="button" className="agent-primary" disabled={working || !preview?.name.trim() || !preview.body.trim()} onClick={() => void save()}>{working && preview ? '正在保存…' : '保存技能'}</Button></footer>
    </form>
  </Modal>
}

export function SkillManualCreateDialog({ api, spaceId, close, saved }: { api: AssistantApi; spaceId: string; close: () => void; saved: (skill: SpaceSkill) => void }) {
  const [input, setInput] = useState<SpaceSkillInput>({ name: '', description: '', body: '' })
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault(); if (pending || !input.name.trim() || !input.body.trim()) return
    setPending(true); setError('')
    try { saved(await api.saveSpaceSkill(spaceId, input)) } catch (reason) { setError(formatError(reason)) } finally { setPending(false) }
  }
  return <Modal title="手动创建技能" onClose={() => { if (!pending) close() }} className="runtime-skill-dialog">
    <form className="agent-fields" onSubmit={submit}>
      <label className="agent-field">名称<Input data-initial-focus required maxLength={80} value={input.name} onChange={event => setInput({ ...input, name: event.target.value })} /></label>
      <label className="agent-field">简介<Input maxLength={240} value={input.description} onChange={event => setInput({ ...input, description: event.target.value })} /></label>
      <label className="agent-field">SKILL.md 正文<Textarea rows={9} required value={input.body} onChange={event => setInput({ ...input, body: event.target.value })} /></label>
      <p className="skill-add-note">保存到此电脑的空间技能库后，还需保存 Agent 配置。</p>
      {error && <p role="alert" className="team-error" data-feedback="error">{error}</p>}
      <footer className="agent-dialog-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={close}>取消</Button>
        <Button type="submit" className="agent-primary" disabled={pending || !input.name.trim() || !input.body.trim()}>保存并添加</Button></footer>
    </form>
  </Modal>
}



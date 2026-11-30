import { useMemo, useState } from 'react'
import { File, FileText, Folder } from './ui-kit/icons'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui-kit/Accordion'
import { Button } from './ui-kit/Button'
import { Textarea } from './ui-kit/Textarea'
import './skill-files.css'

// Read-only support file data returned by the skill import and library APIs.
export type SkillPreviewFile = { path: string; encoding: 'utf8' | 'base64'; content: string; size: number }
type Node = { folders: Map<string, Node>; files: SkillPreviewFile[] }
function makeTree(files: SkillPreviewFile[]): Node {
  const root: Node = { folders: new Map(), files: [] }
  for (const file of files) {
    const parts = file.path.split('/')
    let node = root
    for (const part of parts.slice(0, -1)) {
      let child = node.folders.get(part)
      if (!child) { child = { folders: new Map(), files: [] }; node.folders.set(part, child) }
      node = child
    }
    node.files.push(file)
  }
  return root
}
function Directory({ node, selected, select, prefix = '' }: { node: Node; selected: string; select: (path: string) => void; prefix?: string }) {
  const folders = [...node.folders.entries()].sort(([a], [b]) => a.localeCompare(b))
  const files = [...node.files].sort((a, b) => a.path === 'SKILL.md' ? -1 : b.path === 'SKILL.md' ? 1 : a.path.localeCompare(b.path))
  return <>
    {files.map(file => <Button type="button" key={file.path} className="skill-file-entry" aria-pressed={selected === file.path} onClick={() => select(file.path)} title={file.path}>
      <FileText size={15} /><span>{file.path.split('/').at(-1)}</span>
    </Button>)}
    {!!folders.length && <Accordion type="multiple" defaultValue={folders.map(([name]) => name)} className="skill-file-folders">
      {folders.map(([name, child]) => <AccordionItem key={name} value={name}>
        <AccordionTrigger><Folder size={15} /><span>{name}</span></AccordionTrigger>
        <AccordionContent><div className="skill-file-folder-contents"><Directory node={child} selected={selected} select={select} prefix={`${prefix}${name}/`} /></div></AccordionContent>
      </AccordionItem>)}
    </Accordion>}
  </>
}

export function SkillFilePreview({ body, files = [], onBodyChange, disabled = false }: {
  body: string; files?: readonly SkillPreviewFile[]; onBodyChange?: (body: string) => void; disabled?: boolean
}) {
  const [selected, setSelected] = useState('SKILL.md')
  const entries = useMemo(() => [{ path: 'SKILL.md', encoding: 'utf8' as const, content: body, size: new TextEncoder().encode(body).length }, ...files.filter(file => file.path !== 'SKILL.md')], [body, files])
  const tree = useMemo(() => makeTree(entries), [entries])
  const current = entries.find(item => item.path === selected) ?? entries[0]
  return <section className="skill-files" aria-label="技能文件预览">
    <div className="skill-files-heading"><strong>文件预览</strong><span>{entries.length} 个文件</span></div>
    <div className="skill-files-layout">
      <nav className="skill-file-tree" aria-label="技能文件"><Directory node={tree} selected={current.path} select={setSelected} /></nav>
      <div className="skill-file-preview">
        <div className="skill-file-preview-title"><File size={15} /><span title={current.path}>{current.path}{current.path === 'SKILL.md' ? ' · 正文' : ''}</span><small>{current.path === 'SKILL.md' ? '正文 ' : ''}{current.size} 字节</small></div>
        {current.path === 'SKILL.md' && onBodyChange
          ? <label className="skill-file-edit">预览 SKILL.md 正文<Textarea aria-label="预览 SKILL.md 正文" rows={9} required value={body} disabled={disabled} onChange={event => onBodyChange(event.target.value)} /></label>
          : current.encoding === 'utf8' ? <pre>{current.content}</pre> : <p className="skill-file-binary">二进制文件（{current.size} 字节），不提供文本预览。</p>}
      </div>
    </div>
  </section>
}


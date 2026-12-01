import type { LocalMachineInfo } from '../../shared/application-api'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui-kit/Accordion'
import { Table, TableBody, TableCell, TableRow } from './ui-kit/Table'
import './development-environments.css'

const names = ['bun', 'node', 'npm', 'python', 'uv', 'git'] as const

export function DevelopmentEnvironments({ info, defaultOpen = true }: { info?: LocalMachineInfo; defaultOpen?: boolean }) {
  const found = names.filter(name => info?.tools[name])
  return <section className="development-environments" aria-label="开发环境">
    <Accordion type="single" collapsible defaultValue={defaultOpen ? 'environments' : ''}>
      <AccordionItem value="environments">
        <AccordionTrigger><span className="development-environments-heading"><strong>开发环境</strong><span data-feedback="warning">{info ? `${found.length} 个环境${found.length ? ` · ${found.join(', ')}` : ''}` : '检测结果不可用'}</span></span><span className="development-environments-count">{info ? found.length : '—'}</span></AccordionTrigger>
        <AccordionContent>
          <div className="development-environments-content">
            {info ? found.length ? <Table wrapperProps={{ 'aria-label': '开发环境列表' }}><TableBody>{found.map(name => <TableRow key={name}><TableCell className="development-environments-name"><strong>{name}</strong><span>PATH</span></TableCell><TableCell><dl><div><dt>版本</dt><dd>{info.toolVersions ? info.toolVersions[name] || '无法获取' : '尚未检测'}</dd></div><div><dt>路径</dt><dd className="development-environments-path">{info.toolPaths[name]}</dd></div></dl></TableCell></TableRow>)}</TableBody></Table> : <p className="machine-note">PATH 中未找到开发环境。</p> : <p className="machine-note" data-feedback="error">无法读取本机信息。</p>}
          </div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  </section>
}

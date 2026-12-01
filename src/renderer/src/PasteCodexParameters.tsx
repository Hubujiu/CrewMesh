import { useState } from 'react'
import { parseAgentLaunchParameters } from '../../shared/agent-local-runtime'
import { codexParameterKeys, codexParameterOptions, codexValueParameters } from '../../shared/codex-launch'
import type { CodexLaunchParameter } from '../../shared/codex-launch'
import { copilotParameterOptions, parseCopilotParameter } from '../../shared/copilot-launch'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Select } from './ui-kit/Select'
import { Textarea } from './ui-kit/Textarea'

type ParameterEditorProps = { parameters: CodexLaunchParameter[]; change: (parameters: CodexLaunchParameter[]) => void; disabled?: boolean; copilot?: boolean }
const labels: Record<string, string> = {
  model_reasoning_effort: '推理强度', model_verbosity: '回答详细程度', model_reasoning_summary: '推理摘要', personality: '回答风格',
  plan_mode_reasoning_effort: '计划推理强度', 'features.fast_mode': '允许快速模式', service_tier: '服务层级',
  model_context_window: '上下文窗口', model_auto_compact_token_limit: '自动压缩阈值', model_post_turn_compact_threshold_percent: '回合结束压缩比例',
  compact_prompt: '压缩提示词', tool_output_token_limit: '工具输出 Token 上限', project_doc_max_bytes: '项目说明字节上限',
  project_doc_fallback_filenames: '项目说明候选文件', 'log-level': '日志级别', 'no-color': '纯文本输出',
}
const valuePlaceholders = { filenames: '["TEAM NOTES.md"]', tier: '例如 default', integer: '输入整数', text: '输入压缩提示词' }

export function RuntimeParameterEditor({ parameters, change, disabled, copilot = false, agent = false }: ParameterEditorProps & { agent?: boolean }) {
  const options: Record<string, readonly string[]> = copilot ? copilotParameterOptions : codexParameterOptions
  const keys = copilot ? Object.keys(options) : codexParameterKeys
  const prefix = agent ? 'Agent ' : ''
  const removeLabel = agent ? '删除 Agent 配置项' : '删除配置项'
  function update(index: number, row: CodexLaunchParameter) {
    change(parameters.map((current, i) => i === index ? row : current))
  }
  return <>
    {parameters.map((row, index) => {
      const kind = copilot ? undefined : codexValueParameters[row.key]
      const valueLabel = `${prefix}配置值 ${index + 1}`
      return <div className="codex-setting-inputs" key={index}>
        <Select aria-label={`${prefix}配置项 ${index + 1}`} value={row.key} disabled={disabled} onChange={event => update(index, { key: event.target.value, value: '' })}>
          <option value="">选择配置项</option>
          {keys.map(key => <option key={key} value={key} disabled={parameters.some((item, i) => i !== index && item.key === key)}>{labels[key]} ({key})</option>)}
        </Select>
        {kind ? <Input aria-label={valueLabel} value={row.value} disabled={disabled}
          placeholder={valuePlaceholders[kind.kind]}
          inputMode={kind.kind === 'integer' ? 'numeric' : undefined}
          onChange={event => update(index, { ...row, value: event.target.value })} /> :
          <Select aria-label={valueLabel} value={row.value} disabled={disabled} onChange={event => update(index, { ...row, value: event.target.value })}>
            <option value="">选择值</option>{(options[row.key] ?? []).map(value => <option key={value} value={value}>{value}</option>)}
          </Select>}
        <Button type="button" className="secondary-button" aria-label={`${removeLabel} ${index + 1}`} disabled={disabled}
          onClick={() => change(parameters.filter((_, i) => i !== index))}>删除</Button>
      </div>
    })}
    <Button type="button" className="secondary-button" disabled={disabled || parameters.length >= keys.length}
      onClick={() => change([...parameters, { key: '', value: '' }])}>＋ 添加配置</Button>
    <PasteCodexParameters parameters={parameters} change={change} disabled={disabled} copilot={copilot} />
  </>
}

function PasteCodexParameters({ parameters, change, disabled, copilot = false }: ParameterEditorProps) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  function apply() {
    try {
      if (!text.trim()) throw new Error('请输入至少一行配置。')
      const merged = new Map(parameters.filter(row => row.key).map(row => [row.key, row]))
      text.split(/\r?\n/).forEach((line, index) => {
        if (!line.trim()) return
        try {
          const [entry] = copilot ? parseCopilotParameter(line) : parseAgentLaunchParameters(line)
          merged.set(entry.key, entry)
        } catch (error) { throw new Error(`第 ${index + 1} 行 · ${error instanceof Error ? error.message : '配置格式无效。'}`) }
      })
      change([...merged.values()]); setText(''); setError(''); setOpen(false)
    } catch (e) { setError(e instanceof Error ? e.message : '配置格式无效。') }
  }
  return <div className="codex-paste">
    <Button type="button" className="secondary-button" disabled={disabled} onClick={() => { setOpen(!open); setError('') }}>{open ? '取消粘贴' : '批量粘贴配置'}</Button>
    {open && <div className="codex-paste-editor"><label>每行输入一项配置<Textarea aria-label={copilot ? '批量粘贴 Copilot 配置' : '批量粘贴 Codex 配置'} rows={4} maxLength={24_000} spellCheck={false} value={text} onChange={event => { setText(event.target.value); setError('') }} placeholder={copilot ? '--log-level warning\n--no-color' : 'model_reasoning_effort=high\n-c model_context_window=128000\ncompact_prompt="Preserve project decisions"'} /></label><p className="machine-note">{copilot ? '支持 key=value 或 --key value。' : '支持 key=value、-c / --config。含空格的值请加引号。'}同名项以后输入的值为准。</p>{error && <p className="team-inline-error" role="alert" data-feedback="error">{error}</p>}<Button type="button" className="secondary-button" disabled={disabled} onClick={apply}>应用到草稿</Button></div>}
  </div>
}

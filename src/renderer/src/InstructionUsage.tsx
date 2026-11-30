import { useEffect, useRef, useState } from 'react'
import { useUiLanguage } from './ui-language'
import './instruction-usage.css'

type TokenCount = number | null | undefined

export function useInstructionTokenCount(value: string): TokenCount {
  const body = value.trim()
  const [result, setResult] = useState<{ body: string; tokens: number | null }>()
  const worker = useRef<Worker>(null)
  const sequence = useRef(0)

  useEffect(() => () => {
    worker.current?.terminate()
    worker.current = null
  }, [])

  useEffect(() => {
    if (!body || body === result?.body) return
    const id = ++sequence.current
    const timer = window.setTimeout(async () => {
      const complete = (tokens: number | null) => {
        if (sequence.current === id) setResult({ body, tokens })
      }
      let instance = worker.current
      const fail = () => {
        instance?.terminate()
        if (worker.current === instance) worker.current = null
        complete(null)
      }
      try {
        if (!instance) {
          const { default: TokenizerWorker } = await import('./instruction-tokenizer.worker?worker&inline')
          if (sequence.current !== id) return
          instance = new TokenizerWorker()
          worker.current = instance
        }
        instance.onmessage = ({ data }: MessageEvent<{ id: number; tokens: number | null }>) => {
          if (data.id === id) complete(data.tokens)
        }
        instance.onerror = fail
        instance.postMessage({ id, body })
      } catch { fail() }
    }, 160)
    return () => {
      sequence.current++
      window.clearTimeout(timer)
    }
  }, [body, result?.body])

  if (!body) return 0
  return result?.body === body ? result.tokens : undefined
}

export function InstructionUsage({ value, limit, tokens }: { value: string; limit: number; tokens: TokenCount }) {
  const { language, t } = useUiLanguage()
  const label = tokens === undefined ? t('正在计算 Token…', 'Counting tokens…')
    : tokens === null ? t('Token 暂不可用', 'Token count unavailable')
    : tokens === 0 ? t('0 Token', '0 tokens')
    : t(`≈ ${tokens.toLocaleString(language)} Token`, `≈ ${tokens.toLocaleString(language)} tokens`)
  return <small className="instruction-usage">
    <span className="instruction-token-count" title={t('指令正文按 o200k_base 编码估算', 'Instruction text estimated using o200k_base')}>{label}</span>
    <span>{value.length.toLocaleString(language)} / {limit.toLocaleString(language)} {t('字符', 'characters')}</span>
  </small>
}

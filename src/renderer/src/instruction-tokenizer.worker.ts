/// <reference lib="webworker" />

import { countTokens, setMergeCacheSize } from 'gpt-tokenizer/encoding/o200k_base'

const worker = self as unknown as DedicatedWorkerGlobalScope
const options = { disallowedSpecial: new Set<string>() }
setMergeCacheSize(0)

worker.onmessage = ({ data }: MessageEvent<{ id: number; body: string }>) => {
  let tokens: number | null = null
  try { tokens = countTokens(data.body, options) }
  catch { /* Keep the character counter usable if tokenization fails. */ }
  worker.postMessage({ id: data.id, tokens })
}

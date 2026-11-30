import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { builtinModules } from 'node:module'
import { mkdtemp } from 'node:fs/promises'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const directory = await mkdtemp(join(tmpdir(), 'tapd-test-'))
const bundle = join(directory, 'parser.cjs')
await build({ configFile: false, logLevel: 'silent', build: { target: 'node22', outDir: directory, lib: { entry: 'src/main/tapd-workbook.ts', formats: ['cjs'], fileName: () => 'parser.cjs' }, rollupOptions: { external: builtinModules.flatMap(name => [name, 'node:' + name]) } } })
const { previewTapdWorkbook } = await import(pathToFileURL(bundle).href)
const input = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
const sample = Buffer.from('UEsDBBQAAAAIAMljd115CEmGfwAAAKIAAAAPAAAAeGwvd29ya2Jvb2sueG1sNY7BDsIgEER/peED3NaDBwKcvPTsFyBdhLSwzS5GP1809jRvZjLJmBfxeidah3fZqmi2KrW2awAJCYuXE+1YexeJi2/d8gMoxhzwSuFZsDY4j+MFGDffMlVJeRfljCTEJn8dqi9o1e3Lkxp+2bxY1Zl17sDzMilwBo4ZHL/cB1BLAwQUAAAACADJY3dd1MStWT8AAABXAAAAGgAAAHhsL19yZWxzL3dvcmtib29rLnhtbC5yZWxzswlKzUksyczPK87ILCi2s0HmKnim2CoVeaYYKimEJBalp5bYKpXnF2UXZ6SmlhTrgylDvYrcHCV9Oxt9VHMAUEsDBBQAAAAIAMljd12HiV4wtwAAAIQBAAAYAAAAeGwvd29ya3NoZWV0cy9zaGVldDEueG1ssynPL8ouzkhNLbGzAVMuiSWJdjZF+eUKRbZKhkp2NskghqOhkkKJrVJmXk5mXmpwSRFQPLPYzqbE7uWchmcbm54taH+5aIaNPtAQfZC4fjJUnxMufZ4uWFQ747RlUcuLdQuf7ml4urwbVZ8+0KVw5xrBnWuEw6AnO9Y+m9auoJaYW2CtUJJaXILNzbg0GxqAoImFgaGFmZmhhaGRmTE2T4BcUWZnYmpkaWSjX4bsTH2kENZHBDwAUEsBAhQAFAAAAAgAyWN3XXkISYZ/AAAAogAAAA8AAAAAAAAAAAAAAIABAAAAAHhsL3dvcmtib29rLnhtbFBLAQIUABQAAAAIAMljd13UxK1ZPwAAAFcAAAAaAAAAAAAAAAAAAACAAawAAAB4bC9fcmVscy93b3JrYm9vay54bWwucmVsc1BLAQIUABQAAAAIAMljd12HiV4wtwAAAIQBAAAYAAAAAAAAAAAAAACAASMBAAB4bC93b3Jrc2hlZXRzL3NoZWV0MS54bWxQSwUGAAAAAAMAAwDLAAAAEAIAAAAA', 'base64')
test('reads XLSX text IDs, Unicode and Excel dates', async () => {
  const result = await previewTapdWorkbook({ bytes: input(sample), kind: 'story', projectId: '10104801' })
  assert.equal(result.items[0].title, '中文 & test')
  assert.equal(result.items[0].startDate, '2024-01-01')
  assert.equal(result.items[0].external.id, '10104801:story:1010104801866181263')
})
test('reads CSV bug IDs and provides scoped or file-only dedup', async () => {
  const bytes = Buffer.from('标题,ID\n问题,1010104801866181263')
  const scoped = await previewTapdWorkbook({ bytes: input(bytes), kind: 'bug', projectId: '10104801' })
  assert.match(scoped.items[0].external.url, /bugtrace\/bugs\/view/)
  const unscoped = await previewTapdWorkbook({ bytes: input(bytes), kind: 'bug' })
  assert.equal(unscoped.items[0].external.provider, 'tapd-file')
})
test('rejects malformed workbook and mismatched item links', async () => {
  await assert.rejects(previewTapdWorkbook({ bytes: input(Buffer.from('PKbad')), kind: 'story' }))
  const bytes = Buffer.from('标题,链接\n问题,https://www.tapd.cn/10104801/bugtrace/bugs/view/1010104801866181263')
  const result = await previewTapdWorkbook({ bytes: input(bytes), kind: 'story' })
  assert.equal(result.items.length, 0); assert.match(result.errors[0], /类型/)
})
test('rejects rounded numeric IDs and formula cells', async () => {
  const bytes = Buffer.from('UEsDBBQAAAAIAOljd13N9BJBbgAAAIgAAAAPAAAAeGwvd29ya2Jvb2sueG1sNY0xDsMgDAC/EvGAOu3QARGmLn0GJaagBIxsR+3zkyGZTqcbzv2Ilw/RMvzr2sTyZLJqtwASM9YgN+rYjpaIa9BD+QuUUon4orhVbAqPcXwC4xq0UJNcuhjvJCOqnBzYlnky/J7vBryDK8J19ztQSwMEFAAAAAgA6WN3XdTErVk/AAAAVwAAABoAAAB4bC9fcmVscy93b3JrYm9vay54bWwucmVsc7MJSs1JLMnMzyvOyCwotrNB5ip4ptgqFXmmGCophCQWpaeW2CqV5xdlF2ekppYU64MpQ72K3BwlfTsbfVRzAFBLAwQUAAAACADpY3dd84lwN6UAAABpAQAAGAAAAHhsL3dvcmtzaGVldHMvc2hlZXQxLnhtbLMpzy/KLs5ITS2xswFTLokliXY2RfnldjbJCkW2So6GSgoltkqZeTmZeanBJUVKdjaZxXY2JXbPFrS/XDTDRh+oUR8kop8M1eGES4enC6pqfbAtSFYZ4bJq6oanDXuwWWUEVFNmZ6hnYAiEJhYGhhZmZoYWrtqGFjb6ZThsMQbqSbMz1Da00U8D6TaCK4WYaYzDFYaolhgamRlj848+UjDqI0IXAFBLAQIUABQAAAAIAOljd13N9BJBbgAAAIgAAAAPAAAAAAAAAAAAAACAAQAAAAB4bC93b3JrYm9vay54bWxQSwECFAAUAAAACADpY3dd1MStWT8AAABXAAAAGgAAAAAAAAAAAAAAgAGbAAAAeGwvX3JlbHMvd29ya2Jvb2sueG1sLnJlbHNQSwECFAAUAAAACADpY3dd84lwN6UAAABpAQAAGAAAAAAAAAAAAAAAgAESAQAAeGwvd29ya3NoZWV0cy9zaGVldDEueG1sUEsFBgAAAAADAAMAywAAAO0BAAAAAA==', 'base64')
  const result = await previewTapdWorkbook({ bytes: input(bytes), kind: 'story', projectId: '10104801' })
  assert.equal(result.items.length, 0); assert.match(result.errors[0], /精度/); assert.match(result.errors[1], /公式/)
})
process.on('exit', () => { rmSync(directory, { recursive: true, force: true }) })

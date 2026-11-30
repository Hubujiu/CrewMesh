import { writeFile } from 'node:fs/promises'
import { detectPi, catalogPi, openPi } from '../../src/main/pi.ts'
const [cwd, sessionDir, resume = ''] = process.argv.slice(2)
const detection = await detectPi(cwd)
const catalog = await catalogPi(detection.installation, cwd)
const session = await openPi(detection.installation, { cwd, sessionDir, resume: resume || undefined, name: 'fixture', model: 'crewmesh-test/fixture', signal: new AbortController().signal })
if (process.env.PI_TEST_AUTH_REPLACEMENT) await writeFile(process.env.PI_TEST_AUTH_REPLACEMENT, JSON.stringify({ 'crewmesh-test': { type: 'api_key', key: '!invalid-command' } }))
const events = []
session.events(event => events.push(event))
let attachmentError = false
try { await session.send('ignored', [{ path: 'not-used' }], 5000) } catch { attachmentError = true }
const answer = await session.send(resume ? 'second prompt' : 'first prompt', [], 5000)
console.log(JSON.stringify({ detection, catalog, id: session.id, modelId: session.modelId, answer, events, attachmentError }))
await session.dispose()

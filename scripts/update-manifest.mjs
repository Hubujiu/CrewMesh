import { readFile, writeFile } from 'node:fs/promises'
const [output, releaseUrl] = process.argv.slice(2)
if (!output || !releaseUrl) throw new Error('Usage: node scripts/update-manifest.mjs OUTPUT RELEASE_HTTPS_URL')
const url = new URL(releaseUrl)
if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Release URL must be HTTPS without credentials')
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(pkg.version)) throw new Error('Package version must be a stable semantic version')
await writeFile(output, JSON.stringify({ schema: 1, version: pkg.version, releaseUrl: url.href }, null, 2) + '\n', { flag: 'wx' })

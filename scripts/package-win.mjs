import { packager } from '@electron/packager'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
const manifest = JSON.parse(await readFile(new URL('package.json', root), 'utf8'))
const { version: electronVersion } = createRequire(import.meta.url)('electron/package.json')
if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) throw new Error('Invalid package version')

const packages = await packager({
  dir: fileURLToPath(root),
  name: manifest.productName,
  icon: fileURLToPath(new URL('assets/icon.ico', root)),
  platform: 'win32',
  arch: 'x64',
  out: fileURLToPath(new URL(`release/${manifest.version}/`, root)),
  overwrite: true,
  asar: false,
  electronVersion,
  electronZipDir: process.env.CREWMESH_ELECTRON_ZIP_DIR || undefined,
  ignore: [
    /^\/node_modules\/[.]vite(?:-temp)?(?:\/|$)/,
    /^\/node_modules\/.*\.(?:js|mjs|cjs|ts|css)\.map$/,
    /^\/(?!assets(?:\/|$)|out(?:\/|$)|node_modules(?:\/|$)|docs(?:\/|$)|package[.]json$|README[.]md$|LICENSE$|THIRD_PARTY_NOTICES[.]md$).*/,
  ],
})
await import('./package-cli.mjs')
for (const path of packages) console.log(`Wrote new app to: ${path}`)

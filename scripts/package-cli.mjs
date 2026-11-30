import { randomBytes } from 'node:crypto'
import { access, copyFile, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const root = new URL('../', import.meta.url)
const { version } = JSON.parse(await readFile(new URL('package.json', root), 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid package version')
const destination = new URL(`release/${version}/CrewMesh-win32-x64/`, root)
const node = process.env.CREWMESH_NODE_EXE ||
  (process.platform === 'win32' && process.arch === 'x64' && Number(process.versions.node.split('.')[0]) >= 24 ? process.execPath : undefined)
if (!node) throw new Error('Package with Windows x64 Node.js 24+ or set CREWMESH_NODE_EXE to its node.exe.')
await Promise.all([
  access(new URL('CrewMesh.exe', destination)),
  access(new URL('resources/app/out/team-server/cli/main.js', destination)),
  access(new URL('resources/app/out/core/index.js', destination)),
  access(new URL('resources/app/out/core/application.js', destination)),
])
await copyFile(node, new URL('resources/node.exe', destination))
for (const file of await readdir(dirname(node))) {
  if (/^(?:vcruntime140|msvcp140|concrt140|vccorlib140)[\w]*\.dll$/i.test(file)) {
    await copyFile(join(dirname(node), file), new URL(`resources/${file}`, destination))
  } else if (file === 'LICENSE') {
    await copyFile(join(dirname(node), file), new URL('resources/NODE-LICENSE.txt', destination))
  }
}
for (const file of ['CrewMeshCli.cmd', 'Install-CrewMesh.cmd', 'install-crewmesh.ps1', 'crewmesh-launcher.cs']) {
  await copyFile(new URL(`scripts/${file}`, root), new URL(file, destination))
}
await writeFile(new URL('CrewMesh-install.json', destination),
  JSON.stringify({ version, build: randomBytes(8).toString('hex') }) + '\n')

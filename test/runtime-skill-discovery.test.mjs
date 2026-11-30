import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test, { after } from 'node:test'
import { createServer } from 'vite'
const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { discoverLocalSkills } = await vite.ssrLoadModule('/src/main/runtime-skill-discovery.ts')

test('discovers provider and project packages without crossing repository scope', async t => {
  const root = await mkdtemp(join(tmpdir(), 'skill-sources-'))
  assert.equal(dirname(root), resolve(tmpdir()))
  t.after(() => rm(root, { recursive: true, force: true }))
  const home = join(root, 'home'), repo = join(root, 'repo'), cwd = join(repo, 'child')
  await mkdir(join(repo, '.git'), { recursive: true }); await mkdir(cwd, { recursive: true })
  async function skill(base, name) {
    const dir = join(base, name); await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: sample\n---\n\n# Body\n`)
  }
  await skill(join(home, '.codex/skills'), 'codex-user')
  await skill(join(home, '.copilot/skills'), 'copilot-user')
  await skill(join(home, '.pi/agent/skills'), 'pi-user')
  await skill(join(home, '.gemini/config/skills'), 'anti-user')
  await skill(join(repo, '.agents/skills'), 'shared-project')
  await skill(join(root, '.agents/skills'), 'outside-repo')
  for (const [source, name] of [['codex', 'codex-user'], ['copilot', 'copilot-user'], ['pi', 'pi-user'], ['antigravity', 'anti-user']]) {
    const names = (await discoverLocalSkills(source, cwd, home, {})).map(item => item.name)
    assert.deepEqual(new Set(names), new Set([name, 'shared-project']))
  }
  const piHome = join(root, 'pi-custom')
  await skill(join(piHome, 'skills'), 'custom-pi-skill')
  const custom = await discoverLocalSkills('pi', home, home, { PI_CODING_AGENT_DIR: piHome })
  assert.deepEqual(custom.map(item => item.name), ['custom-pi-skill', 'pi-user'])
})

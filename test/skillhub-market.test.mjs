import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { listSkillHub, skillHubCategories, previewSkillHub } = await vite.ssrLoadModule('/src/main/skillhub-market.ts')
const reply = data => Response.json(data)
const detail = { skill: { slug:'sample', displayName:'Sample', category:'ai-agent', summary:'Summary', stats:{ downloads:9, stars:2, installs:1 } }, latestVersion:{version:'1.0.2'}, owner:{displayName:'Publisher', handle:'publisher-handle'} }
function zip(entries) {
  const local = [], central = []; let offset = 0
  for (const [name, content] of entries) {
    const filename = Buffer.from(name), raw = Buffer.from(content), h = Buffer.alloc(30), c = Buffer.alloc(46)
    h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20,4); h.writeUInt32LE(raw.length,18); h.writeUInt32LE(raw.length,22); h.writeUInt16LE(filename.length,26)
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(0x0314,4); c.writeUInt16LE(20,6); c.writeUInt32LE(raw.length,20); c.writeUInt32LE(raw.length,24); c.writeUInt16LE(filename.length,28); c.writeUInt32LE(offset,42)
    local.push(h,filename,raw); central.push(c,filename); offset += h.length+filename.length+raw.length
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length,8); end.writeUInt16LE(entries.length,10); end.writeUInt32LE(directory.length,12); end.writeUInt32LE(offset,16)
  return Buffer.concat([...local,directory,end])
}

test('search and categories use documented public endpoints and preserve real metrics', async () => {
  const calls = []
  const request = async (url, options) => { calls.push([url, options]); return url.endsWith('/categories') ? reply({items:[{key:'ai-agent',name:'AI Agent'}]}) : reply({code:0,data:{total:1,skills:[{slug:'sample',name:'Sample',publisher:{name:'Publisher Studio'},description_zh:'第一行\n第二行',category:'ai-agent',version:'1.0.2',ownerName:'Publisher',downloads:9,stars:2,installs:1}]}}) }
  const page = await listSkillHub({search:'find skill',category:'ai-agent',sort:'downloads',page:2}, request)
  assert.equal(page.entries[0].downloads, 9); assert.equal(page.page, 2); assert.equal(page.pageSize, 20)
  assert.equal(page.entries[0].publisher, 'Publisher Studio')
  assert.equal(page.entries[0].publisherHandle, 'Publisher')
  assert.equal(calls[0][1].credentials, 'omit')
  assert.match(calls[0][0], /keyword=find\+skill/); assert.match(calls[0][0], /sortBy=downloads/); assert.equal(calls[0][1].redirect, 'error')
  assert.deepEqual(await skillHubCategories(request), [{id:'ai-agent',name:'AI Agent'}])
  const lastPage = await listSkillHub({search:'',category:'',sort:'score',page:11701}, request)
  assert.equal(lastPage.page, 11701)
  assert.match(calls.at(-1)[0], /page=11701/)
  await assert.rejects(listSkillHub({search:'',category:'../secret',sort:'score',page:1}, request))
  assert.deepEqual((await listSkillHub({search:'',category:'',sort:'score',page:1}, async()=>reply({code:0,data:{total:1,skills:[{slug:'sample'}]}}))).entries, [])
  await assert.rejects(listSkillHub({search:'',category:'',sort:'score',page:1}, async()=>{ throw new TypeError('connection refused') }), /无法连接/)
  const unusual = await listSkillHub({search:'',category:'',sort:'score',page:1}, async()=>reply({code:0,data:{total:2,skills:[{slug:'sample',name:'A\nB',version:'v1',category:'ai-agent'}, {slug:'valid',name:'Good',version:'1.0.2',category:'ai-agent'}]}}))
  assert.equal(unusual.entries.length, 2); assert.equal(unusual.entries[0].name, 'A B'); assert.equal(unusual.entries[0].version, 'v1')
  await assert.rejects(previewSkillHub('sample','v1', request), /版本无效/)
})

test('listing keeps skills with unsupported icons and accepts the two publisher image directories', async () => {
  const cloud = 'https://cloudcache.tencent-cloud.com/qcloud/ui/static/other_external_resource/'
  const storage = 'https://skillhub-1388575217.cos.accelerate.myqcloud.com/skill-icons/'
  const urls = [
    cloud + 'logo.png', storage + 'logo.webp', 'https://example.org/logo.png',
    'https://cloudcache.tencent-cloud.com/private/logo.jpg', storage + 'logo.png?key=token',
    'https://someone@cloudcache.tencent-cloud.com/qcloud/ui/static/other_external_resource/logo.png',
    storage + 'logo.svg',
  ]
  const skills = urls.map((iconUrl, i) => ({ slug: 'skill-' + i, version: '1.0.0', iconUrl }))
  const page = await listSkillHub({ search: '', category: '', sort: 'score', page: 1 },
    async () => reply({ code: 0, data: { total: skills.length, skills } }))
  assert.deepEqual(page.entries.map(item => item.iconUrl), [urls[0], urls[1], ...Array(5).fill(undefined)])
})

test('preview pins the selected version and accepts only its trusted archive redirect', async () => {
  const archive = zip([['SKILL.md','---\nname: sample\ndescription: Example\n---\n\n# Instructions'],['references/guide.md','Helpful']])
  const request = async (url, options) => {
    if (url.includes('/api/v1/skills/')) return reply(detail)
    if (url.includes('/api/v1/download?')) { assert.equal(options.redirect,'manual'); return new Response(null,{status:302,headers:{location:'https://skillhub-1388575217.cos.accelerate.myqcloud.com/skills/42/sample/1.0.2.zip'}}) }
    assert.equal(options.redirect,'error'); return new Response(archive)
  }
  const result = await previewSkillHub('sample','1.0.2',request)
  assert.equal(result.entry.publisher,'Publisher'); assert.equal(result.input.supportFiles[0].path,'references/guide.md')
  assert.equal(result.entry.publisherHandle, 'publisher-handle')
  await assert.rejects(previewSkillHub('sample', '1.0.2', request, () => assert.fail('A conflicting publisher must stop before any download'), 'another-publisher'), /确认发布者/)
  let redirectRequests = 0
  const pinned = await previewSkillHub('sample', '1.0.2', request, async (url, signal) => {
    assert.ok(signal instanceof AbortSignal)
    assert.match(url, /^https:\/\/api\.skillhub\.cn\/api\/v1\/download\?/)
    redirectRequests++
    return request(url, { redirect: 'manual' })
  }, 'publisher-handle')
  assert.equal(pinned.input.body, result.input.body)
  assert.equal(redirectRequests, 1)
  let probeCount = 0
  await previewSkillHub('sample','1.0.2',request,async (url, signal) => { probeCount++; assert.match(url,/^https:\/\/api\.skillhub\.cn\/api\/v1\/download\?/); assert.ok(signal); return new Response(null,{status:302,headers:{location:'https://skillhub-1388575217.cos.accelerate.myqcloud.com/skills/sample/1.0.2.zip'}}) })
  assert.equal(probeCount,1)
  const noMetadata = await previewSkillHub('sample','1.0.2', async (url, options) => url.includes('/api/v1/skills/') ? reply({ ...detail, owner:null, skill:{...detail.skill,stats:null} }) : request(url,options))
  assert.equal(noMetadata.entry.publisher, undefined); assert.equal(noMetadata.entry.downloads, undefined)
  await assert.rejects(previewSkillHub('sample','1.0.1',request),/版本已变更/)
  await assert.rejects(previewSkillHub('sample','1.0.2',async url => url.includes('/skills/') ? reply(detail) : new Response(null,{status:302,headers:{location:'https://evil.example/skills/sample/1.0.2.zip'}})),/地址/)
  await assert.rejects(previewSkillHub('sample','1.0.2',async url => url.includes('/skills/') ? reply(detail) : new Response(null,{status:302,headers:{location:'https://skillhub-1388575217.cos.accelerate.myqcloud.com/skills/sample/1.0.3.zip'}})),/版本/)
})

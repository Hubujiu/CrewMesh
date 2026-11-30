import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test, { after } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null } })
after(() => vite.close())
const { catalogCodex, openCodex } = await vite.ssrLoadModule('/src/main/codex.ts')

test('Codex catalog launches with discrete config arguments and the selected environment', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codex launch '))
  try {
    const script = join(dir, 'server.cjs')
    const log = join(dir, 'log.jsonl')
    await writeFile(script, `const fs = require('fs'); const readline = require('readline');\nfs.appendFileSync(process.env.TEST_LOG, JSON.stringify({args: process.argv.slice(2), value: process.env.TEST_VALUE, machine: process.env.CREWMESH_MACHINE_CODE}) + '\\n');\nreadline.createInterface({input: process.stdin}).on('line', line => { const m = JSON.parse(line); if (!m.id) return; let result = {}; if (m.method === 'config/read') result = {config:{model:'example'}}; if (m.method === 'account/read') result = {account:{type:'apiKey'},requiresOpenaiAuth:true}; if (m.method === 'model/list') result = {data:[{model:'example',displayName:'Example',isDefault:true}],nextCursor:null}; console.log(JSON.stringify({id:m.id,result})); });`)
    const executable = join(dir, process.platform === 'win32' ? 'codex.cmd' : 'codex')
    await writeFile(executable, process.platform === 'win32' ? `@"${process.execPath}" "${script}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 })
    const launch = { parameters: [{ key: 'model', value: '"example with spaces"' }], environment: { TEST_LOG: log, TEST_VALUE: 'local value', CREWMESH_MACHINE_CODE: 'forbidden' } }
    const result = await catalogCodex({ kind: 'available', via: 'executable', command: executable }, dir, launch)
    assert.equal(result.settings.model, 'example')
    assert.equal(result.models[0].id, 'example')
    assert.equal(result.modelError, undefined)
    const calls = (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse)
    assert.equal(calls.length, 1)
    for (const call of calls) {
      assert.deepEqual(call.args, ['-c', 'model="example with spaces"', 'app-server', '--listen', 'stdio://'])
      assert.equal(call.value, 'local value')
      assert.equal(call.machine, undefined)
    }
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})


test('ACP session launches Codex with global config overrides and streams a complete turn', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codex acp session '))
  let session
  try {
    const script = join(dir, 'server.cjs')
    const log = join(dir, 'log.json')
    await writeFile(script, `const fs = require('fs'), readline = require('readline');
      fs.writeFileSync(process.env.TEST_LOG, JSON.stringify({args:process.argv.slice(2), value:process.env.TEST_VALUE}));
      const send = value => console.log(JSON.stringify(value));
      const update = (method, params) => send({method, params:{threadId:'fixture',turnId:'turn',...params}});
      readline.createInterface({input:process.stdin}).on('line', line => {
        const m=JSON.parse(line);
        if (!m.id) return;
        if (m.method === 'thread/start') {
          if (m.params.developerInstructions !== 'Use brief answers' || m.params.config.mcp_servers.example.command !== 'node') throw new Error('missing session settings');
          send({id:m.id,result:{thread:{id:'fixture'},model:'example',sandbox:{type:'readOnly'},approvalPolicy:'never'}});
        } else if (m.method === 'turn/start') {
          if (m.params.clientUserMessageId !== 'input' || m.params.input[1].url !== 'data:image/png;base64,aW1hZ2U=') throw new Error('missing prompt content');
          update('turn/started',{turn:{id:'turn',status:'inProgress'}});
          update('item/agentMessage/delta',{itemId:'message',delta:'he'});
          send({id:m.id,result:{turn:{id:'turn'}}});
          update('item/agentMessage/delta',{itemId:'message',delta:'llo'});
          update('item/completed',{item:{id:'message',type:'agentMessage',text:'hello'}});
          update('thread/tokenUsage/updated',{tokenUsage:{modelContextWindow:1000,last:{totalTokens:20,inputTokens:15,cachedInputTokens:5,outputTokens:5}}});
          update('turn/completed',{turn:{id:'turn',status:'completed'}});
        } else if (m.method === 'thread/compact/start') {
          send({id:m.id,result:{}});
          update('item/started',{turnId:'compact',item:{id:'compaction',type:'contextCompaction'}});
          update('item/completed',{turnId:'compact',item:{id:'compaction',type:'contextCompaction'}});
          update('thread/tokenUsage/updated',{turnId:'compact',tokenUsage:{modelContextWindow:1000,last:{totalTokens:5}}});
          update('turn/completed',{turnId:'compact',turn:{id:'compact',status:'completed'}});
        } else send({id:m.id,result:{}});
      });`)
    const executable = join(dir, process.platform === 'win32' ? 'codex.cmd' : 'codex')
    await writeFile(executable, process.platform === 'win32' ? `@"${process.execPath}" "${script}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 })
    const signal = new AbortController().signal
    session = await openCodex({ kind: 'available', via: 'executable', command: executable }, {
      cwd: dir, signal, name: 'Fixture', access: 'read-only', appendSystemPrompt: 'Use brief answers',
      mcpServers: [{ name: 'example', command: 'node' }], env: { TEST_LOG: log, TEST_VALUE: 'session value' },
      launch: { parameters: [{ key: 'model', value: '"example with spaces"' }], environment: {} },
    })
    const events = []
    session.events(event => events.push(event))
    const image = join(dir, 'fixture.png')
    await writeFile(image, 'image')
    assert.deepEqual(await session.prompt('hello', { signal, inputId: 'input', images: [{ path: image }] }), { kind: 'completed', text: 'hello', finalText: 'hello' })
    assert.equal(events[0].kind, 'turn_active')
    assert.deepEqual(events.find(event => event.kind === 'context')?.context, { usedTokens: 20, windowTokens: 1000, inputTokens: 15, cachedInputTokens: 5, outputTokens: 5 })
    assert.deepEqual(await session.compact(signal), { source: 'compaction', usedTokens: 5, windowTokens: 1000 })
    assert.equal(session.idle, true)
    const call = JSON.parse(await readFile(log, 'utf8'))
    assert.deepEqual(call.args, ['-c', 'model="example with spaces"', 'app-server', '--listen', 'stdio://'])
    assert.equal(call.value, 'session value')
  } finally {
    await session?.dispose()
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('native Codex plan turns and questions preserve protocol settings and request IDs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codex plan '))
  const sessions = []
  try {
    const script = join(dir, 'server.cjs')
    const log = join(dir, 'protocol.jsonl')
    await writeFile(script, `const fs = require('fs'); const readline = require('readline');
const send = value => console.log(JSON.stringify(value));
const log = value => fs.appendFileSync(process.env.TEST_LOG, JSON.stringify(value) + '\\n');
readline.createInterface({input:process.stdin}).on('line', line => {
  const m = JSON.parse(line); log(m);
  if (m.method === 'initialize') send({id:m.id,result:{userAgent:'codex-cli/0.160.1'}});
  else if (m.method === 'collaborationMode/list') send({id:m.id,result:{data:[{name:'Plan',mode:'plan'},{name:'Default',mode:'default'}]}});
  else if (m.method === 'thread/start' || m.method === 'thread/resume') send({id:m.id,result:{thread:{id:m.params.threadId || 'fresh-thread'},model:'actual-model',reasoningEffort:'high',sandbox:{type:'readOnly'},approvalPolicy:m.params.approvalPolicy,approvalsReviewer:m.params.approvalsReviewer}});
  else if (m.method === 'thread/name/set') send({id:m.id,result:{}});
  else if (m.method === 'turn/start') {
    send({id:m.id,result:{turn:{id:'turn-1',status:'inProgress',items:[]}}});
    send({method:'turn/started',params:{threadId:m.params.threadId,turn:{id:'turn-1',status:'inProgress',items:[]}}});
    if (process.env.TEST_QUESTION) send({id:JSON.parse(process.env.TEST_QUESTION),method:'item/tool/requestUserInput',params:{threadId:m.params.threadId,turnId:'turn-1',itemId:'item-1',questions:[{id:'choice',header:'Choose',question:'Which?',options:[{label:'A',description:'First'}],isOther:true,isSecret:false},{id:'secret',header:'Secret',question:'Value?',isSecret:true,options:null}]}});
  } else if (m.method === 'turn/interrupt') { send({id:m.id,result:{}}); send({method:'turn/completed',params:{threadId:m.params.threadId,turn:{id:'turn-1',status:'interrupted',items:[]}}}); }
});`)
    const executable = join(dir, process.platform === 'win32' ? 'codex.cmd' : 'codex')
    await writeFile(executable, process.platform === 'win32' ? `@"${process.execPath}" "${script}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 })
    const installation = { kind: 'available', via: 'executable', command: executable }
    const readCalls = async () => (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse)
    const waitFor = async predicate => {
      for (let i = 0; i < 100; i++) { const value = await predicate(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 20)) }
      throw new Error('Timed out waiting for native protocol event')
    }
    for (const [mode, resume, nativeId] of [['plan', undefined, 'question-id'], ['default', 'resumed-thread', 42], [undefined, undefined, undefined], ['plan', undefined, 'cancel-id']]) {
      await writeFile(log, '')
      let received
      let respond
      const resolved = []
      const session = await openCodex(installation, { cwd: dir, name: 'Fixture', access: 'read-only', signal: new AbortController().signal, resume, collaborationMode: mode, env: { TEST_LOG: log, ...(nativeId === undefined ? {} : { TEST_QUESTION: JSON.stringify(nativeId) }) }, onUserInput: (request, answer) => { received = request; respond = answer }, onUserInputResolved: id => resolved.push(id) })
      sessions.push(session)
      const controller = new AbortController()
      const running = session.prompt('hello', { signal: controller.signal })
      void running.catch(() => undefined)
      await waitFor(async () => (await readCalls()).some(call => call.method === 'turn/start'))
      const calls = await readCalls()
      const open = calls.find(call => call.method === (resume ? 'thread/resume' : 'thread/start'))
      assert.ok(open)
      assert.equal(open.params.threadId, resume)
      const turn = calls.find(call => call.method === 'turn/start')
      if (mode === undefined) assert.equal(turn.params.collaborationMode, undefined)
      else assert.deepEqual(turn.params.collaborationMode, { mode, settings: { model: 'actual-model', reasoning_effort: 'high', developer_instructions: null } })
      if (nativeId !== undefined) {
        await waitFor(() => received)
        assert.equal(typeof received.id, 'string')
        assert.deepEqual(received.questions, [{ id:'choice', header:'Choose', question:'Which?', options:[{label:'A',description:'First'}], isOther:true, isSecret:false }, { id:'secret', header:'Secret', question:'Value?', isSecret:true }])
        assert.equal((await readCalls()).some(call => call.id === nativeId && !call.method), false)
        if (nativeId === 'cancel-id') {
          controller.abort()
          assert.deepEqual(await running, { kind: 'stopped', text: '' })
          assert.equal((await readCalls()).some(call => call.method === 'turn/interrupt'), true)
          await session.dispose()
          sessions.pop()
          await waitFor(() => resolved.includes(received.id))
          respond({ choice: { answers: ['late'] } })
          assert.equal((await readCalls()).some(call => call.id === nativeId && !call.method), false)
          continue
        }
        const answers = { choice: { answers: ['A'] }, secret: { answers: ['typed'] } }
        respond(answers)
        const reply = await waitFor(async () => (await readCalls()).find(call => call.id === nativeId && !call.method))
        assert.deepEqual(reply.result, { answers })
        respond({})
        await new Promise(resolve => setTimeout(resolve, 50))
        assert.equal((await readCalls()).filter(call => call.id === nativeId && !call.method).length, 1)
      }
      await session.dispose()
      sessions.pop()
    }
  } finally {
    await Promise.allSettled(sessions.map(session => session.dispose()))
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('native approval requests wait for scoped decisions and preserve the wire policy', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codex approval '))
  const sessions = []
  try {
    const script = join(dir, 'server.cjs')
    const log = join(dir, 'protocol.jsonl')
    await writeFile(script, `const fs=require('fs'), readline=require('readline');
const send=v=>console.log(JSON.stringify(v)), log=v=>fs.appendFileSync(process.env.TEST_LOG,JSON.stringify(v)+'\\n');
readline.createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line); log(m);
 if(m.method==='initialize') send({id:m.id,result:{userAgent:'codex-cli/0.160.1'}});
 else if(m.method==='config/read') send({id:m.id,result:{config:{mcp_servers:{first:{command:'server'},second:{url:'https://example.com'}}}}});
 else if(m.method==='thread/start'||m.method==='thread/resume') send({id:m.id,result:{thread:{id:m.params.threadId||'thread-1'},model:'example',sandbox:{type:m.params.ephemeral?(process.env.TEST_DANGER?'dangerFullAccess':'workspaceWrite'):(({ 'read-only':'readOnly','workspace-write':'workspaceWrite','danger-full-access':'dangerFullAccess' })[m.params.sandbox]||'workspaceWrite')},approvalPolicy:process.env.TEST_MISMATCH?'never':m.params.ephemeral?JSON.parse(process.env.TEST_POLICY):m.params.approvalPolicy,approvalsReviewer:m.params.ephemeral?'user':m.params.approvalsReviewer}});
 else if(m.method==='thread/name/set'||m.method==='thread/unsubscribe') send({id:m.id,result:{}});
 else if(m.method==='turn/start') {
  send({id:m.id,result:{turn:{id:'turn-1',status:'inProgress',items:[]}}});
  send({method:'turn/started',params:{threadId:m.params.threadId,turn:{id:'turn-1',status:'inProgress',items:[]}}});
  send({method:'item/started',params:{threadId:m.params.threadId,turnId:'turn-1',item:{id:'file-item',type:'fileChange',changes:[{path:process.env.TEST_FILE,kind:{type:'add'}}]}}});
  for(const req of JSON.parse(process.env.TEST_REQUESTS||'[]')) {
   send({id:req.id,method:req.method,params:{threadId:m.params.threadId,turnId:'turn-1',itemId:'item-1',startedAtMs:1,...req.params}});
   if(req.resolve) send({method:'serverRequest/resolved',params:{threadId:m.params.threadId,requestId:req.id}});
  }
 } else if(m.method==='turn/interrupt') { send({id:m.id,result:{}}); send({method:'turn/completed',params:{threadId:m.params.threadId,turn:{id:'turn-1',status:'interrupted',items:[]}}}); }
});`)
    const executable = join(dir, process.platform === 'win32' ? 'codex.cmd' : 'codex')
    await writeFile(executable, process.platform === 'win32' ? `@"${process.execPath}" "${script}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 })
    const installation = { kind: 'available', via: 'executable', command: executable }
    const readCalls = async () => (await readFile(log, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse)
    const waitFor = async predicate => {
      for (let i = 0; i < 100; i++) { const value = await predicate(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 20)) }
      throw new Error('Timed out waiting for native approval event')
    }
    const permissions = { network:{enabled:true}, fileSystem:{read:['/read-one','/read-extra'],write:['/write-one'],entries:[{access:'read',path:{type:'path',path:'/entry-read'}},{access:'write',path:{type:'glob_pattern',pattern:'/entry/**'}},{access:'deny',path:{type:'special',value:{kind:'project_roots',subpath:'secret'}}}],globScanMaxDepth:3} }
    const permissionRequest = id => ({id,method:'item/permissions/requestApproval',params:{cwd:dir,reason:'Extra access',permissions}})
    const requests = [
      permissionRequest('permissions-turn'), permissionRequest('permissions-session'), permissionRequest('permissions-entry-read'), permissionRequest('permissions-legacy-write'), permissionRequest('permissions-empty'), permissionRequest('permissions-unknown'), permissionRequest('permissions-decline'),
      {id:'permissions-wrong-thread',method:'item/permissions/requestApproval',params:{cwd:dir,threadId:'other-thread',permissions}},
      {id:'permissions-malformed',method:'item/permissions/requestApproval',params:{cwd:dir,permissions:'invalid'}},
      {id:'session-command',method:'item/commandExecution/requestApproval',params:{command:'echo yes',availableDecisions:['accept','acceptForSession','decline']}},
      {id:'no-session-command',method:'item/commandExecution/requestApproval',params:{command:'echo no',availableDecisions:['accept','decline']}},
      { id:'command', method:'item/commandExecution/requestApproval', params:{command:'git status',cwd:dir,reason:'Run command',availableDecisions:['accept','decline']} },
      { id:42, method:'item/fileChange/requestApproval', params:{itemId:'file-item',reason:'Write files',grantRoot:dir} },
      { id:'network', method:'item/commandExecution/requestApproval', params:{command:'',reason:'Connect',networkApprovalContext:{host:'example.com',protocol:'https'},availableDecisions:['accept','cancel']} },
      { id:'wrong-turn', method:'item/commandExecution/requestApproval', params:{turnId:'other-turn',command:'bad'} },
      { id:'wrong-thread', method:'item/commandExecution/requestApproval', params:{threadId:'other-thread',command:'bad'} },
      { id:'malformed', method:'item/commandExecution/requestApproval', params:{itemId:null,command:'bad'} },
      { id:'stale', method:'item/commandExecution/requestApproval', params:{command:'stale'}, resolve:true },
    ]
    await writeFile(log, '')
    const received = [], resolved = []
    const session = await openCodex(installation, { cwd:dir, name:'Fixture', access:'request-approval', signal:new AbortController().signal, env:{TEST_LOG:log,TEST_FILE:join(dir,'file.txt'),TEST_REQUESTS:JSON.stringify(requests)}, onApproval:(request, respond)=>received.push({request,respond}), onApprovalResolved:id=>resolved.push(id) })
    sessions.push(session)
    void session.prompt('hello', { signal: new AbortController().signal }).catch(() => undefined)
    await waitFor(() => received.length >= 12 && (received.length === 12 || resolved.includes(received[12].request.id)))
    const calls = await readCalls()
    const opened = calls.find(call => call.method === 'thread/start')
    assert.equal(opened.params.approvalPolicy, 'on-request')
    assert.equal(opened.params.sandbox, 'workspace-write')
    assert.equal(opened.params.approvalsReviewer, 'user')
    assert.deepEqual(received.slice(0, 12).map(({request})=>request.kind), ['permissions','permissions','permissions','permissions','permissions','permissions','permissions','command','command','command','file','network'])
    const [turnPermission, sessionPermission, entryReadPermission, legacyWritePermission, emptyPermission, unknownPermission, declinedPermission, sessionCommand, noSessionCommand, command, file, network, stale] = received
    assert.deepEqual(turnPermission.request.grants.map(({kind})=>kind), ['network','read','read','write','read','write'])
    assert.ok(turnPermission.request.limitations.length > 0)
    const grant = (request, kind, target) => {
      const match = request.grants.find(item=>item.kind === kind && item.target.includes(target))
      assert.ok(match, `Missing ${kind} grant for ${target}`)
      return match.id
    }
    const selected = request => [grant(request,'network',''),grant(request,'read','/read-one'),grant(request,'write','/entry/**')]
    turnPermission.respond('accept', selected(turnPermission.request))
    sessionPermission.respond('acceptForSession', selected(sessionPermission.request))
    entryReadPermission.respond('accept', [grant(entryReadPermission.request,'read','/entry-read')])
    legacyWritePermission.respond('acceptForSession', [grant(legacyWritePermission.request,'write','/write-one')])
    for (const [id, scope, expected] of [
      ['permissions-entry-read','turn',{entries:[permissions.fileSystem.entries[0],permissions.fileSystem.entries[2]],globScanMaxDepth:3}],
      ['permissions-legacy-write','session',{write:['/write-one'],entries:[permissions.fileSystem.entries[2]],globScanMaxDepth:3}],
    ]) {
      const reply = await waitFor(async () => (await readCalls()).find(call=>call.id===id&&!call.method))
      assert.deepEqual(reply.result,{permissions:{fileSystem:expected},scope})
    }
    emptyPermission.respond('accept', [])
    unknownPermission.respond('accept', ['unknown-grant'])
    declinedPermission.respond('decline', selected(declinedPermission.request))
    for (const [id, scope] of [['permissions-turn','turn'],['permissions-session','session']]) {
      const reply = await waitFor(async () => (await readCalls()).find(call=>call.id===id&&!call.method))
      assert.deepEqual(reply.result, {permissions:{network:{enabled:true},fileSystem:{read:['/read-one'],entries:[permissions.fileSystem.entries[1],permissions.fileSystem.entries[2]],globScanMaxDepth:3}},scope})
    }
    for (const id of ['permissions-empty','permissions-unknown','permissions-decline']) {
      const reply = await waitFor(async () => (await readCalls()).find(call=>call.id===id&&!call.method))
      assert.deepEqual(reply.result.permissions,{})
      assert.notEqual(reply.result.scope,'session')
    }
    assert.ok(sessionCommand.request.choices.includes('acceptForSession'))
    assert.ok(!noSessionCommand.request.choices.includes('acceptForSession'))
    sessionCommand.respond('acceptForSession')
    noSessionCommand.respond('acceptForSession')
    const sessionReply = await waitFor(async () => (await readCalls()).find(call=>call.id==='session-command'&&!call.method))
    const noSessionReply = await waitFor(async () => (await readCalls()).find(call=>call.id==='no-session-command'&&!call.method))
    assert.deepEqual(sessionReply.result,{decision:'acceptForSession'})
    assert.notEqual(noSessionReply.result.decision,'acceptForSession')
    assert.equal(received.some(({request})=>request.id==='permissions-wrong-thread'||request.id==='permissions-malformed'),false)

    assert.equal(command.request.command, 'git status')
    assert.equal(command.request.cwd, dir)
    assert.deepEqual(file.request.paths, [join(dir,'file.txt'), dir])
    assert.deepEqual(command.request.choices, ['accept','decline'])
    assert.equal(network.request.host, 'example.com')
    assert.equal(network.request.protocol, 'https')
    assert.deepEqual(network.request.choices, ['accept','cancel'])
    for (const id of ['command',42,'network']) assert.equal(calls.some(call=>call.id===id&&!call.method), false)
    command.respond('accept'); file.respond('decline'); network.respond('cancel')
    for (const [id,decision] of [['command','accept'],[42,'decline'],['network','cancel']]) {
      const reply = await waitFor(async () => (await readCalls()).find(call=>call.id===id&&!call.method))
      assert.deepEqual(reply.result,{decision})
    }
    command.respond('decline'); stale?.respond('accept')
    await new Promise(resolve=>setTimeout(resolve,50))
    assert.equal((await readCalls()).filter(call=>call.id==='command'&&!call.method).length,1)
    assert.equal((await readCalls()).some(call=>call.id==='stale'&&!call.method),false)
    assert.equal(received.some(({ request }) => request.command === 'stale' && !resolved.includes(request.id)), false)
    await session.dispose(); sessions.pop()
    for (const [access, sandbox, policy, reviewer] of [['auto-review','workspace-write','on-request','auto_review'], ['full-access','danger-full-access','never','user']]) {
      await writeFile(log, '')
      const next = await openCodex(installation, { cwd:dir, name:'Fixture', access, signal:new AbortController().signal, env:{TEST_LOG:log} })
      sessions.push(next)
      const request = (await readCalls()).find(call=>call.method==='thread/start')
      assert.equal(request.params.sandbox, sandbox)
      assert.equal(request.params.approvalPolicy, policy)
      assert.equal(request.params.approvalsReviewer, reviewer)
      await next.dispose(); sessions.pop()
    }
    await assert.rejects(openCodex(installation, { cwd:dir, name:'Fixture', access:'auto-review', signal:new AbortController().signal, env:{TEST_LOG:log,TEST_MISMATCH:'1'} }))
    const inheritedPolicy = { granular:{mcp_elicitations:true,rules:true,sandbox_approval:true} }
    await writeFile(log, '')
    const inherited = await openCodex(installation, { cwd:dir, name:'Fixture', access:'runtime', signal:new AbortController().signal, env:{TEST_LOG:log,TEST_POLICY:JSON.stringify(inheritedPolicy)} })
    sessions.push(inherited)
    const inheritedCalls = await readCalls()
    assert.equal(inheritedCalls.filter(call => call.method === 'initialize').length, 1)
    const probe = inheritedCalls.find(call=>call.method==='thread/start' && call.params.ephemeral)
    assert.ok(inheritedCalls.some(call=>call.method==='config/read'))
    assert.ok(probe)
    assert.equal(probe.params.approvalPolicy, undefined)
    assert.equal(probe.params.approvalsReviewer, undefined)
    assert.deepEqual(probe.params.config.mcp_servers, {first:{enabled:false},second:{enabled:false}})
    assert.ok(inheritedCalls.some(call => call.method === 'thread/unsubscribe' && call.params.threadId === 'thread-1'))
    const realOpen = inheritedCalls.find(call=>call.method==='thread/start' && !call.params.ephemeral)
    assert.deepEqual(realOpen.params.approvalPolicy, inheritedPolicy)
    assert.equal(realOpen.params.sandbox, 'workspace-write')
    await inherited.dispose(); sessions.pop()
    await writeFile(log, '')
    const inheritedDanger = await openCodex(installation, { cwd:dir, name:'Fixture', access:'runtime', signal:new AbortController().signal, env:{TEST_LOG:log,TEST_POLICY:JSON.stringify(inheritedPolicy),TEST_DANGER:'1'} })
    sessions.push(inheritedDanger)
    const inheritedDangerCalls = await readCalls()
    const realDangerOpen = inheritedDangerCalls.find(call=>call.method==='thread/start' && !call.params.ephemeral)
    assert.ok(realDangerOpen)
    assert.equal(realDangerOpen.params.sandbox, 'danger-full-access')
    assert.deepEqual(realDangerOpen.params.approvalPolicy, inheritedPolicy)
    await inheritedDanger.dispose(); sessions.pop()
  } finally {
    await Promise.allSettled(sessions.map(session=>session.dispose()))
    await rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100})
  }
})

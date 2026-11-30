import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import type { CodexUserInputSubmission, PendingCodexApproval, PendingCodexUserInput } from '../shared/assistant.js'

const safe = (value: string) => value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')

export async function answerChatInput(
  call: (method: string, input: unknown) => Promise<unknown>,
  pending: { question?: PendingCodexUserInput; approval?: PendingCodexApproval },
  confirmFullAccess?: true,
) {
  if (!process.stdin.isTTY) throw new Error('The run is awaiting input. Use app call snapshot and answerCodexUserInput or answerCodexApproval.')
  let hidden = false
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (hidden) done()
      else process.stderr.write(chunk, done)
    },
  })
  const reader = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 })
  reader.on('SIGINT', () => reader.close())
  function show(line: string) { process.stderr.write(safe(line) + '\n') }
  async function ask(prompt: string, secret = false) {
    if (!secret) return reader.question(prompt)
    process.stderr.write(prompt)
    hidden = true
    try { return await reader.question('') }
    finally { hidden = false; process.stderr.write('\n') }
  }
  async function choice<T>(items: readonly T[], display: (item: T) => string) {
    items.forEach((item, index) => show(`${index + 1}. ${display(item)}`))
    while (true) {
      const answer = Number(await ask('Select a number > '))
      if (Number.isInteger(answer) && answer >= 1 && answer <= items.length) return items[answer - 1]
    }
  }
  try {
    if (pending.approval) {
      const { id, conversationId, turnId, kind, command, cwd, reason, paths, host, choices, grants, limitations } = pending.approval
      for (const line of [`Approval requested (${kind})`, reason, command, cwd, host, ...(paths ?? []), ...(limitations ?? [])]) if (line) show(line)
      const decision = await choice(choices, value => value)
      let grantIds: string[] | undefined
      if (grants?.length && (decision === 'accept' || decision === 'acceptForSession')) {
        grants.forEach((grant, index) => show(`${index + 1}. ${grant.kind} ${grant.target}`))
        while (true) {
          const answer = (await ask('Grant numbers separated by commas (blank grants none) > ')).trim()
          const indices = answer ? answer.split(',').map(Number) : []
          if (indices.every(index => Number.isInteger(index) && index >= 1 && index <= grants.length)) {
            grantIds = [...new Set(indices)].map(index => grants[index - 1].id)
            break
          }
        }
      }
      await call('cli.approve', { id, conversationId, turnId, decision, grantIds })
      return
    }
    const pendingQuestions = pending.question
    if (!pendingQuestions) return
    const answers: CodexUserInputSubmission['answers'] = Object.create(null)
    for (const question of pendingQuestions.questions) {
      show([question.header, question.question].filter(Boolean).join(' · '))
      if (question.options?.length) {
        const items = question.options.map(option => ({ ...option, other: false }))
        if (question.isOther) items.push({ label: 'Enter your own answer', description: '', other: true })
        const option = await choice(items, item => [item.label, item.description].filter(Boolean).join(' · '))
        answers[question.id] = option.other ? { note: await ask('Answer > ', question.isSecret) } : { option: option.label }
      } else answers[question.id] = { note: await ask('Answer > ', question.isSecret) }
    }
    const { conversationId, turnId, id } = pendingQuestions
    await call('cli.answer', { conversationId, turnId, id, answers, confirmFullAccess })
  } finally { reader.close() }
}

import type { SlackTaskAction, SlackTaskInvocation } from '../shared/slack-task-commands.js'
import { maxSlackTaskCommandBytes } from '../shared/slack-task-commands.js'

const spaceKey = /^[A-Z0-9]{2,7}$/
const taskKey = /^[A-Z0-9]{2,7}-[1-9][0-9]{0,9}$/
const invalid = (): SlackTaskAction => ({ kind: 'invalid' })

function parseAction(text: string): SlackTaskAction {
  if (text.length > 4000 || /[\u0000-\u001f\u007f-\u009f]/.test(text)) return invalid()
  const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim())
  if (!match) return { kind: 'help' }
  const verb = match[1].toLowerCase(), args = (match[2] ?? '').trim()
  if (verb === 'help') return args ? invalid() : { kind: 'help' }
  const parts = /^(\S+)(?:\s+([\s\S]*))?$/.exec(args)
  if (!parts) return invalid()
  const key = parts[1].toUpperCase(), remainder = (parts[2] ?? '').trim()
  if (verb === 'list' && spaceKey.test(key)) return remainder ? { kind: 'list', spaceKey: key, query: remainder } : { kind: 'list', spaceKey: key }
  if (verb === 'show' && taskKey.test(key) && !remainder) return { kind: 'show', taskKey: key }
  if (verb === 'new' && spaceKey.test(key) && remainder && remainder.length <= 200) return { kind: 'create', spaceKey: key, title: remainder }
  if (verb === 'title' && taskKey.test(key) && remainder && remainder.length <= 200) return { kind: 'rename', taskKey: key, title: remainder }
  if (verb === 'status' && taskKey.test(key) && remainder.length <= 100) return remainder ? { kind: 'status', taskKey: key, status: remainder } : { kind: 'status', taskKey: key }
  return invalid()
}

export function parseSlackTaskRequest(rawBody: Buffer, appId: string): SlackTaskInvocation | undefined {
  if (!Buffer.isBuffer(rawBody) || rawBody.length > maxSlackTaskCommandBytes || !/^A[A-Z0-9]{5,63}$/.test(appId)) return undefined
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(rawBody)
    const fields = new Map<string, string>()
    const relevant = new Set(['command', 'team_id', 'user_id', 'api_app_id', 'trigger_id', 'text'])
    for (const pair of text.split('&')) {
      const equals = pair.indexOf('=')
      const decode = (value: string) => decodeURIComponent(value.replace(/\+/g, ' '))
      const key = decode(equals < 0 ? pair : pair.slice(0, equals)), value = decode(equals < 0 ? '' : pair.slice(equals + 1))
      if (relevant.has(key)) { if (fields.has(key)) return undefined; fields.set(key, value) }
    }
    const team = fields.get('team_id'), user = fields.get('user_id'), trigger = fields.get('trigger_id')
    if (fields.get('command') !== '/crewmesh' || fields.get('api_app_id') !== appId ||
      !team || !/^T[A-Z0-9]{5,63}$/.test(team) || !user || !/^[UW][A-Z0-9]{5,63}$/.test(user) ||
      !trigger || !/^[0-9]{1,32}\.[0-9]{1,32}\.[A-Za-z0-9]{1,128}$/.test(trigger)) return undefined
    return { workspaceId: team, userId: user, triggerId: trigger, action: parseAction(fields.get('text') ?? '') }
  } catch { return undefined }
}

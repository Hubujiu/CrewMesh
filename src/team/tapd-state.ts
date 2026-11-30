import type { TapdImportView, TapdInstanceView, TapdKind, TapdRuleView } from '../shared/tapd.js'
import type { TapdField, TapdMirrors } from './tapd-tasks.js'
import type { TapdWebhookEvent } from './tapd-webhook.js'

export type Instance = TapdInstanceView & { credential: string }

type Schedule = { nextAt: number; attempts: number }

export type Page = { kind: TapdKind; cursor?: string }

export type Destination = {
  instanceId: string
  projectId: string
  projectName: string
  spaceId: string
  ownerId: string
}

export type Import = TapdImportView & Destination & Schedule & { page: Page }

export type Rule = TapdRuleView &
  Destination & {
    start: number
    exportStart?: number
    mirrors: TapdMirrors
    webhook?: string
    poll: Schedule & { watermark: number; window?: { until: number; page: Page } }
  }

type Delivery = Schedule & { id: string; ruleId: string; event: TapdWebhookEvent }

export type Outbound = Schedule & {
  id: string
  ruleId: string
  taskId: string
  actorId: string
  kind: TapdKind
  fields: TapdField[]
  revision: number
  create?: { since: number }
  error?: string
}

export interface TapdState {
  instances: Instance[]
  rules: Rule[]
  imports: Import[]
  deliveries: Delivery[]
  outbound: Outbound[]
  receipts: string[]
}

import { z } from 'zod'

export const pairedRunProgressPath = '/api/machines/runs/conversation-progress'
export const pairedRunReplyLimit = 64_000
export const pairedRunToolLimit = 32
export const pairedRunReasoningLimit = 16
export const pairedRunProgressBodyLimit = 2 * 1024 * 1024

const offset = z.int().min(0).max(pairedRunReplyLimit)
const order = z.int().min(1).max(pairedRunToolLimit + pairedRunReasoningLimit)
const id = z.string().min(1).max(128)
const activity = z.strictObject({
  id, tool: z.string().min(1).max(256), state: z.enum(['running', 'completed', 'failed']),
  replyOffset: offset, order, input: z.string().max(1200).optional(), output: z.string().max(2000).optional(), exitCode: z.int().optional(),
})
const reasoning = z.strictObject({
  id, state: z.enum(['thinking', 'completed']), replyOffset: offset, order,
  parts: z.record(z.string().regex(/^[0-3]$/), z.string().max(1000)),
})

export const pairedRunProgressSchema = z.strictObject({
  revision: z.int().positive(), reply: z.string().max(pairedRunReplyLimit),
  activity: z.array(activity).max(pairedRunToolLimit), reasoning: z.array(reasoning).max(pairedRunReasoningLimit),
  streamPhase: z.enum(['thinking', 'replying', 'tool']).optional(),
})

export type PairedRunProgress = z.infer<typeof pairedRunProgressSchema>

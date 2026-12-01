export const agentAvatars = ['bot', 'code', 'compass', 'sparkles', 'book', 'flask'] as const
export type AgentAvatar = typeof agentAvatars[number]

export interface AgentIdentity {
  id: string
  name: string
  avatar: AgentAvatar
  avatarImage?: string
}

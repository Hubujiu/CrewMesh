import { channels } from '../shared/application-api.js'

const events = new Set(['changed', 'notificationOpen', 'workspaceDeepLinkReady'])
export const applicationMethods = Object.entries(channels).filter(([key]) => !events.has(key))
export const applicationChannels = new Map(applicationMethods)

import { useReducer } from 'react'
import type { Iteration } from '../../shared/project'

export type ProjectPage = 'tasks' | 'triage' | 'iterations' | 'epics' | 'views' | 'config'
export type HomePage = 'inbox' | 'tasks' | 'assistant' | 'agents' | 'crews' | 'market' | 'documents' | 'skills' | 'automation'
export type SettingsPage = 'organization' | 'spaces' | 'members' | 'integrations' | 'transfer' | 'agents' | 'crews' | 'runtime' | 'profile' | 'personal-tokens' | 'account-bindings' | 'preferences'
  | 'labels' | 'statuses' | 'relationTypes' | 'fields' | 'git'
  | 'shortcuts' | 'notifications' | 'getting-started' | 'about'
export type SpaceSection = 'members' | 'workflow' | 'labels' | 'iteration' | 'triage' | 'estimates' | 'git'
export type IterationView = 'list' | 'planning' | 'backlog'
export type MemberView = 'agents' | 'my-agents' | 'crews' | 'my-crews' | 'people' | 'runtime'

export type PlanningTab = 'summary' | 'tasks' | 'planning'
export type PlanningFilter = { id: string; group: 'assignee' | 'label' | 'iteration' | 'priority' | 'epic' | 'space'; key: string; name: string }

export type Route =
  | { area: 'home'; page: HomePage; spaceId?: string; builtInAssistantSpaceId?: string; assistantAutomationOnly?: true; entityId?: string; documentCollectionId?: string; documentTaskId?: string; commentId?: string; projectPage?: ProjectPage; iterationId?: string; iterationView?: IterationView; iterationStatus?: Iteration['status']; epicId?: string; planningTab?: PlanningTab; planningFilterGroup?: PlanningFilter['group']; planningFilterKey?: string; planningFilterName?: string; viewId?: string; agentId?: string; crewId?: string; conversationId?: string; newTaskChat?: true; taskRemoteTargetId?: string }
  | { area: 'settings'; page: SettingsPage; spaceId?: string; section?: SpaceSection; entityId?: string }
  | { area: 'members'; page: MemberView; spaceId?: string; entityId?: string }
  | { area: 'chat'; builtInAssistantSpaceId?: string; entityId?: string; agentId?: string; crewId?: string; directPeerId?: string; channelId?: string; turnId?: string }

interface History {
  entries: Route[]
  current: number
}

type Navigation =
  | { type: 'push'; route: Route }
  | { type: 'replace'; route: Route; from: Route }
  | { type: 'move'; delta: -1 | 1 }

export function sameRoute(left: Route, right: Route) {
  return Object.keys(left).every(key => Reflect.get(left, key) === Reflect.get(right, key))
    && Object.keys(right).every(key => Reflect.get(right, key) === Reflect.get(left, key))
}

export function conversationSelection(route: Route) {
  if (route.area === 'chat' && !route.directPeerId && !route.channelId || route.area === 'home' && route.page === 'assistant') {
    return { id: route.entityId, agentId: route.agentId, crewId: route.crewId }
  }
  if (route.area === 'home' && route.page === 'automation' && route.entityId && route.conversationId) return { id: route.conversationId }
  if (route.area === 'home' && route.page === 'tasks' && route.entityId && (route.conversationId || route.newTaskChat)) {
    return { id: route.conversationId, agentId: route.newTaskChat ? route.agentId : undefined }
  }
}

function update(state: History, action: Navigation): History {
  if (action.type === 'move') {
    const current = state.current + action.delta
    return current < 0 || current >= state.entries.length ? state : { ...state, current }
  }
  const active = state.entries[state.current]
  if (action.type === 'replace') {
    const index = state.entries.lastIndexOf(action.from)
    if (index < 0 || sameRoute(action.from, action.route)) return state
    return { ...state, entries: state.entries.map((entry, position) => position === index ? action.route : entry) }
  }
  if (sameRoute(active, action.route)) return state
  const entries = [...state.entries.slice(Math.max(0, state.current - 98), state.current + 1), action.route]
  return { entries, current: entries.length - 1 }
}

export function useWorkspaceNavigation(initial: Route) {
  const [state, dispatch] = useReducer(update, initial, route => ({ entries: [route], current: 0 }))
  const { entries, current } = state
  return {
    route: entries[current],
    previous: entries[current - 1],
    next: entries[current + 1],
    lastInArea: (area: Route['area']) => entries.slice(0, current + 1).findLast(entry => entry.area === area),
    push: (route: Route) => dispatch({ type: 'push', route }),
    replace: (route: Route, from: Route) => dispatch({ type: 'replace', route, from }),
    move: (delta: -1 | 1) => dispatch({ type: 'move', delta }),
  }
}

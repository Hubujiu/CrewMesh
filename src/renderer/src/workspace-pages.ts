import { loadPage } from './page-loader'
import type { PointerEvent } from 'react'
import type { HomePage, MemberView, Route, SettingsPage } from './workspace-navigation'

export { AgentDirectory, UnavailableAgentRoute } from './AgentDirectory'
export const AccountForm = loadPage(async () => (await import('./WorkspaceSettings')).AccountForm)
export const MembersPage = loadPage(async () => (await import('./WorkspaceSettings')).MembersPage)
export const OrganizationSettings = loadPage(async () => (await import('./WorkspaceSettings')).OrganizationSettings)
export const ProfileSettings = loadPage(async () => (await import('./WorkspaceSettings')).ProfileSettings)
export const SpacesPage = loadPage(async () => (await import('./WorkspaceSettings')).SpacesPage)
export const PreferencesPage = loadPage(async () => (await import('./Preferences')).PreferencesPage)
export const LocalMachineOverview = loadPage(async () => (await import('./LocalMachineOverview')).LocalMachineOverview)
export const MachinesPage = loadPage(async () => (await import('./MachinesPage')).MachinesPage)
export const GitSettings = loadPage(async () => (await import('./GitSettings')).GitSettings)
export const PersonalTokens = loadPage(async () => (await import('./PersonalTokens')).PersonalTokens)
export const DocumentsPage = loadPage(async () => (await import('./Documents')).DocumentsPage)
export const IntegrationsPage = loadPage(async () => (await import('./Integrations')).IntegrationsPage)
export const PersonalAccountBindings = loadPage(async () => (await import('./PersonalAccountBindings')).PersonalAccountBindings)
export const MarketPage = loadPage(async () => (await import('./Market')).MarketPage)
export const SpaceSkillsPage = loadPage(async () => (await import('./Market')).SpaceSkillsPage)
export const AutomationPage = loadPage(async () => (await import('./Operations')).AutomationPage)
export const CrewsPage = loadPage(async () => (await import('./Operations')).CrewsPage)
export const TasksPage = loadPage(async () => (await import('./Tasks')).TasksPage)
export const TransferPage = loadPage(async () => (await import('./Transfer')).TransferPage)
export const OrganizationTaskDefaults = loadPage(async () => (await import('./OrganizationTaskDefaults')).OrganizationTaskDefaults)

type Page = HomePage | MemberView | SettingsPage
const destinations: Partial<Record<Page, { preload: () => void }>> = {
  tasks: TasksPage, crews: CrewsPage, 'my-crews': CrewsPage,
  documents: DocumentsPage, market: MarketPage, skills: SpaceSkillsPage, automation: AutomationPage,
  organization: OrganizationSettings, spaces: SpacesPage, members: MembersPage, people: MembersPage, runtime: MachinesPage,
  integrations: IntegrationsPage, transfer: TransferPage, git: GitSettings, profile: ProfileSettings,
  'personal-tokens': PersonalTokens, 'account-bindings': PersonalAccountBindings,
  preferences: PreferencesPage, shortcuts: PreferencesPage, notifications: PreferencesPage, 'getting-started': PreferencesPage, about: PreferencesPage,
  labels: OrganizationTaskDefaults, statuses: OrganizationTaskDefaults, relationTypes: OrganizationTaskDefaults, fields: OrganizationTaskDefaults,
}
export function preloadRoute(route: Route) {
  if (route.area === 'chat') return
  if (route.area === 'home' && route.page === 'crews') {
    if (route.entityId) CrewsPage.preload()
  } else if (route.page === 'runtime' && route.entityId === 'local') LocalMachineOverview.preload()
  else destinations[route.page]?.preload()
}

let hoverTimer: number | undefined
export function pageIntent(page?: Page) {
  const view = page && destinations[page]
  if (!view) return
  return {
    onFocus: view.preload,
    onPointerDown: view.preload,
    onPointerEnter(event: PointerEvent) {
      if (event.pointerType !== 'mouse') return
      const target = event.currentTarget
      window.clearTimeout(hoverTimer)
      hoverTimer = window.setTimeout(() => { if (target.isConnected && target.matches(':hover')) view.preload() }, 80)
    },
    onPointerLeave: () => window.clearTimeout(hoverTimer),
  }
}

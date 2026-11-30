import { TeamStore as Store } from '../../src/team/store.ts'
import { fixtureTeamStore } from './team-storage.mjs'

export const TeamStore = fixtureTeamStore(Store)

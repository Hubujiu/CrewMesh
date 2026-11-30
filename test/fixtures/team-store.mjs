import { TeamStore as Store } from '../../out/team-server/team/store.js'
import { fixtureTeamStore } from './team-storage.mjs'

export const TeamStore = fixtureTeamStore(Store)

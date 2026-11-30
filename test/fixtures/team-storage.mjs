import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'

export function fixtureTeamStore(Store) {
  return class extends Store {
    constructor(file, fixtureName, ...options) {
      super({
        attachmentDirectory: dirname(file), attachmentNamespace: basename(file),
        persistence: {
          load() {
            try { return readFileSync(file, 'utf8') }
            catch (error) { if (error.code !== 'ENOENT') throw error }
          },
          save(json) {
            mkdirSync(dirname(file), { recursive: true })
            writeFileSync(file + '.tmp', json, { mode: 0o600 })
            renameSync(file + '.tmp', file)
          },
          close() {},
        },
      }, ...options)
      this.fixtureName = fixtureName
    }

    registerFixtureOwner() {
      return this.authenticate({ type: 'register', name: this.fixtureName ?? 'Fixture owner',
        email: 'fixture-owner@example.test', password: 'temporary-fixture-password' })
    }
  }
}

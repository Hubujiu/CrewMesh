const { builtinModules } = require('node:module')

const names = builtinModules.map(name => RegExp.escape(name.replace(/^node:/, '')))
const nodeBuiltin = '^(?:node:)?(?:' + names.join('|') + ')$'
const electronPackage = '(?:^electron|(?:^|/)node_modules/electron)(?:/|$)'

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'clients-use-workspace-api',
      severity: 'error',
      from: { path: '^src/(cli|core|main|preload|renderer)/' },
      to: { path: '^src/team/' },
    },
    {
      name: 'workspace-database-is-postgres',
      severity: 'error',
      from: { path: '^src/team/' },
      to: { path: '^(?:node:)?sqlite$' },
    },
    {
      name: 'headless-and-renderer-no-electron',
      severity: 'error',
      from: { path: '^src/(cli|core|renderer|runtime|shared|team)/' },
      to: { reachable: true, path: electronPackage },
    },
    {
      name: 'renderer-no-node',
      severity: 'error',
      from: { path: '^src/renderer/' },
      to: { reachable: true, path: nodeBuiltin },
    },
    {
      name: 'no-source-cycles',
      severity: 'error',
      from: { path: '^src/' },
      to: { circular: true },
    },
    {
      name: 'persistent-schema-types-only',
      severity: 'error',
      from: { path: '^src/team/state\\.ts$' },
      to: { dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'shared-imports',
      severity: 'error',
      from: { path: '^src/shared/' },
      to: { path: '^src/', pathNot: '^src/shared/' },
    },
    ...['renderer', 'preload', 'team', 'runtime'].map(layer => ({
      name: `${layer}-imports`,
      severity: 'error',
      from: { path: `^src/${layer}/` },
      to: { path: '^src/', pathNot: `^src/(${layer}|shared)/` },
    })),
  ],
  options: {
    includeOnly: ['^src/', nodeBuiltin, electronPackage],
    doNotFollow: { path: '(?:^|/)node_modules/' },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
  },
}

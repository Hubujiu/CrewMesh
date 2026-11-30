import { defineConfig } from 'vite'
import { cliCommandHelp } from './scripts/cli-command-help.mjs'

export default defineConfig({
  plugins: [cliCommandHelp()],
  build: {
    ssr: true,
    rollupOptions: { input: { index: 'src/core/index.ts', application: 'src/cli/application.ts' } },
    target: 'node24',
    outDir: 'out/core',
    emptyOutDir: true,
  },
})

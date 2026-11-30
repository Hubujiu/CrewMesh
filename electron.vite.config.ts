import { defineConfig } from 'electron-vite'

export default defineConfig({
  main: {},
  preload: {
    build: {
      lib: { entry: 'src/preload/index.ts', formats: ['cjs'], fileName: () => 'index.cjs' },
    },
  },
  renderer: {
    oxc: { jsx: { runtime: 'automatic' } },
    build: { minify: true },
    plugins: [{
      name: 'crewmesh:renderer-port',
      configureServer(server) {
        const httpServer = server.httpServer
        httpServer?.once('listening', () => {
          const address = httpServer.address()
          // electron-vite reads the configured port to set ELECTRON_RENDERER_URL.
          if (address && typeof address === 'object') server.config.server.port = address.port
        })
      },
    }],
    server: {
      host: '127.0.0.1',
      port: 5173,
      proxy: {
        '/__bridge': {
          target: `http://127.0.0.1:${process.env.CREWMESH_DEV_BRIDGE_PORT ?? '45821'}`,
          changeOrigin: true,
          ws: true,
          rewrite: path => path.replace(/^\/__bridge/, ''),
        },
      },
    },
  },
})

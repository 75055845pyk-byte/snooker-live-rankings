import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Exposes the repository's data/*.json to the app in dev (middleware) and in
 * production builds (emitted as static assets under dist/data/), so the
 * pipeline-written JSON stays the single source of truth.
 */
function dataDirPlugin(): Plugin {
  const dataDir = path.resolve(process.cwd(), 'data')
  const listFiles = () =>
    fs.existsSync(dataDir) ? fs.readdirSync(dataDir).filter((f) => f.endsWith('.json')) : []

  return {
    name: 'snooker-tracker-data-dir',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url || '').split('?')[0]
        const m = url.match(/\/data\/([a-z_]+\.json)$/)
        if (m && listFiles().includes(m[1])) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          res.end(fs.readFileSync(path.join(dataDir, m[1])))
          return
        }
        next()
      })
    },
    generateBundle() {
      for (const f of listFiles()) {
        this.emitFile({
          type: 'asset',
          fileName: `data/${f}`,
          source: fs.readFileSync(path.join(dataDir, f)),
        })
      }
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), dataDirPlugin()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
  },
})

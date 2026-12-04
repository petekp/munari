import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build, preview } from 'vite'
import { phoneReportReceiver } from '../phoneReports.mjs'

const root = import.meta.dirname
const dist = path.resolve(process.env.MUNARI_DIST ?? path.join(root, '../../packages/react/dist'))
const output = mkdtempSync(path.join(tmpdir(), 'munari-shared-light-site-'))
const reports = process.env.MUNARI_LIGHT_RESULTS
  ? path.resolve(process.env.MUNARI_LIGHT_RESULTS)
  : mkdtempSync(path.join(tmpdir(), 'munari-shared-light-results-'))
mkdirSync(reports, { recursive: true })
const alias = ['gpu', 'snapdom', 'style.css'].map((entry) => ({
  find: '@petepetrash/munari/' + entry,
  replacement: path.join(dist, entry === 'style.css' ? entry : entry + '.js'),
}))
const record = phoneReportReceiver({
  directory: reports,
  maxBytes: 5_000_000,
  startupLog: (data, browser) => ({
    stage: data.stage, detail: String(data.detail ?? '').slice(0, 180), gpu: data.gpu, secure: data.secure, browser,
  }),
  savedLog: data => ({
    trip: data.trip, name: data.name, browser: data.browser, engine: data.engine, failures: data.failures?.map(f => f.detail),
  }),
})
const profile = process.env.MUNARI_STARTUP_PROFILE === '1'
  ? [(await import('./startupProfile.mjs')).startupProfile(dist, process.env.MUNARI_STARTUP_PRELOAD_TRIAL === '1')] : []
const options = {
  plugins: profile,
  root,
  configFile: false,
  logLevel: 'warn',
  resolve: { alias },
  esbuild: { jsx: 'automatic' },
  publicDir: false,
  build: { outDir: output, emptyOutDir: true },
}
let server
try {
  await build(options)
  const host = process.env.MUNARI_LIGHT_HOST
  server = await preview({
    ...options,
    plugins: [
      {
        name: 'layout-results',
        configurePreviewServer(p) {
          p.middlewares.use(record)
        },
      },
    ],
    preview: {
      host: '127.0.0.1',
      port: Number(process.env.MUNARI_LIGHT_PORT ?? 0),
      strictPort: true,
      allowedHosts: host ? [host] : [],
    },
  })
  console.log(JSON.stringify({ port: server.httpServer.address().port, reports, output }))
  await Promise.race([once(process, 'SIGTERM'), once(process, 'SIGINT')])
} finally {
  if (server) await server.close()
  rmSync(output, { recursive: true, force: true })
}

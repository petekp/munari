import { once } from 'node:events'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build, preview } from 'vite'
import { phoneReportReceiver } from '../../phoneReports.mjs'
import { writeCodedMovie } from '../codedMovie.mjs'

const root = import.meta.dirname
const repo = path.resolve(root, '../../..')
const dist = path.resolve(process.env.MUNARI_MOBILE_DIST ?? path.join(repo, 'packages/react/dist'))
const output = mkdtempSync(path.join(tmpdir(), 'munari-phone-graphics-'))
const reports = path.resolve(process.env.MUNARI_GRAPHICS_RESULTS ?? path.join(output, 'results'))
mkdirSync(reports, { recursive: true })
const outDir = path.join(output, 'site')
const alias = ['gpu', 'snapdom', 'style.css'].map((entry) => ({
  find: '@petepetrash/munari/' + entry,
  replacement: path.join(dist, entry === 'style.css' ? entry : entry + '.js'),
}))
const record = phoneReportReceiver({
  directory: reports,
  maxBytes: 2_000_000,
  startupLog: (data, agent) => ({
    page: data.event, detail: String(data.detail ?? '').slice(0, 240), secure: data.secure,
    gpu: data.gpu, nativeCapture: data.nativeCapture, agent,
  }),
  savedLog: (data, agent, file) => ({
    trip: data.trip, name: data.name, frames: data.frames?.length, images: data.images?.length, agent, saved: file,
  }),
})

const endpoint = {
  name: 'private-phone-results',
  configurePreviewServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.method === 'GET' && /^\/(?:\?|$)/.test(req.url))
        console.log(JSON.stringify({ page: 'request', agent: req.headers['user-agent'] }))
      return record(req, res, next)
    })
  },
}
const options = {
  root,
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  resolve: { alias },
  esbuild: { jsx: 'automatic' },
  build: {
    outDir,
    emptyOutDir: true,
    rollupOptions: {
      input: Object.fromEntries(
        ['index', 'comparison', 'arm', 'voiceover'].map((name) => [name, path.join(root, name + '.html')]),
      ),
    },
  },
}
let server
try {
  await build(options)
  const film = path.join(repo, 'apps/lab/src/scenes/genie/film.mp4')
  writeCodedMovie(film, path.join(outDir, 'coded.mp4'))
  writeCodedMovie(film, path.join(outDir, 'comparison.mp4'), { colorPatch: true })
  const host = process.env.MUNARI_GRAPHICS_HOST
  server = await preview({
    ...options,
    plugins: [endpoint],
    preview: {
      host: '127.0.0.1',
      port: Number(process.env.MUNARI_GRAPHICS_PORT ?? 0),
      strictPort: true,
      allowedHosts: host ? [host] : [],
    },
  })
  console.log(JSON.stringify({ port: server.httpServer.address().port, reports }))
  await Promise.race([once(process, 'SIGTERM'), once(process, 'SIGINT')])
} finally {
  if (server) await server.close()
  rmSync(outDir, { recursive: true, force: true })
}

import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build, preview } from 'vite'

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
const revisions = new Map()
async function record(req, res) {
  try {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 5000000) {
        res.writeHead(413).end()
        return
      }
      chunks.push(chunk)
    }
    const body = Buffer.concat(chunks),
      data = JSON.parse(body)
    if (req.url === '/startup') {
      console.log(
        JSON.stringify({
          stage: data.stage,
          detail: String(data.detail ?? '').slice(0, 180),
          gpu: data.gpu,
          secure: data.secure,
          browser: req.headers['user-agent'],
        }),
      )
      res.writeHead(204).end()
      return
    }
    assert.match(data.trip, /^[0-9a-f-]{36}$/i)
    assert.ok(Number.isSafeInteger(data.seq) && data.seq > 0)
    const last = revisions.get(data.trip) ?? 0
    if (data.seq > last) {
      const file = path.join(reports, data.trip + '.json')
      writeFileSync(file + '.pending', body, { mode: 0o600 })
      renameSync(file + '.pending', file)
      revisions.set(data.trip, data.seq)
      console.log(
        JSON.stringify({
          trip: data.trip,
          name: data.name,
          browser: data.browser,
          engine: data.engine,
          failures: data.failures?.map((f) => f.detail),
        }),
      )
    }
    res.writeHead(data.seq >= last ? 204 : 409).end()
  } catch {
    res.writeHead(400).end()
  }
}
const options = {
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
          p.middlewares.use((req, res, next) => {
            if (req.method === 'POST' && ['/result', '/startup'].includes(req.url)) {
              void record(req, res)
              return
            }
            next()
          })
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

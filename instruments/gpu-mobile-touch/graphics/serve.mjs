import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build, preview } from 'vite'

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
const trialSequence = new Map()

async function record(req, res) {
  try {
    let size = 0
    const chunks = []
    for await (const chunk of req) {
      size += chunk.length
      if (size > 2_000_000) {
        res.writeHead(413).end()
        return
      }
      chunks.push(chunk)
    }
    const body = Buffer.concat(chunks)
    const data = JSON.parse(body.toString('utf8'))
    if (req.url === '/startup') {
      console.log(
        JSON.stringify({
          page: data.event,
          detail: String(data.detail ?? '').slice(0, 240),
          secure: data.secure,
          gpu: data.gpu,
          nativeCapture: data.nativeCapture,
          agent: req.headers['user-agent'],
        }),
      )
      res.writeHead(204).end()
      return
    }
    assert.match(data.trip, /^[0-9a-f-]{36}$/i)
    assert.ok(Number.isSafeInteger(data.seq) && data.seq > 0)
    const last = trialSequence.get(data.trip) ?? 0
    if (data.seq > last) {
      const file = path.join(reports, data.trip + '.json')
      writeFileSync(file + '.pending', body, { mode: 0o600 })
      renameSync(file + '.pending', file)
      trialSequence.set(data.trip, data.seq)
      console.log(
        JSON.stringify({
          trip: data.trip,
          name: data.name,
          frames: data.frames.length,
          images: data.images.length,
          agent: req.headers['user-agent'],
          saved: file,
        }),
      )
    }
    res.writeHead(data.seq >= last ? 204 : 409).end()
  } catch {
    res.writeHead(400).end()
  }
}

const endpoint = {
  name: 'private-phone-results',
  configurePreviewServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.method === 'POST' && ['/result', '/startup'].includes(req.url)) {
        void record(req, res)
        return
      }
      if (req.method === 'GET' && /^\/(?:\?|$)/.test(req.url))
        console.log(JSON.stringify({ page: 'request', agent: req.headers['user-agent'] }))
      next()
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
  build: { outDir, emptyOutDir: true },
}
let server
try {
  await build(options)
  const band = [
    'fps=24',
    'scale=320:180',
    'setsar=1',
    'drawbox=x=0:y=0:w=320:h=32:color=black:t=fill',
    'drawbox=x=0:y=0:w=40:h=32:color=white:t=fill',
  ]
  for (let bit = 0; bit < 6; bit++) {
    band.push(`drawbox=x=${40 * (bit + 1)}:y=0:w=40:h=32:color=white:t=fill:enable='mod(floor(n/${2 ** bit}),2)'`)
  }
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-i',
    path.join(repo, 'apps/lab/src/scenes/genie/film.mp4'),
    '-t',
    '8',
    '-an',
    '-vf',
    band.join(','),
    '-c:v',
    'libx264',
    '-threads',
    '2',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    path.join(outDir, 'coded.mp4'),
  ])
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

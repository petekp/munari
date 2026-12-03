import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, renameSync, writeFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { isIPv4 } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { defaultDist, serveMobileFixture } from './fixtureServer.mjs'
import { readMobileState } from './fixtureState.mjs'
import { collectManualTouch } from './manualClient.mjs'
import { nextManualStage } from './manualTrip.ts'
import { summarizeSwipeMedia } from './mediaConcurrency.ts'

const bind = process.env.MUNARI_MOBILE_BIND_ADDRESS ?? ''
const [a, b] = bind.split('.').map(Number)
const privateIP = a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) ||
  (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
assert.ok(isIPv4(bind) && privateIP, 'Set MUNARI_MOBILE_BIND_ADDRESS to the intended private or loopback IPv4 address')
const dist = path.resolve(process.env.MUNARI_MOBILE_DIST ?? defaultDist)
const fixture = await serveMobileFixture({ dist })
const folder = mkdtempSync(path.join(tmpdir(), 'munari-manual-touch-'))
const reports = new Map()

function beginTrial() {
  const route = '/manual-result/' + randomUUID()
  const output = path.join(folder, `trial-${reports.size + 1}.json`)
  reports.set(route, { output, revision: 0, finished: false })
  console.log(JSON.stringify({ opened: output }))
  return `<script>(${collectManualTouch.toString()})(${readMobileState.toString()},${nextManualStage.toString()},${JSON.stringify(route)})</script>`
}

const intro = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Munari touch check</title>
<main style="max-width:38rem;margin:12vh auto 0;padding:20px;font:18px/1.45 system-ui">
<h1>Touch check</h1>
<p>Tap the <strong>Keep this setting</strong> checkbox, scroll to <strong>Card 18</strong>, then come back to the checkbox.</p>
<p>Use as many swipes as you need. The page tells you when to turn around and when you’re done.</p>
<a href="/touch" style="display:inline-block;padding:12px 16px;border-radius:8px;background:#123863;color:white">Start touch check</a>
</main></html>`

function record(req, res, report) {
  let body = ''
  req.setEncoding('utf8')
  req.on('data', chunk => {
    body += chunk
    if (body.length > 800_000) {
      res.writeHead(413).end()
      req.destroy()
    }
  })
  req.on('end', () => {
    try {
      const { revision, finished, stage, context, navigation, tap, routeTouches, viewport, rendererAt,
        firstSceneAt, engine, fallbackAdapter, checkpoints, movement, gaps, samples } = JSON.parse(body)
      assert.ok(Number.isInteger(revision) && revision > 0)
      assert.ok(finished === true || finished === false)
      assert.ok(Array.isArray(samples) && samples.length <= 1800)
      if (revision > report.revision && !report.finished) {
        const start = checkpoints.tap.at
        const end = checkpoints.return?.at ?? samples.at(-1)?.at ?? start
        const mediaFor = key => summarizeSwipeMedia(samples.map(sample => ({ ...sample, videos: sample[key] })), start, end)
        const data = {
          revision, finished, stage, context, navigation, tap, routeTouches, viewport, rendererAt, firstSceneAt,
          engine, fallbackAdapter, checkpoints, movement, gaps, samples,
          concurrentVisibleSourcePlayback: {
            all: mediaFor('videos'), native: mediaFor('native'), sceneRows: mediaFor('scene'),
          },
        }
        const temporary = report.output + '.pending'
        writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 })
        renameSync(temporary, report.output)
        report.revision = revision
        report.finished = finished
        console.log(JSON.stringify({ saved: report.output, stage, finished }))
      }
      const saved = revision === report.revision && finished === report.finished
      res.writeHead(saved ? 204 : 409).end()
    } catch { res.writeHead(400).end() }
  })
}

const proxy = createServer((req, res) => {
  const pathname = new URL(req.url, 'http://private.test').pathname
  if (req.method === 'POST') {
    const report = reports.get(pathname)
    if (report) record(req, res, report)
    else res.writeHead(404).end()
    return
  }
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return }
  if (pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(intro)
    return
  }
  const headers = { host: '127.0.0.1:' + fixture.port, 'accept-encoding': 'identity' }
  if (req.headers.range) headers.range = req.headers.range
  const upstream = request({
    host: '127.0.0.1', port: fixture.port, path: pathname === '/touch' ? '/' : req.url, method: req.method, headers,
  }, response => {
    if (req.method === 'GET' && pathname === '/touch' && response.statusCode === 200) {
      let html = ''
      response.setEncoding('utf8')
      response.on('data', chunk => { html += chunk })
      response.on('end', () => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        res.end(html.replace('</body>', beginTrial() + '</body>'))
      })
    } else {
      res.writeHead(response.statusCode ?? 502, response.headers)
      response.pipe(res)
    }
  })
  upstream.on('error', () => { res.writeHead(502).end() })
  upstream.end()
})

try {
  proxy.listen(0, bind)
  await once(proxy, 'listening')
  console.log(JSON.stringify({ url: 'http://' + bind + ':' + proxy.address().port + '/', folder, dist }))
  await Promise.race([once(process, 'SIGTERM'), once(process, 'SIGINT')])
} finally {
  if (proxy.listening) {
    const closing = once(proxy, 'close')
    proxy.close()
    proxy.closeAllConnections()
    await closing
  }
  await fixture.close()
}

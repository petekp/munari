import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { serveMobileFixture } from './fixtureServer.mjs'
import { writeCodedMovie } from './codedMovie.mjs'

const folder = mkdtempSync(path.join(tmpdir(), 'munari-cold-movie-'))
const film = path.join(folder, 'film.mp4')
const fixtures = []
let server
try {
  writeCodedMovie(path.resolve(import.meta.dirname, '../../apps/lab/src/scenes/genie/film.mp4'), film)
  for (const visibleMedia of [false, true]) fixtures.push(await serveMobileFixture({ film, visibleMedia }))
  server = createServer((req, res) => {
    const route = new URL(req.url, 'http://127.0.0.1')
    const nearby = route.pathname === '/' && route.searchParams.get('media') === 'nearby'
    const upstream = fixtures[nearby ? 1 : 0]
    const headers = { host: '127.0.0.1:' + upstream.port, 'accept-encoding': 'identity' }
    if (req.headers.range) headers.range = req.headers.range
    const proxy = request(
      { host: '127.0.0.1', port: upstream.port, path: route.pathname, method: req.method, headers },
      (response) => {
        res.writeHead(response.statusCode ?? 502, response.headers)
        response.on('error', () => res.destroy())
        response.pipe(res)
      },
    )
    res.on('close', () => {
      if (!res.writableFinished) proxy.destroy()
    })
    proxy.on('error', () => {
      if (!res.headersSent) res.writeHead(502)
      res.end()
    })
    req.pipe(proxy)
  })
  server.listen(Number(process.env.MUNARI_COLD_PORT ?? 0), '127.0.0.1')
  await once(server, 'listening')
  console.log(JSON.stringify({ port: server.address().port }))
  await Promise.race([once(process, 'SIGINT'), once(process, 'SIGTERM')])
} finally {
  server?.close()
  server?.closeAllConnections()
  for (const fixture of fixtures) await fixture.close()
  rmSync(folder, { recursive: true, force: true })
}

import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { build, preview } from 'vite'
import { createServer } from '../checkServer.mjs'

const root = import.meta.dirname
export const defaultDist = path.join(root, '../../packages/react/dist')

export async function serveMobileFixture({
  dist = defaultDist,
  visibleMedia = false,
  nativeLazy = false,
  bindAddress = '127.0.0.1',
  film = path.join(root, '../../apps/lab/src/scenes/genie/film.mp4'),
} = {}) {
  const alias = [
    { find: /^@petepetrash\/munari\/gpu$/, replacement: path.join(dist, 'gpu.js') },
    { find: /^@petepetrash\/munari\/style\.css$/, replacement: path.join(dist, 'style.css') },
  ]
  const options = { root, configFile: false, logLevel: 'warn', resolve: { alias }, esbuild: { jsx: 'automatic' } }
  const outDir = mkdtempSync(path.join(tmpdir(), 'munari-mobile-touch-'))
  const removeBuild = () => rmSync(outDir, { recursive: true, force: true })
  try {
    const ssr = await createServer({ ...options, server: { middlewareMode: true, hmr: false } })
    try {
      const { App } = await ssr.ssrLoadModule('/touchFixture.tsx')
      await build({ ...options, build: { outDir, emptyOutDir: true } })
      const file = path.join(outDir, 'index.html')
      const html = readFileSync(file, 'utf8')
      const mount = '<div id="cards"></div>'
      assert.ok(html.includes(mount), 'Built fixture is missing the SSR mount')
      const markup = renderToString(createElement(App, { visibleMedia, nativeLazy }))
      writeFileSync(file, html.replace(mount, `<div id="cards" data-visible-media="${visibleMedia}" data-native-lazy="${nativeLazy}">${markup}</div>`))
      copyFileSync(film, path.join(outDir, 'film.mp4'))
    } finally {
      await ssr.close()
    }
    const server = await preview({ ...options, build: { outDir }, preview: { host: bindAddress, port: 0 } })
    return {
      port: server.httpServer.address().port,
      async close() {
        try {
          await server.close()
        } finally {
          removeBuild()
        }
      },
    }
  } catch (error) {
    removeBuild()
    throw error
  }
}

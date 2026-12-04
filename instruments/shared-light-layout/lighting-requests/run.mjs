import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer-core'
import { build, preview } from 'vite'
import { requireChrome } from '../../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../../webgpuChrome.mjs'

const root = import.meta.dirname
const dist = path.resolve(process.argv[2] ?? path.join(root, '../../../packages/react/dist'))
const modules = ['staticTextures', 'softboxTableData', 'ltc64Half']
const chunks = new Map()
const outDir = await mkdtemp(path.join(tmpdir(), 'munari-lighting-requests-'))
const options = {
  root,
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: Object.fromEntries(['gpu', 'snapdom'].map((k) => ['@petepetrash/munari/' + k, path.join(dist, k + '.js')])),
  },
  build: { outDir, target: 'es2022', emptyOutDir: true },
  plugins: [
    {
      name: 'identify-lighting-modules',
      generateBundle(_, bundle) {
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk') continue
          for (const id of Object.keys(chunk.modules)) {
            const name = path.basename(id, '.js')
            if (modules.includes(name) || name === 'finishOpaque.gen') chunks.set(name, '/' + chunk.fileName)
          }
        }
      },
    },
  ],
}
async function check(origin, mode) {
  const unsupported = mode === 'unsupported',
    material = mode === 'opaque'
  const args = unsupported
    ? ['--disable-features=CanvasDrawElement,WebGPUService']
    : [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement']
  const browser = await puppeteer.launch({ executablePath: requireChrome(), headless: true, args })
  try {
    const page = await browser.newPage(),
      seen = [],
      held = [],
      errors = []
    let holdShader = material
    page.on('pageerror', (e) => errors.push(e.message))
    await page.setRequestInterception(true)
    page.on('request', (request) => {
      const url = new URL(request.url()).pathname
      seen.push(url)
      if (holdShader && url === chunks.get('finishOpaque.gen')) held.push(request)
      else void request.continue()
    })
    await page.goto(origin + '?' + mode, { waitUntil: 'domcontentloaded' })
    if (material) {
      const until = Date.now() + 8000
      const allRequested = () => held.length > 0 && modules.every((k) => seen.includes(chunks.get(k)))
      while (!allRequested() && Date.now() < until) await delay(20)
      const parallel = allRequested()
      holdShader = false
      await Promise.all(held.map((r) => r.continue()))
      assert.ok(parallel, 'Lighting requests waited for the finish shader response')
    }
    if (material || mode === 'unlit')
      await page.waitForFunction(() => window.lightingCheck.scene && window.lightingCheck.hardware)
    else {
      if (unsupported)
        await page.waitForFunction(() =>
          ['adapter-unavailable', 'renderer-unavailable', 'software-rendering'].includes(window.lightingCheck.reason),
        )
      if (mode === 'inactive') await page.waitForFunction(() => window.lightingCheck.hardware)
      await page.click('button')
      assert.ok(await page.evaluate(() => window.lightingCheck.activated))
    }
    await page.waitForNetworkIdle()
    const requests = Object.fromEntries(modules.map((k) => [k, seen.filter((url) => url === chunks.get(k)).length]))
    assert.ok(
      Object.values(requests).every((n) => n === (material ? 1 : 0)),
      JSON.stringify({ mode, requests }),
    )
    assert.deepEqual(errors, [])
    return { mode, requests }
  } finally {
    await browser.close()
  }
}
let server
try {
  await build(options)
  for (const name of [...modules, 'finishOpaque.gen']) assert.ok(chunks.has(name), 'Missing module ' + name)
  assert.equal(new Set(chunks.values()).size, modules.length + 1, 'Expected separate shader and lighting chunks')
  server = await preview({ ...options, preview: { host: '127.0.0.1', port: 0 } })
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port + '/'
  for (const mode of ['opaque', 'native', 'unlit', 'inactive', 'unsupported'])
    console.log(JSON.stringify(await check(origin, mode)))
} finally {
  await server?.close()
  await rm(outDir, { recursive: true, force: true })
}

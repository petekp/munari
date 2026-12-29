// The bent card's pages — built against a packaged Munari, served, and opened in
// a Chrome with WebGPU and HTML capture. The fold and the sparkle probe share
// them. Every `cleanup` list is closed by its caller, last entry first.

import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build, preview } from 'vite'
import { launchChrome, requireChrome } from '../../findChrome.mjs'
import { installPassTimer } from '../../passTimer.mjs'
import { WEBGPU_CHROME_ARGS } from '../../webgpuChrome.mjs'

/** Builds both pages against the package in `dist` and returns their address. */
export async function serve(dist, cleanup) {
  const dir = await mkdtemp(path.join(tmpdir(), 'munari-fold-'))
  cleanup.push(() => rm(dir, { recursive: true, force: true }))
  const opts = {
    root: import.meta.dirname,
    configFile: false,
    logLevel: 'warn',
    esbuild: { jsx: 'automatic' },
    resolve: {
      alias: [
        { find: '@petepetrash/munari/gpu', replacement: path.resolve(dist, 'gpu.js') },
        { find: /^@petepetrash\/munari$/, replacement: path.resolve(dist, 'index.js') },
      ],
      dedupe: ['react', 'react-dom', 'three', '@react-three/fiber'],
    },
    build: {
      target: 'es2022',
      outDir: dir,
      emptyOutDir: true,
      rollupOptions: { input: ['index.html', 'three.html'].map((page) => path.join(import.meta.dirname, page)) },
    },
  }
  await build(opts)
  const server = await preview({ ...opts, preview: { host: '127.0.0.1', port: 0 } })
  cleanup.push(() => server.close())
  return 'http://127.0.0.1:' + server.httpServer.address().port + '/'
}

export async function openChrome(cleanup) {
  const browser = await launchChrome({
    executablePath: requireChrome(),
    headless: true,
    args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement'],
  })
  cleanup.push(() => browser.close())
  return browser
}

/** Opens one settled card, runs `run` on its page, and fails on any page error. */
export async function visit(browser, url, params, run) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  try {
    await page.evaluateOnNewDocument(installPassTimer)
    await page.setViewport({ width: 640, height: 480, deviceScaleFactor: Number(params.scale ?? 1) })
    await page.goto(url + (params.page === 'three' ? 'three.html' : '') + '?' + new URLSearchParams(params))
    await page.waitForFunction(() => window.foldCheck?.ready())
    await page.evaluate(() => window.foldCheck.settle())
    const result = await run(page)
    assert.deepEqual(errors, [])
    return result
  } finally {
    await page.close()
  }
}

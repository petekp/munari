// Hold object keys — runs main.tsx's three changes in headless Chrome and
// judges each: a mirrored or regeometried object reaches the draw with no
// blocking pipeline build, and a held InstancedMesh draws the instance
// matrices it has now, not the ones its stand-in was cloned with.
//
// Without WebGPU the page proves nothing: it fails under
// STRICT_CAPABILITY=1 and otherwise prints SKIP. HOLD_KEYS_OUT=<dir> writes
// the first armed frames of each mode as PNGs.

import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome } from '../findChrome.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')
const strict = process.env.STRICT_CAPABILITY === '1'
const out = process.env.HOLD_KEYS_OUT
const modes = (process.env.HOLD_KEYS_MODES ?? 'mirror,geometry,instanced').split(',')

const chromePath = findChrome()
if (!chromePath) {
  console.error('hold-object-keys: no Chrome executable found (set CHROME_PATH)')
  process.exit(1)
}

const deadline = setTimeout(() => {
  console.error('hold-object-keys: hard 120s deadline hit')
  process.exit(1)
}, 120_000)

const isRed = ([r, g, b]) => r > 200 && g < 60 && b < 60

let server
let browser
const failures = []
let skipped = false
try {
  server = await createServer({
    configFile: false,
    root: here,
    logLevel: 'warn',
    resolve: {
      alias: {
        '@munari/core': path.join(repoRoot, 'packages', 'core', 'src', 'index.ts'),
        '@petepetrash/munari/advanced': path.join(repoRoot, 'packages', 'react', 'src', 'advanced.ts'),
        '@petepetrash/munari': path.join(repoRoot, 'packages', 'react', 'src', 'index.ts'),
      },
    },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot, here] } },
  })
  await server.listen()
  const url = server.resolvedUrls.local[0]
  browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: [...WEBGPU_CHROME_ARGS, '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', ...(process.env.CI ? ['--no-sandbox'] : [])],
  })

  for (const mode of modes) {
    const page = await browser.newPage()
    const problems = []
    page.on('pageerror', (error) => problems.push(String(error)))
    page.on('console', (message) => {
      if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) problems.push(message.text())
    })
    await page.setViewport({ width: 256, height: 256, deviceScaleFactor: 1 })
    await page.goto(`${url}?mode=${mode}`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__holdObjectKeys?.result().complete === true, { timeout: 30_000 })
    const { backend, samples } = await page.evaluate(() => window.__holdObjectKeys.result())
    const pipelines = await page.evaluate(() => window.__holdPipelines)
    await page.close()
    if (backend !== 'webgpu') {
      if (strict) failures.push(`${mode}: backend ${backend}, STRICT_CAPABILITY=1 needs WebGPU`)
      else skipped = true
      console.log(`hold-object-keys [${mode}]: backend ${backend}, nothing measured`)
      continue
    }
    const armed = pipelines.filter((pipeline) => pipeline.frame >= 1)
    const byFrame = (kind) => samples.map(({ frame }) => armed.filter((pipeline) => pipeline.kind === kind && pipeline.frame === frame).length)
    const blocking = byFrame('blocking')
    const asynchronous = byFrame('async')
    const log = (line) => console.log(`hold-object-keys [${mode}]: ${line}`)
    log(`blocking pipelines by armed frame [${blocking.join(' ')}]`)
    log(`async pipelines by armed frame    [${asynchronous.join(' ')}]`)
    log(`frame intervals ms [${samples.map((sample) => sample.intervalMs.toFixed(1)).join(' ')}]`)
    for (const point of Object.keys(samples[0].pixels)) log(`${point} pixel by armed frame [${samples.map((sample) => sample.pixels[point].slice(0, 3).join('/')).join(' ')}]`)
    if (problems.length > 0) failures.push(`${mode}: page problems ${problems.join(' | ')}`)
    if (mode === 'mirror' || mode === 'geometry') {
      const total = blocking.reduce((sum, count) => sum + count, 0)
      if (total > 0) failures.push(`${mode}: ${total} blocking pipeline build(s) after the change`)
    }
    if (mode === 'instanced') {
      const lastSample = samples.at(-1)
      if (!isRed(lastSample.pixels.right) || isRed(lastSample.pixels.left)) failures.push(`instanced: the instance did not move: left ${lastSample.pixels.left}, right ${lastSample.pixels.right} at armed frame ${lastSample.frame}`)
    }
    if (out) {
      mkdirSync(out, { recursive: true })
      for (const sample of samples) {
        if (!sample.capture) continue
        writeFileSync(path.join(out, `${mode}-${String(sample.frame).padStart(2, '0')}.png`), Buffer.from(sample.capture.split(',')[1], 'base64'))
      }
    }
  }
} finally {
  clearTimeout(deadline)
  await browser?.close()
  await server?.close()
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log(skipped ? 'SKIP: WebGPU unavailable' : 'PASS')

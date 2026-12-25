// Hold object keys — runs main.tsx's changes in headless Chrome and judges
// each: a mirrored or regeometried object reaches the draw with no blocking
// pipeline build, and a held InstancedMesh or Sprite draws the per-object
// data it has now, not the copy its stand-in was cloned with.
//
// Without WebGPU the page proves nothing: it fails under
// STRICT_CAPABILITY=1 and otherwise prints SKIP. HOLD_KEYS_OUT=<dir> writes
// the first armed frames of each mode as PNGs.
// HOLD_KEYS_MODES picks from mirror,geometry,instanced,sprite.
//
// Limits: it counts only blocking builds made inside the armed draws. The first
// armed frames' intervals include PNG encoding.

import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { armHardDeadline } from '../hardDeadline.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')
const strict = process.env.STRICT_CAPABILITY === '1'
const out = process.env.HOLD_KEYS_OUT
const modes = (process.env.HOLD_KEYS_MODES ?? 'mirror,geometry,instanced,sprite').split(',')

const chromePath = findChrome()
if (!chromePath) {
  console.error('hold-object-keys: no Chrome executable found (set CHROME_PATH)')
  process.exit(1)
}

const deadline = armHardDeadline(import.meta.url)

const isRed = ([r, g, b]) => r > 200 && g < 60 && b < 60
const isGreen = ([r, g, b]) => g > 200 && r < 60 && b < 60
const isBlank = ([r, g, b]) => r < 60 && g < 60 && b < 60
// What each moving mode draws at the right point once changed; the left
// point stays blank from armed frame 1.
// A changed box must draw again by this armed frame (of 40), and keep drawing.
// The hold lasted 13 or 14 frames cold on m2 and 6 on CI (decisions.md #81);
// the bound leaves twice the slowest and still 10 frames to confirm it stays.
const DRAWN_BY_FRAME = 30
const MOVED = { instanced: ['green', isGreen], sprite: ['red', isRed] }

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
  browser = await launchChrome({
    executablePath: chromePath,
    headless: true,
    args: [...WEBGPU_CHROME_ARGS, '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
  })

  for (const mode of modes) {
    const page = await browser.newPage()
    const problems = []
    page.on('pageerror', (error) => problems.push(String(error)))
    page.on('console', (message) => {
      if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) problems.push(message.text())
    })
    await page.setViewport({ width: 256, height: 256, deviceScaleFactor: 1 })
    await page.goto(`${url}?mode=${mode}&nonce=${1 + Math.floor(Math.random() * 999_999)}`, { waitUntil: 'load' })
    try {
      await page.waitForFunction(() => window.__holdObjectKeys?.result().complete === true, { timeout: 30_000 })
    } catch (error) {
      failures.push(`${mode}: no result (${error.message}); page problems: ${problems.join(' | ') || 'none'}`)
      await page.close()
      continue
    }
    const { backend, samples } = await page.evaluate(() => window.__holdObjectKeys.result())
    const pipelines = await page.evaluate(() => window.__holdPipelines)
    await page.close()
    if (backend !== 'webgpu') {
      if (strict) failures.push(`${mode}: backend ${backend}, STRICT_CAPABILITY=1 needs WebGPU`)
      else skipped = true
      console.log(`hold-object-keys [${mode}]: backend ${backend}, nothing measured`)
      continue
    }
    // An asynchronous build is asked for after an await, outside any draw,
    // so only blocking calls carry a frame.
    const blocking = samples.map(({ frame }) => pipelines.filter((pipeline) => pipeline.kind === 'blocking' && pipeline.frame === frame).length)
    const log = (line) => console.log(`hold-object-keys [${mode}]: ${line}`)
    const series = (values) => `[${values.map((value) => value.toFixed(1)).join(' ')}]`
    log(`blocking pipelines by armed frame [${blocking.join(' ')}]`)
    log(`frame intervals ms ${series(samples.map((sample) => sample.intervalMs))}`)
    log(`draw call ms       ${series(samples.map((sample) => sample.drawMs))}`)
    log(`GPU readback ms    ${series(samples.map((sample) => sample.readMs))}`)
    for (const point of Object.keys(samples[0].pixels)) log(`${point} pixel by armed frame [${samples.map((sample) => sample.pixels[point].slice(0, 3).join('/')).join(' ')}]`)
    if (problems.length > 0) failures.push(`${mode}: page problems ${problems.join(' | ')}`)
    if (mode === 'mirror' || mode === 'geometry') {
      const total = blocking.reduce((sum, count) => sum + count, 0)
      if (total > 0) failures.push(`${mode}: ${total} blocking pipeline build(s) after the change`)
    }
    if (mode === 'mirror' || mode === 'geometry') {
      const drawn = samples.map((sample) => !isBlank(sample.pixels.center))
      const first = drawn.indexOf(true)
      const flicker = first < 0 ? -1 : drawn.indexOf(false, first)
      if (first < 0 || first + 1 > DRAWN_BY_FRAME) failures.push(`${mode}: the box was not drawn again by armed frame ${DRAWN_BY_FRAME}, first drawn frame ${first < 0 ? 'none' : first + 1}`)
      else if (flicker >= 0) failures.push(`${mode}: the box stopped drawing at armed frame ${flicker + 1} after drawing from frame ${first + 1}`)
    }
    if (mode in MOVED) {
      const [color, isMoved] = MOVED[mode]
      const stale = samples.filter((sample) => !isMoved(sample.pixels.right) || !isBlank(sample.pixels.left))
      if (stale.length > 0) failures.push(`${mode}: ${stale.length} armed frame(s) not ${color} at the right point alone, first frame ${stale[0].frame}: left ${stale[0].pixels.left}, right ${stale[0].pixels.right}`)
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

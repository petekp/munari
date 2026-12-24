// native-route-cost — what twelve moving cards on the /gpu native pointer route
// cost the main thread, and how often a frame recalculates style.
//
// The route reads the page for every Surface before it writes any host. A page
// switch (sourcePatches.mjs) puts back the older order, where each Surface read
// and then wrote. Blocks of 120 drawn frames alternate between the two orders
// in one page load. Each block reads Chrome's TaskDuration, the main thread's
// whole time, and RecalcStyleCount. A clock around the route's own step would
// overstate the saving, because the one recalculation left runs after the step.
// The run fails when the twelve cards do not all ride, when a frame recalculates
// style twice, or when the older order no longer recalculates once per card,
// because the comparison then shows nothing.
//
// FAULT=1 runs the older order in every block, so the run must fail.
// LOADS (3) and PAIRS (12) set the repeats. Needs a hardware WebGPU adapter.
//
// Limits: headless Chrome at 60 frames a second and DPR 2, and this machine's
// CPU. GPU and compositor time are not in it.
import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from 'vite'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { sourcePatches } from './sourcePatches.mjs'

const REPO = path.resolve(import.meta.dirname, '..', '..')
const LOADS = Number(process.env.LOADS ?? '3')
const PAIRS = Number(process.env.PAIRS ?? '12')
const FAULT = process.env.FAULT === '1'
const FRAMES = 120
const CARDS = 12
const MAX_RECALCS = 1.5

const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length
function interval(values) {
  const center = mean(values)
  const variance = values.reduce((sum, value) => sum + (value - center) ** 2, 0) / (values.length - 1)
  const half = 1.96 * Math.sqrt(variance / values.length)
  return `${center.toFixed(3)} (95 % interval ${(center - half).toFixed(3)} to ${(center + half).toFixed(3)})`
}

const server = await createServer({
  root: import.meta.dirname,
  configFile: false,
  logLevel: 'warn',
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  server: { host: '127.0.0.1', port: 0, fs: { allow: [REPO] } },
  plugins: [sourcePatchPlugin('native-route-cost', sourcePatches)],
})
await server.listen()
const browser = await launchChrome({
  executablePath: requireChrome(),
  headless: true,
  args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--ignore-gpu-blocklist', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
})

async function measure(page, cdp, olderOrder) {
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]))
  const sweep = frames => page.evaluate(count => new Promise((resolve) => {
    const before = window.nativeRouteCost.drawn()
    const move = () => {
      const drawn = window.nativeRouteCost.drawn() - before
      if (drawn >= count) return resolve({ drawn, riding: window.nativeRouteCost.riding() })
      window.nativeRouteCost.move(Math.sin(drawn * 0.2) * 6)
      requestAnimationFrame(move)
    }
    requestAnimationFrame(move)
  }), frames)
  await page.evaluate((older) => { window.__readThenWriteEach = older }, olderOrder)
  await sweep(10)
  const before = await metrics()
  const { drawn, riding } = await sweep(FRAMES)
  const after = await metrics()
  assert.equal(riding, CARDS, `${riding} of ${CARDS} cards ride the native route`)
  return {
    taskMs: (after.TaskDuration - before.TaskDuration) * 1000 / drawn,
    recalcs: (after.RecalcStyleCount - before.RecalcStyleCount) / drawn,
  }
}

const shipped = []
const older = []
try {
  for (let load = 0; load < LOADS; load++) {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    await page.setViewport({ width: 820, height: 540, deviceScaleFactor: 2 })
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`)
    await page.waitForFunction(() => window.nativeRouteCost?.ready(), { timeout: 30_000 })
    const cdp = await page.createCDPSession()
    await cdp.send('Performance.enable')
    for (let pair = 0; pair < PAIRS; pair++) {
      const blocks = pair % 2 === 0 ? [shipped, older] : [older, shipped]
      for (const block of blocks) block.push(await measure(page, cdp, FAULT || block === older))
    }
    assert.deepEqual(errors, [])
    await page.close()
  }
} finally {
  await browser.close()
  await server.close()
}

const saved = shipped.map((block, index) => older[index].taskMs - block.taskMs)
const recalcs = Math.max(...shipped.map(block => block.recalcs))
const olderRecalcs = mean(older.map(block => block.recalcs))
console.log(`${CARDS} moving cards on the native route, ${shipped.length} pairs of ${FRAMES} frames, main-thread ms per frame`)
console.log(`  read all, then write: ${interval(shipped.map(block => block.taskMs))}`)
console.log(`  read and write each:  ${interval(older.map(block => block.taskMs))}`)
console.log(`  saved:                ${interval(saved)}, which is ${(mean(saved) * 60).toFixed(1)} ms per second at 60 frames a second`)
console.log(`  style recalculations per frame: ${recalcs.toFixed(2)} at most, against ${olderRecalcs.toFixed(2)}`)
assert.ok(recalcs <= MAX_RECALCS, `a frame recalculated style ${recalcs.toFixed(2)} times, expected at most ${MAX_RECALCS}`)
assert.ok(olderRecalcs > CARDS - 1, `the older order recalculated style ${olderRecalcs.toFixed(2)} times a frame, expected once per card (${CARDS})`)

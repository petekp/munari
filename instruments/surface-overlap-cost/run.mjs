// surface-overlap-cost — what it costs the main thread that a three.js Surface
// on the native pointer route asks which Surface takes the pointer (decisions.md #145).
//
// Twelve cards move every drawn frame. A page switch (sourcePatches.mjs) turns
// the question off. Blocks of 120 drawn frames alternate between the two in one
// page load, and each reads Chrome's TaskDuration, the main thread's whole time.
// The cards stand side by side, where the pointer is over one of them, or all
// under one point, where every card asks about the eleven others. The pointer
// rests or moves in each layout. The answer parks the covered cards of the
// stacked layout, so that comparison holds the cost of the question and what a
// parked card saves. The run fails when the riding cards are not all twelve side
// by side and one in the stack, because the pointer then never met the overlap.
//
// FAULT=1 turns the question off in every block, so the run must fail.
// LOADS (3) and PAIRS (8) set the repeats. Needs a hardware GPU.
//
// Limits: headless Chrome at 60 frames a second and DPR 2, and this machine's
// CPU. GPU and compositor time are not in it. The pointer moves as fast as the
// DevTools protocol delivers it, and the run prints how many moves a frame that is.
import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from 'vite'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { sourcePatches } from './sourcePatches.mjs'

const REPO = path.resolve(import.meta.dirname, '..', '..')
const LOADS = Number(process.env.LOADS ?? '3')
const PAIRS = Number(process.env.PAIRS ?? '8')
const FAULT = process.env.FAULT === '1'
const FRAMES = 120
const CARDS = 12
const CASES = [
  { layout: 'spread', pointer: 'rests', at: { x: 115, y: 100 }, riding: CARDS },
  { layout: 'spread', pointer: 'moves', at: { x: 115, y: 100 }, riding: CARDS },
  { layout: 'stacked', pointer: 'rests', at: { x: 400, y: 250 }, riding: 1 },
  { layout: 'stacked', pointer: 'moves', at: { x: 400, y: 250 }, riding: 1 },
]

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
  // Vite scans no linked package, and one it finds late reloads the page mid-block.
  optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', '@react-three/fiber', 'three', 'three/tsl', 'three/webgpu'] },
  server: { host: '127.0.0.1', port: 0, fs: { allow: [REPO] } },
  plugins: [sourcePatchPlugin('surface-overlap-cost', sourcePatches)],
})
await server.listen()
const browser = await launchChrome({
  executablePath: requireChrome(),
  headless: true,
  args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--ignore-gpu-blocklist', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
})

async function drawFrames(page, { pointer, at }, count) {
  let isDone = false
  const waitForFrames = async () => {
    try {
      return await page.evaluate(count => new Promise((resolve) => {
        const before = window.surfaceOverlapCost.drawn()
        const check = () => {
          const drawn = window.surfaceOverlapCost.drawn() - before
          if (drawn >= count) resolve(drawn)
          else requestAnimationFrame(check)
        }
        requestAnimationFrame(check)
      }), count)
    } finally {
      isDone = true
    }
  }
  const movePointer = async () => {
    let moves = 0
    while (pointer === 'moves' && !isDone) {
      moves++
      await page.mouse.move(at.x + moves % 8, at.y)
    }
    return moves
  }
  const [drawn, moves] = await Promise.all([waitForFrames(), movePointer()])
  return { drawn, moves }
}

async function measure(page, cdp, testCase, ignoresOverlap) {
  const taskSeconds = async () => (await cdp.send('Performance.getMetrics')).metrics.find(({ name }) => name === 'TaskDuration').value
  await page.evaluate((ignores) => { window.__ignoreOverlap = ignores }, ignoresOverlap)
  await page.mouse.move(testCase.at.x, testCase.at.y + 1)
  await page.mouse.move(testCase.at.x, testCase.at.y)
  await drawFrames(page, testCase, 10)
  const before = await taskSeconds()
  const { drawn, moves } = await drawFrames(page, testCase, FRAMES)
  const after = await taskSeconds()
  return {
    taskMs: (after - before) * 1000 / drawn,
    moves: moves / drawn,
    riding: await page.evaluate(() => window.surfaceOverlapCost.riding()),
  }
}

async function openCards(layout) {
  const page = await browser.newPage()
  await page.setViewport({ width: 820, height: 540, deviceScaleFactor: 2 })
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?layout=${layout}`)
  await page.waitForFunction(() => window.surfaceOverlapCost?.ready(), { timeout: 30_000 })
  return page
}

const results = CASES.map(testCase => ({ testCase, shipped: [], ignoring: [] }))
try {
  for (let load = 0; load < LOADS; load++) {
    for (const { testCase, shipped, ignoring } of results) {
      const page = await openCards(testCase.layout)
      const errors = []
      page.on('pageerror', error => errors.push(String(error)))
      const cdp = await page.createCDPSession()
      await cdp.send('Performance.enable')
      for (let pair = 0; pair < PAIRS; pair++) {
        const blocks = pair % 2 === 0 ? [shipped, ignoring] : [ignoring, shipped]
        for (const block of blocks) block.push(await measure(page, cdp, testCase, FAULT || block === ignoring))
      }
      assert.deepEqual(errors, [])
      await page.close()
    }
  }
} finally {
  await browser.close()
  await server.close()
}

for (const { testCase, shipped, ignoring } of results) {
  const added = shipped.map((block, index) => block.taskMs - ignoring[index].taskMs)
  console.log(`${testCase.layout}, pointer ${testCase.pointer}: ${shipped.length} pairs of ${FRAMES} frames, ${mean(shipped.map(block => block.moves)).toFixed(1)} moves a frame, main-thread ms per frame`)
  console.log(`  asks:       ${interval(shipped.map(block => block.taskMs))}, ${shipped[0].riding} riding`)
  console.log(`  never asks: ${interval(ignoring.map(block => block.taskMs))}, ${ignoring[0].riding} riding`)
  console.log(`  added:      ${interval(added)}`)
}
for (const { testCase, shipped } of results) {
  for (const { riding } of shipped) assert.equal(riding, testCase.riding, `${testCase.layout}: ${riding} cards ride under a pointer that ${testCase.pointer}, expected ${testCase.riding}`)
}

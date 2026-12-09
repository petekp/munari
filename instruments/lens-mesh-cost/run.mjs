// lens-mesh-cost probe — what a lens scene's CPU-deformed mesh costs the
// main thread per frame and before its first frame.
//
// The fisheye and slider scenes move every vertex of their Surface mesh on
// the CPU each frame the lens changes (fisheyeLaw.ts), so the mesh's vertex
// count sets the per-frame deform, upload and bounds work. This probe holds
// the lens at full amplitude through each scene's \`lock\` probe, sweeps the
// focus one step per frame, and reads Chrome's own main-thread counters
// (CDP Performance.getMetrics TaskDuration and ScriptDuration) across the
// sweep. It also reports the main-thread time from navigation to the
// scene's first presented frame. It asserts nothing: it is the measurement
// a mesh-density change states, run on the old and new tree in turn.
//
// Limits: main-thread time only. GPU time is not read, and the pointer
// re-raycast that a deformed frame triggers runs only while a pointer is
// over the canvas, which this sweep never puts there.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome } from '../findChrome.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const labRoot = path.join(here, '..', '..', 'apps', 'lab')
const chromePath = findChrome()
if (!chromePath) {
  console.error('lens-mesh-cost: no Chrome executable found (set CHROME_PATH)')
  process.exit(1)
}

const ROUNDS = Number(process.env.ROUNDS ?? 3)
const FRAMES = 240
const DPR = Number(process.env.DPR ?? 2)
const SCENES = [
  { scene: 'fisheye', probe: '__fisheye', focusFrom: 60, focusTo: 600 },
  { scene: 'slider', probe: '__slider', focusFrom: 40, focusTo: 520 },
]

const metric = (metrics, name) => metrics.find((m) => m.name === name)?.value ?? Number.NaN

async function measure(browser, port, { scene, probe, focusFrom, focusTo }) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  try {
    const cdp = await page.createCDPSession()
    await cdp.send('Performance.enable')
    const t0 = metric((await cdp.send('Performance.getMetrics')).metrics, 'TaskDuration')
    await page.goto(`http://localhost:${port}/?scene=${scene}&bare`, { waitUntil: 'load' })
    await page.waitForFunction(
      (name) => window[name]?.ready === true && window[name].state().presented === 'scene',
      { timeout: 30_000 },
      probe,
    )
    const t1 = metric((await cdp.send('Performance.getMetrics')).metrics, 'TaskDuration')
    const sweep = (frames) =>
      page.evaluate(
        async (name, n, from, to) => {
          const api = window[name]
          const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()))
          for (let i = 0; i < n; i++) {
            api.lock(from + ((to - from) * i) / Math.max(1, n - 1), 2)
            await frame()
          }
          await frame()
        },
        probe,
        frames,
        focusFrom,
        focusTo,
      )
    await sweep(30)
    const before = (await cdp.send('Performance.getMetrics')).metrics
    await sweep(FRAMES)
    const after = (await cdp.send('Performance.getMetrics')).metrics
    const perFrame = (name) => ((metric(after, name) - metric(before, name)) * 1000) / FRAMES
    return {
      scene,
      firstFrameTaskMs: Math.round((t1 - t0) * 1000),
      taskMsPerFrame: Number(perFrame('TaskDuration').toFixed(3)),
      scriptMsPerFrame: Number(perFrame('ScriptDuration').toFixed(3)),
      errors,
    }
  } finally {
    await page.close()
  }
}

const server = await createServer({ root: labRoot, logLevel: 'warn', server: { port: 0 } })
await server.listen()
const port = server.httpServer.address().port
const results = []
try {
  for (let round = 0; round < ROUNDS; round++) {
    const browser = await puppeteer.launch({
      executablePath: chromePath,
      headless: true,
      defaultViewport: null,
      args: [
        ...WEBGPU_CHROME_ARGS,
        '--enable-features=CanvasDrawElement',
        '--ignore-gpu-blocklist',
        '--window-size=1200,900',
        `--force-device-scale-factor=${DPR}`,
        ...(process.env.CI ? ['--no-sandbox'] : []),
      ],
    })
    try {
      for (const spec of SCENES) results.push({ round, ...(await measure(browser, port, spec)) })
    } finally {
      await browser.close()
    }
  }
} finally {
  await server.close()
}
console.log(JSON.stringify({ probe: 'lens-mesh-cost', dpr: DPR, frames: FRAMES, results }, null, 2))

// Frame mode — the main-thread cost of twelve presented /gpu Surfaces, at
// rest, while the canvas draws every frame with nothing moving, and while a
// pointer moves across them.
//
// Each of three shadows (`?shadow=`: none, a cast shadow that fades the CSS
// shadow, and the silhouette shadow of a bent card) loads in three states:
//   rest     the canvas draws on demand and nothing happens
//   rest-placement-once
//            rest, with the shared placement loop stopped after its first
//            read (a served patch), which prices the loop decisions.md #42
//            keeps running; a page so loaded misses position-only shifts
//   drawing  the canvas draws every frame (`?frameloop=always`) and nothing moves,
//            so the main-thread time per frame is what each drawn frame costs
//   hover    the canvas draws on demand while the pointer moves over the
//            cards, whose background changes on :hover. A bent card takes
//            the pointer through forwarded events, which set its
//            `[data-hover]` twin, so its page draws a frame for each change.
// Rounds interleave states and shadows, each load in a new browser context.
// After the measured window, a separate PROFILE_MS window records a CPU
// profile and reports the functions with the most self time; it does not
// overlap the measured window, so the profiler's own cost is not in it.
//
// It does not measure GPU time or a display's compositor, and headless
// Chrome draws at 60 Hz.

import path from 'node:path'
import { here, repoRoot, ROUNDS, SETTLE_MS, WINDOW_MS, HEADLESS, sleep, only } from './probeConfig.mjs'
import { transformed, startServer } from './idleModeTransform.mjs'
import { readAll, totalFrames, launch, openPage, profileTop, processCpu, mainThread } from './pageProbe.mjs'

const PROFILE_MS = Number(process.env.PROFILE_MS ?? 3000)
const STATES = [
  { id: 'rest', frameloop: 'demand', hover: false },
  { id: 'rest-placement-once', frameloop: 'demand', hover: false, placement: 'once' },
  { id: 'drawing', frameloop: 'always', hover: false },
  { id: 'hover', frameloop: 'demand', hover: true },
]
const SHADOWS = ['none', 'fade', 'bent']

// The card centres of the fixture's 4 × 3 grid (grid/index.html).
const CARD_CENTRES = Array.from({ length: 12 }, (_, index) => ({ x: 48 + (index % 4) * 264 + 120, y: 48 + Math.floor(index / 4) * 164 + 70 }))

async function movePointer(page, until) {
  for (let index = 0; Date.now() < until; index++) {
    const { x, y } = CARD_CENTRES[index % CARD_CENTRES.length]
    await page.mouse.move(x, y, { steps: 6 })
  }
}

async function measure(page, session, browserSession, hover, ms) {
  const before = { idle: await readAll(page), cpu: await processCpu(browserSession), main: await mainThread(session), at: performance.now() }
  if (hover) await movePointer(page, Date.now() + ms)
  else await sleep(ms)
  const after = { idle: await readAll(page), cpu: await processCpu(browserSession), main: await mainThread(session), at: performance.now() }
  const seconds = (after.at - before.at) / 1000
  const frames = totalFrames(after.idle) - totalFrames(before.idle)
  const scriptMs = (after.main.script - before.main.script) * 1000
  return {
    seconds,
    rafPerSecond: (after.idle.rafCallbacks - before.idle.rafCallbacks) / seconds,
    framesPerSecond: frames / seconds,
    mainTaskMsPerSecond: ((after.main.task - before.main.task) * 1000) / seconds,
    mainScriptMsPerSecond: scriptMs / seconds,
    scriptMsPerFrame: frames > 0 ? scriptMs / frames : null,
    rendererCpuMsPerSecond: (((after.cpu.renderer ?? 0) - (before.cpu.renderer ?? 0)) * 1000) / seconds,
    gpuProcessCpuMsPerSecond: (((after.cpu.GPU ?? 0) - (before.cpu.GPU ?? 0)) * 1000) / seconds,
  }
}

export async function frameMode() {
  const source = path.join(repoRoot, 'packages', 'react', 'src')
  const { server, url } = await startServer(path.join(here, 'grid'), {
    resolve: {
      alias: {
        '@munari/core': path.join(repoRoot, 'packages', 'core', 'src', 'index.ts'),
        '@petepetrash/munari/style.css': path.join(source, 'style.css'),
        '@petepetrash/munari/gpu': path.join(source, 'gpu.ts'),
        '@petepetrash/munari': path.join(source, 'index.ts'),
      },
    },
  })
  const browser = await launch()
  const browserSession = await browser.target().createCDPSession()
  const states = only('STATES', STATES)
  const shadows = only('SHADOWS', SHADOWS)
  const rows = []
  try {
    for (let round = 0; round < ROUNDS; round++) {
      for (const state of round % 2 === 0 ? states : [...states].reverse()) {
        for (const shadow of shadows) {
          const context = await browser.createBrowserContext()
          const config = { round, state: state.id, shadow }
          try {
            const search = new URLSearchParams({ entry: 'gpu', inScene: '1', shift: '0', grid: 'on', shadow, frameloop: state.frameloop, placement: state.placement ?? 'loop' })
            const { page, errors } = await openPage(context, url + '/?' + search, 'authored', { width: 1440, height: 900, deviceScaleFactor: 2 })
            const session = await page.createCDPSession()
            await session.send('Performance.enable')
            await sleep(SETTLE_MS)
            const slots = await page.evaluate(() => window.__grid.slots())
            const row = { ...config, slots, ...(await measure(page, session, browserSession, state.hover, WINDOW_MS)) }
            if (PROFILE_MS > 0) {
              const hovering = state.hover ? movePointer(page, Date.now() + PROFILE_MS) : null
              row.profile = await profileTop(page, PROFILE_MS)
              await hovering
            }
            row.errors = errors
            rows.push(row)
            console.log([round, state.id, 'shadow=' + shadow, slots + ' slots', row.rafPerSecond.toFixed(1) + ' raf/s', row.framesPerSecond.toFixed(1) + ' fps', row.mainTaskMsPerSecond.toFixed(2) + ' main ms/s', row.mainScriptMsPerSecond.toFixed(2) + ' script ms/s', (row.scriptMsPerFrame?.toFixed(3) ?? '-') + ' script ms/frame', row.rendererCpuMsPerSecond.toFixed(1) + ' renderer ms/s', row.gpuProcessCpuMsPerSecond.toFixed(1) + ' gpu-process ms/s', errors.length ? 'errors=' + errors.length : ''].join('  '))
          } catch (error) {
            rows.push({ ...config, failed: String(error) })
            console.log(JSON.stringify(config) + ' FAILED ' + error)
          } finally {
            await context.close()
          }
        }
      }
    }
    return { chrome: await browser.version(), headless: HEADLESS, transformed, rows }
  } finally {
    await browser.close()
    await server.close()
  }
}

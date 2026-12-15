// idle-zero gate runner — CI's browser evidence for the upload-on-paint
// economy (idle sources = 0 paints/s) and for the demand frameloop (an idle
// SurfaceCanvas = 0 frames/s). See main.ts and canvas.tsx for what is
// actually asserted; this file is transport: find Chrome, prove the
// origin-trial surface exists, drive the page, judge the numbers.
//
// Capability policy: drawElementImage is an origin-trial API, so its
// ABSENCE is an environmental gap, not a regression — the gate warns
// loudly and exits 0 (STRICT_CAPABILITY=1 turns that into a failure
// for environments that are supposed to have it). Everything after a
// successful capability probe is real: a page error, a timeout, or a
// nonzero idle delta all fail the gate.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { faults, sourcePatches } from './sourcePatches.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')

const strict = process.env.STRICT_CAPABILITY === '1'

/** Loud in CI (::warning:: renders as an annotation), honest locally. */
function skip(reason) {
  const msg = `idle-zero gate SKIPPED: ${reason}`
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${msg}` : msg)
  if (strict) {
    console.error('STRICT_CAPABILITY=1 — treating the gap as a failure.')
    process.exit(1)
  }
  process.exit(0)
}

const chromePath = findChrome()
if (!chromePath) skip('no Chrome executable found (set CHROME_PATH)')

const LAUNCH_ARGS = [
  ...WEBGPU_CHROME_ARGS,
  '--enable-features=CanvasDrawElement',
  // The known-good pair: a backgrounded renderer stops
  // compositing, and a gate that measures "no paints" must never let
  // throttling manufacture that result for the wrong reason.
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
]

// IDLE_ZERO_FAULT serves the placement observer, the renderer frame step or
// Surface.Prewarm with one part broken (sourcePatches.mjs); the run must fail.
const fault = process.env.IDLE_ZERO_FAULT
if (fault && !Object.hasOwn(faults, fault)) throw new Error(`IDLE_ZERO_FAULT must be one of ${Object.keys(faults).join(', ')}`)
const serveFault = sourcePatchPlugin('idle-zero-fault', sourcePatches, () => ({ fault }))

async function probeCapability(browser) {
  const page = await browser.newPage()
  const capable = await page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d')
    return ctx !== null && 'drawElementImage' in ctx
  })
  await page.close()
  return capable
}

async function launch(headless) {
  return launchChrome({ executablePath: chromePath, headless, args: LAUNCH_ARGS })
}

let server
let browser
// The whole gate under one deadline so CI can never hang on it.
const deadline = setTimeout(() => {
  console.error('idle-zero gate: hard 180s deadline hit')
  process.exit(1)
}, 180_000)

try {
  browser = await launch(true)
  let capable = await probeCapability(browser)
  if (!capable && !process.env.CI) {
    // Headless builds can lag the trial surface; a local machine has a
    // display, so try once headed before concluding the machine can't.
    await browser.close()
    browser = await launch(false)
    capable = await probeCapability(browser)
    if (capable) console.log('idle-zero: capability present headed only — measuring headed')
  }
  if (!capable) {
    await browser.close()
    skip(`Chrome at ${chromePath} has no drawElementImage even with the feature flag`)
  }

  console.log(`idle-zero: ${await browser.version()}`)
  server = await createServer({
    configFile: false,
    root: here,
    logLevel: 'warn',
    plugins: [serveFault],
    resolve: {
      alias: {
        '@munari/core': path.join(repoRoot, 'packages', 'core', 'src', 'index.ts'),
        '@petepetrash/munari/style.css': path.join(repoRoot, 'packages', 'react', 'src', 'style.css'),
        '@petepetrash/munari': path.join(repoRoot, 'packages', 'react', 'src', 'index.ts'),
      },
    },
    server: { port: 0 },
  })
  await server.listen()
  const port = server.config.server.port ?? server.httpServer.address().port

  const run = async (recurringPaint) => {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('console', message => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) {
        errors.push(message.text())
      }
    })
    try {
      await page.goto(`http://localhost:${port}/?n=12`, { waitUntil: 'load' })
      await page.waitForFunction(() => window.__idleZero?.ready === true, { timeout: 15_000 })
      assert.equal(await page.evaluate(() => window.__idleZero.capable), true, 'The fixture must retain capture capability')
      const result = await page.evaluate(recurringPaint => window.__idleZero.run({ recurringPaint }), recurringPaint)
      assert.deepEqual(errors, [], 'Idle measurement reported browser errors')
      assert.equal(result.n, 12, 'All requested sources must be measured')
      assert.deepEqual(result.profiles.map(profile => profile.live), [false, true], 'Both quiet profiles must be measured')
      for (const profile of result.profiles) {
        assert.equal(profile.idleDeltas.length, result.n, 'Every source needs an idle sample')
        assert.ok(profile.idleDeltas.every(value => Number.isInteger(value) && value >= 0), 'Idle samples must be valid paint deltas')
        assert.ok(Number.isFinite(profile.windowMs) && profile.windowMs > 0, 'The idle window must have a valid duration')
        console.log(`idle-zero: ${recurringPaint ? 'recurring-paint control' : 'normal'} ${profile.live ? 'live' : 'frozen'} · ${profile.windowMs}ms · deltas [${profile.idleDeltas.join(', ')}] · requests ${profile.recurringRequests} · callbacks ${profile.recurringCallbacks}`)
      }
      assert.ok(Number.isInteger(result.provokedDelta) && result.provokedDelta > 0, 'A real DOM mutation must advance paintCount')
      console.log(`idle-zero: ${recurringPaint ? 'control' : 'normal'} mutation +${result.provokedDelta}`)
      return result
    } finally {
      await page.close()
    }
  }
  const requireQuiet = (result) => {
    const violations = result.profiles.flatMap(profile => profile.idleDeltas.flatMap((delta, source) =>
      delta === 0 ? [] : [`${profile.live ? 'live' : 'frozen'} source ${source}: +${delta}`],
    ))
    assert.equal(violations.length, 0, `Quiescent sources painted: ${violations.join('; ')}`)
  }

  const result = await run(false)
  requireQuiet(result)
  const control = await run(true)
  assert.ok(control.profiles.every(profile => profile.recurringRequests > 0 && profile.recurringCallbacks > 0), 'Recurring requests must reach actual compositor callbacks in both profiles')
  assert.ok(control.profiles[0].idleDeltas.every(delta => delta === 0), 'Frozen sources must decline the recurring callbacks')
  assert.ok(control.profiles[1].idleDeltas[0] > 0, 'Recurring callbacks must repaint the live source')
  assert.throws(() => requireQuiet(control), /Quiescent sources painted: live source 0:/)
  console.log('idle-zero: sources PASSED: frozen and live idle paints stayed zero; recurring live paints failed the same oracle.')

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const collectErrors = (page) => {
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('console', message => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) {
        errors.push(message.text())
      }
    })
    return errors
  }

  // The placement observer cannot hold a box that overflow clips above and
  // below, so that page keeps sampling every frame; every other case must rest.
  const POLLS_AT_REST = new Set(['clip: clipped above and below, sheet moves 0.25px'])
  const PLACEMENT_IDLE_MS = 2000
  const sameRect = (a, b) => a !== null && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height
  const runPlacement = async (dpr) => {
    const page = await browser.newPage()
    const errors = collectErrors(page)
    const viewport = { width: 1280, height: 800, deviceScaleFactor: dpr }
    try {
      await page.setViewport(viewport)
      await page.evaluateOnNewDocument(() => {
        const request = window.requestAnimationFrame.bind(window)
        window.__frameCallbacks = 0
        window.requestAnimationFrame = (callback) => request((time) => { window.__frameCallbacks++; callback(time) })
      })
      await page.goto(`http://localhost:${port}/placement.html`, { waitUntil: 'load' })
      await page.waitForFunction(() => window.__placement !== undefined, { timeout: 15_000 })
      const cases = await page.evaluate(() => window.__placement.cases)
      const failures = []
      for (const name of cases) {
        const { restCallbacks } = await page.evaluate((name) => window.__placement.start(name), name)
        const grows = name.startsWith('viewport:')
        if (grows) {
          await page.setViewport({ ...viewport, width: viewport.width + 200 })
          await sleep(500)
        }
        const result = await page.evaluate((name) => window.__placement.move(name), name)
        if (grows) await page.setViewport(viewport)
        const rested = POLLS_AT_REST.has(name) ? restCallbacks > 0 : restCallbacks === 0
        const seen = result.reports > 0 && sameRect(result.lastReport, result.settledAt)
        console.log(`idle-zero: placement @${dpr}x ${name} · ${restCallbacks} callbacks at rest · ${result.reports} reports, first after ${result.firstReportMs?.toFixed(1) ?? '-'} ms${result.reportsWhileMoving === undefined ? '' : `, ${result.reportsWhileMoving} while moving`} · ${seen ? 'seen' : 'MISSED'}`)
        if (!rested) failures.push(`${name}: ${restCallbacks} animation-frame callbacks at rest`)
        if (!seen) failures.push(`${name}: last report ${JSON.stringify(result.lastReport)}, settled at ${JSON.stringify(result.settledAt)}`)
      }
      const idle = await page.evaluate((ms) => window.__placement.idle(24, ms), PLACEMENT_IDLE_MS)
      console.log(`idle-zero: placement @${dpr}x ${idle.watches} watches at rest · ${idle.callbacks} callbacks in ${PLACEMENT_IDLE_MS} ms`)
      if (idle.callbacks !== 0) failures.push(`${idle.watches} watches at rest ran ${idle.callbacks} animation-frame callbacks`)
      assert.deepEqual(errors, [], 'The placement page reported browser errors')
      assert.deepEqual(failures, [], `Placement @${dpr}x: ${failures.join('; ')}`)
    } finally {
      await page.close()
    }
  }
  await runPlacement(1)
  await runPlacement(2)
  console.log('idle-zero: placement PASSED: the observer requested no frame at rest and reported every move class.')

  const SETTLE_MS = 1500
  // The lab reveals a scene that has not loaded by its late notice, 4 s
  // (apps/lab/src/components/SceneLoading.tsx), so a boundary that needs
  // longer than that after its Surfaces present would cost a visitor the wait.
  const LOADED_MS = 4000
  const IDLE_MS = 3000
  const RESIZED = { width: 1000, height: 700 }
  const runCanvas = async (frameloop) => {
    const page = await browser.newPage()
    const errors = collectErrors(page)
    try {
      await page.setViewport({ width: 1280, height: 800 })
      await page.evaluateOnNewDocument(() => {
        const request = window.requestAnimationFrame.bind(window)
        window.__frameCallbacks = {}
        window.requestAnimationFrame = (callback) => {
          const caller = (new Error().stack ?? '').split('\n')[2] ?? ''
          const module = /\/([\w.-]+?)\.(?:tsx?|m?js)\b/.exec(caller)?.[1] ?? 'unknown'
          return request((time) => {
            window.__frameCallbacks[module] = (window.__frameCallbacks[module] ?? 0) + 1
            callback(time)
          })
        }
      })
      await page.goto(`http://localhost:${port}/canvas.html${frameloop ? `?frameloop=${frameloop}` : ''}`, { waitUntil: 'load' })
      await page.waitForFunction(() => window.__idleCanvas?.ready() === true, { timeout: 30_000 })
      const loaded = await page.waitForFunction(() => window.__idleCanvas.loaded(), { timeout: LOADED_MS }).then(() => true, () => false)
      await page.waitForFunction(() => window.__idleCanvas.prewarmed(), { timeout: 30_000 })
      const read = () => page.evaluate(() => ({ ...window.__idleCanvas.read(), callbacks: { ...window.__frameCallbacks } }))
      await sleep(SETTLE_MS)
      const start = await read()
      await sleep(IDLE_MS)
      const idle = await read()
      const idleCallbacks = Object.fromEntries(Object.entries(idle.callbacks)
        .map(([module, count]) => [module, count - (start.callbacks[module] ?? 0)])
        .filter(([, count]) => count > 0))
      await page.evaluate(() => window.__idleCanvas.change('changed'))
      await page.waitForFunction(count => window.__idleCanvas.read().frames > count, { timeout: 5_000 }, idle.frames)
        .catch(() => {})
      await sleep(SETTLE_MS)
      const changed = await read()
      await page.evaluate(() => window.__idleCanvas.shift())
      await page.waitForFunction(count => window.__idleCanvas.read().frames > count, { timeout: 5_000 }, changed.frames)
        .catch(() => {})
      await sleep(SETTLE_MS)
      const shifted = await read()
      await page.setViewport(RESIZED)
      await page.waitForFunction(({ width, height }) => {
        const counts = window.__idleCanvas.read()
        return counts.width === width && counts.height === height
      }, { timeout: 5_000 }, RESIZED).catch(() => {})
      await sleep(SETTLE_MS)
      const resized = await read()
      assert.deepEqual(errors, [], 'The canvas page reported browser errors')
      const row = {
        frameloop: frameloop ?? 'default',
        loaded,
        startup: start.frames,
        idle: idle.frames - start.frames,
        change: changed.frames - idle.frames,
        shift: shifted.frames - changed.frames,
        resize: resized.frames - shifted.frames,
        idleCallbacks,
        unstepped: resized.unstepped - start.unstepped,
        size: [resized.width, resized.height],
      }
      console.log(`idle-zero: canvas ${row.frameloop} · ${loaded ? 'loaded' : 'NOT LOADED'} · startup ${row.startup} frames · idle ${row.idle} in ${IDLE_MS}ms · change +${row.change} · shift +${row.shift} · resize +${row.resize} at ${row.size.join('x')} · idle callbacks ${JSON.stringify(idleCallbacks)} · ${row.unstepped} frames three did not step`)
      assert.ok(row.startup > 0, 'The canvas must have drawn its first frames, or a zero idle count measures nothing')
      return row
    } finally {
      await page.close()
    }
  }

  const quiet = await runCanvas(undefined)
  assert.ok(quiet.loaded, `The <Loading> around a SurfaceCanvas with a Surface.Prewarm did not report loaded within ${LOADED_MS} ms of its Surfaces presenting`)
  assert.equal(quiet.idle, 0, `An idle SurfaceCanvas drew ${quiet.idle} frames in ${IDLE_MS}ms`)
  assert.deepEqual(quiet.idleCallbacks, {}, 'An idle SurfaceCanvas page ran animation-frame callbacks; three\'s renderer loop among them means SurfaceCanvas no longer drives its frame step')
  assert.equal(quiet.unstepped, 0, `${quiet.unstepped} drawn frames did not advance three's frame id: three's frame step no longer runs with each Canvas frame`)
  assert.ok(quiet.change >= 1, 'A DOM change inside a Surface must draw at least one frame')
  assert.ok(quiet.shift >= 1, 'A layout shift that only moves the Surfaces must draw at least one frame')
  assert.ok(quiet.resize >= 1, 'A resize must draw at least one frame')
  assert.deepEqual(quiet.size, [RESIZED.width, RESIZED.height], 'The resize frame must draw at the new size')
  const always = await runCanvas('always')
  assert.ok(always.idle > 0, 'The always control must draw in the idle window, or the frame counter measures nothing')
  assert.equal(always.unstepped, 0, `${always.unstepped} frames drawn under always did not advance three's frame id`)
  console.log('idle-zero gate PASSED: idle sources painted nothing, an idle SurfaceCanvas drew nothing and ran no animation-frame callback, three stepped every drawn frame, and a DOM change, a layout shift and a resize each drew; the always control drew while idle.')
} finally {
  clearTimeout(deadline)
  await browser?.close()
  await server?.close()
}

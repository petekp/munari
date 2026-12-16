// Wave 3A browser acceptance gate (DPR 2) for `@petepetrash/munari/gpu`:
// verifies zero Three.js / R3F modules load on `?scene=material-finishes`,
// `?scene=material-finishes&compare=glass`, and `?scene=candidates&candidate=copy`,
// plus interactive DOM preservation, glass presentation, copy flight settle, and idle-zero.
// GPU_WAVE3_FAULT=<name> serves a deliberate fault from sourcePatches.mjs and
// runs only the step it names. The run passes only when that step fails with
// the failure the fault's `fails` pattern matches.

import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')

const chromePath = findChrome()

assert.ok(chromePath, 'Chrome executable is required (set CHROME_PATH)')

const fault = process.env.GPU_WAVE3_FAULT || null
if (fault && !Object.hasOwn(faults, fault)) throw new Error(`Unknown fault ${fault}; known: ${Object.keys(faults).join(', ')}`)

import { openGatePage } from '../gpuGatePage.mjs'
import { DPR, assertZeroIdle, clickSlotTarget, sampleSlotTargetInsetRgb, sleep, waitForGpuCanvas, waitForGpuFrameAfter } from './helpers.mjs'
import { checkCandidateCopy } from './candidateCopy.mjs'
import { checkSelectionOnOffsetCanvas } from './selectionOffset.mjs'
import { checkSelectionCoversEveryLine, checkSelectionCoversEveryLineWhenNarrow, checkSelectionFollowsTheText, checkSelectionLayout } from './selectionCoverage.mjs'
import { checkDistortionWave, checkRefraction } from './wave3e.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { faults, sourcePatches } from './sourcePatches.mjs'
import { waitForFlightBoardAtRest } from '../flightBoard.mjs'

async function verifyFinishSwitch(page, baseUrl, label, queryExtra = '') {
  await page.goto(`${baseUrl}/?scene=material-finishes${queryExtra}`, { waitUntil: 'load' })
  await waitForGpuCanvas(
    page,
    'material-finishes',
    'Finish switch first frame',
    () => {
      const s = window.__munari?.gpuStats?.('material-finishes')
      const slots = [...document.querySelectorAll('[data-gpu-page-slot]')]
      const card = document.querySelector('.mf-card')
      return Boolean(
        slots.length >= 3 &&
          s &&
          s.renderCount > 0 &&
          s.workClaims === 0 &&
          card?.getAttribute('data-finish') === 'lacquer-crimson' &&
          slots.every((el) => getComputedStyle(el).visibility === 'hidden'),
      )
    },
  )
  await sleep(150)

  const beforeButton = await sampleSlotTargetInsetRgb(page, 0, '.mf-card', '.mf-product .mf-button--solid')
  const beforeSeg = await sampleSlotTargetInsetRgb(page, 2, '.mf-card', '.mf-control .mf-segment[aria-pressed="true"]')
  assert.ok(beforeButton.r > 200 && beforeButton.g > 200, `${label} crimson button should start light, got ${JSON.stringify(beforeButton)}`)
  assert.ok(beforeSeg.r > 200 && beforeSeg.g > 200, `${label} crimson segment should start light, got ${JSON.stringify(beforeSeg)}`)

  const beforePaints = await page.evaluate(() => window.__munari.stats().map((e) => e.paints))
  assert.ok(beforePaints.length >= 3, `${label} expected >= 3 paint sources, got ${beforePaints.length}`)
  // Click only the header finish pill — never click any card — so the test fails if cards stay stale.
  await waitForGpuFrameAfter(
    page,
    'material-finishes',
    'Finish switch repaint',
    () => page.evaluate(() => {
      const btn = [...document.querySelectorAll('nav.mf-pills button')].find(
        (el) => el.textContent?.trim() === 'Holographic foil',
      )
      btn?.click()
    }),
    (prevPaints) => {
      const s = window.__munari?.gpuStats?.('material-finishes')
      const stats = window.__munari?.stats?.()
      const card = document.querySelector('.mf-card')
      return Boolean(
        card?.getAttribute('data-finish') === 'foil-holographic' &&
          getComputedStyle(card).color === 'rgb(16, 18, 24)' &&
          Array.isArray(stats) &&
          stats.length >= prevPaints.length &&
          prevPaints.every((n, i) => stats[i].paints > n) &&
          s &&
          s.workClaims === 0,
      )
    },
    { args: [beforePaints] },
  )
  await sleep(350)

  const afterButton = await sampleSlotTargetInsetRgb(page, 0, '.mf-card', '.mf-product .mf-button--solid')
  const afterSeg = await sampleSlotTargetInsetRgb(page, 2, '.mf-card', '.mf-control .mf-segment[aria-pressed="true"]')
  assert.ok(
    afterButton.r < 70 && afterButton.g < 70 && afterButton.b < 75,
    `${label} holographic button must repaint dark without clicking card, got ${JSON.stringify(afterButton)}`,
  )
  assert.ok(
    afterSeg.r < 70 && afterSeg.g < 70 && afterSeg.b < 75,
    `${label} holographic active segment must repaint dark without clicking card, got ${JSON.stringify(afterSeg)}`,
  )
  return assertZeroIdle(page, `${label} finish switch`, 'material-finishes')
}

async function checkMaterialFinishes(browser, baseUrl) {
  const { page, threeUrls, errors } = await openGatePage(browser, `${baseUrl}/?scene=material-finishes&bare=1`)
  try {
    await waitForGpuCanvas(
      page,
      'material-finishes',
      'MaterialFinishes first frame',
      () => {
        const slots = [...document.querySelectorAll('[data-gpu-page-slot]')]
        const s = window.__munari?.gpuStats?.('material-finishes')
        return slots.length >= 3 && s && s.renderCount > 0 && slots.every((el) => getComputedStyle(el).visibility === 'hidden')
      },
    )
    const idleInitial = await assertZeroIdle(page, 'MaterialFinishes initial', 'material-finishes')

    await clickSlotTarget(page, 0, '.mf-card', '.mf-product .mf-button--solid')
    await sleep(100)
    const bagText = await page.$eval('.mf-product .mf-button--solid', (el) => el.textContent)
    assert.equal(bagText, 'In bag: 1', `Expected product bag increment, got ${bagText}`)

    const idleAfter = await assertZeroIdle(page, 'MaterialFinishes after click', 'material-finishes', async () => {
      await clickSlotTarget(page, 1, '.mf-card', '#mf-session-name')
      await page.keyboard.type(' (gpu)')
      await clickSlotTarget(page, 1, '.mf-card', '.mf-form .mf-button')
    })
    const savedText = await page.$eval('[data-testid="mf-saved"]', (el) => el.textContent)
    assert.ok(savedText?.includes('(gpu)'), `Expected saved session text with (gpu), got ${savedText}`)
    const idleNativeSwitch = await verifyFinishSwitch(page, baseUrl, 'MaterialFinishes native')
    const idleSnapdomSwitch = await verifyFinishSwitch(page, baseUrl, 'MaterialFinishes snapdom', '&capture=snapdom')

    assert.deepEqual(threeUrls, [], `material-finishes unexpectedly requested Three.js: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `material-finishes wave3 errors: ${errors.join('; ')}`)
    return {
      cardsInScene: true,
      bagText,
      savedText,
      idleInitial,
      idleAfter,
      idleNativeSwitch,
      idleSnapdomSwitch,
      zeroThreeModules: true,
    }
  } finally {
    await page.close()
  }
}

async function checkMaterialFinishesGlass(browser, baseUrl) {
  const { page, threeUrls, errors } = await openGatePage(browser, `${baseUrl}/?scene=material-finishes&compare=glass&bare=1`)
  try {
    await waitForGpuCanvas(
      page,
      'material-finishes-glass',
      'MaterialFinishesGlass first frame',
      () => {
        const slots = [...document.querySelectorAll('[data-gpu-page-slot]')]
        const s = window.__munari?.gpuStats?.('material-finishes-glass')
        return slots.length >= 9 && s && s.renderCount > 0 && slots.every((el) => getComputedStyle(el).visibility === 'hidden')
      },
    )
    const idleInitial = await assertZeroIdle(page, 'MaterialFinishesGlass initial', 'material-finishes-glass')

    await clickSlotTarget(page, 1, '.mfg-card', '[data-glass-card="0"] .mfg-button')
    await sleep(100)
    const btnText = await page.$eval('[data-glass-card="0"] .mfg-button', (el) => el.textContent)
    assert.equal(btnText, 'Saved 1', `Expected glass card save click -> Saved 1, got ${btnText}`)

    assert.deepEqual(threeUrls, [], `material-finishes compare=glass unexpectedly requested Three.js: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `material-finishes compare=glass errors: ${errors.join('; ')}`)
    return { glassCards: 8, btnText, idleInitial, zeroThreeModules: true }
  } finally {
    await page.close()
  }
}

async function checkSelection(browser, baseUrl) {
  const { page, threeUrls, errors } = await openGatePage(browser, `${baseUrl}/?scene=selection&bare=1`)
  try {
    await page.waitForSelector('.sel-prose p', { timeout: 10_000 })
    await sleep(200)
    const fromPt = await page.evaluate(() => {
      const r = document.querySelector('.sel-prose p').getBoundingClientRect()
      return { x: Math.round(r.left + 8), y: Math.round(r.top + 14) }
    })
    await waitForGpuFrameAfter(
      page,
      'selection',
      'Selection first frames',
      async () => {
        await page.mouse.move(fromPt.x, fromPt.y)
        await page.mouse.down()
        await page.mouse.move(fromPt.x + 260, fromPt.y + 36, { steps: 6 })
        await page.mouse.up()
      },
      () => (window.getSelection()?.toString() ?? '').trim().length > 5,
    )
    const selectedLen = await page.evaluate(() => (window.getSelection()?.toString() ?? '').trim().length)
    const idleSelected = await assertZeroIdle(page, 'Selection active', 'selection')

    // Clear selection and confirm fade-out returns to 0 idle renders.
    const idleCleared = await assertZeroIdle(page, 'Selection cleared', 'selection', () => page.evaluate(() => window.getSelection()?.removeAllRanges()))
    const offsetCanvas = await checkSelectionOnOffsetCanvas(page)
    const coverage = await checkSelectionCoversEveryLine(page)
    const followsText = await checkSelectionFollowsTheText(page)
    const layout = await checkSelectionLayout(page)
    const narrowCoverage = await checkSelectionCoversEveryLineWhenNarrow(page, coverage.lines)
    assert.deepEqual(threeUrls, [], `selection unexpectedly requested Three.js: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `selection wave3 errors: ${errors.join('; ')}`)
    return { selectedLen, idleSelected, idleCleared, offsetCanvas, coverage, followsText, layout, narrowCoverage, zeroThreeModules: true }
  } finally {
    await page.close()
  }
}

async function checkVeil(browser, baseUrl) {
  const { page, threeUrls, errors } = await openGatePage(browser, `${baseUrl}/?scene=veil&bare=1`)
  try {
    await page.waitForSelector('.veil-slab', { timeout: 10_000 })
    const initialIdle = await assertZeroIdle(page, 'Veil initial', 'veil')

    const scrolledIdle = await assertZeroIdle(page, 'Veil after scroll', 'veil', () => page.evaluate(() => {
      const scroller = document.querySelector('.veil-page')
      if (scroller) scroller.scrollTop = 240
    }))
    const slabTransform = await page.$eval('.veil-slab', (el) => el.style.transform)
    assert.ok(slabTransform.includes('translate3d'), `Expected slab transform after scroll, got ${slabTransform}`)

    assert.deepEqual(threeUrls, [], `veil unexpectedly requested Three.js: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `veil wave3 errors: ${errors.join('; ')}`)
    return { slabTransform, initialIdle, scrolledIdle, zeroThreeModules: true }
  } finally {
    await page.close()
  }
}

async function checkFlight(browser, baseUrl) {
  const { page, threeUrls, errors } = await openGatePage(browser, `${baseUrl}/?scene=flight&bare=1`)
  try {
    await page.waitForSelector('.l14-card[data-card="c1"]', { timeout: 10_000 })
    await assertZeroIdle(page, 'Flight at rest', 'flight')

    const { from, to } = await page.evaluate(() => {
      const card = document.querySelector('.l14-card[data-card="c1"]')?.getBoundingClientRect()
      const todayCol = document.querySelector('.l14-col[data-col="today"]')?.getBoundingClientRect()
      if (!card || !todayCol) return { from: null, to: null }
      return {
        from: { x: Math.round(card.left + card.width * 0.4), y: Math.round(card.top + 30) },
        to: { x: Math.round(todayCol.left + todayCol.width * 0.5), y: Math.round(todayCol.top + 120) },
      }
    })
    assert.ok(from && to, 'Expected queue card c1 and today column')

    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.waitForFunction(() => Boolean(window.__flight?.flight.current), { timeout: 5_000 })
    await page.mouse.move(to.x, to.y, { steps: 10 })
    await waitForGpuCanvas(
      page,
      'flight',
      'Flight lift',
      () => {
        const f = window.__flight?.flight.current
        const s = window.__munari?.gpuStats?.('flight')
        return Boolean(f && f.plate.p.z > 20 && s && s.renderCount > 0)
      },
    )
    await waitForGpuFrameAfter(page, 'flight', 'Flight landing', () => page.mouse.up(), () => !window.__flight)

    const movedToToday = await page.evaluate(() =>
      Boolean(document.querySelector('.l14-col[data-col="today"] .l14-card[data-card="c1"]')),
    )
    assert.equal(movedToToday, true, 'Expected dragged card c1 to land in Today column')
    const idleAfterDrop = await assertZeroIdle(page, 'Flight settled', 'flight')

    await waitForFlightBoardAtRest(page)
    await waitForGpuFrameAfter(
      page,
      'flight',
      'Flight delete',
      () => page.click('.l14-card[data-card="c4"] .l14-del'),
      () => !window.__flight && document.querySelectorAll('.l14-slot').length === 7,
    )

    assert.deepEqual(threeUrls, [], `flight unexpectedly requested Three.js: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `flight wave3 errors: ${errors.join('; ')}`)
    return { movedToToday, remainingSlots: 7, idleAfterDrop, zeroThreeModules: true }
  } finally {
    await page.close()
  }
}

async function checkFrontierBounce(browser, baseUrl) {
  const { page, threeUrls, errors } = await openGatePage(
    browser,
    `${baseUrl}/?scene=frontier-prototype&variant=bounce&bare=1`,
  )
  try {
    await waitForGpuCanvas(
      page,
      'frontier-bounce',
      'FrontierBounce first frame',
      () => {
        const slots = [...document.querySelectorAll('[data-gpu-page-slot]')]
        const s = window.__munari?.gpuStats?.('frontier-bounce')
        return slots.length >= 3 && s && s.renderCount > 0 && slots.every((el) => getComputedStyle(el).visibility === 'hidden')
      },
    )
    const idleInitial = await assertZeroIdle(page, 'FrontierBounce initial', 'frontier-bounce')

    // Sample left-nav facing right edge vs unlit far-corner interior to verify setUniforms delivers emitterReady & bounce light.
    const navRect = await page.evaluate(() => {
      const r = document.querySelectorAll('[data-gpu-page-slot]')[0]?.getBoundingClientRect()
      return r ? { left: r.left, top: r.top, width: r.width, height: r.height } : null
    })
    assert.ok(navRect && navRect.width > 100, 'Missing FrontierBounce left nav slot')
    const shotB64 = Buffer.from(await page.screenshot()).toString('base64')
    const bounceSamples = await page.evaluate(async ({ b64, r, dpr }) => {
      const img = new Image()
      img.src = `data:image/png;base64,${b64}`
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      const ctx = c.getContext('2d')
      ctx.drawImage(img, 0, 0)
      const px = (x, y) => {
        const d = ctx.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data
        return [d[0], d[1], d[2]]
      }
      return {
        edge: px(r.left + r.width - 4, r.top + r.height * 0.45),
        interior: px(r.left + 80, r.top + r.height * 0.9),
      }
    }, { b64: shotB64, r: navRect, dpr: DPR })
    const edgeSum = bounceSamples.edge[0] + bounceSamples.edge[1] + bounceSamples.edge[2]
    const intSum = bounceSamples.interior[0] + bounceSamples.interior[1] + bounceSamples.interior[2]
    assert.ok(
      edgeSum >= intSum + 15 && bounceSamples.edge[2] >= bounceSamples.interior[2] + 6,
      `Expected lateral bounce glow on left nav edge vs interior, got ${JSON.stringify(bounceSamples)}`,
    )

    const idleAfterFinish = await assertZeroIdle(page, 'FrontierBounce finish toggle', 'frontier-bounce', async () => {
      await clickSlotTarget(page, 1, '.fb-top-root', '.fb-cap-pill:nth-child(2)')
      await page.waitForFunction(
        () => document.querySelectorAll('.fb-cap-pill')[1]?.getAttribute('aria-pressed') === 'true',
        { timeout: 10_000 },
      )
    })

    assert.deepEqual(threeUrls, [], `frontier-bounce unexpectedly requested Three.js: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `frontier-bounce wave3 errors: ${errors.join('; ')}`)
    return { panesInScene: 3, bounceSamples, idleInitial, idleAfterFinish, zeroThreeModules: true }
  } finally {
    await page.close()
  }
}

let server
let browser
const deadline = setTimeout(() => {
  console.error('gpu-wave3 gate: hard 300s deadline hit')
  browser?.process()?.kill('SIGKILL')
  process.exit(1)
}, 300_000)

try {
  server = await createServer({
    root: labRoot,
    configFile: path.join(labRoot, 'vite.config.ts'),
    server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot] } },
    logLevel: 'silent',
    plugins: [sourcePatchPlugin('gpu-wave3', sourcePatches, () => ({ fault }))],
  })
  await server.listen()
  const baseUrl = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await launchChrome({
    executablePath: chromePath,
    headless: true,
    args: [
      ...WEBGPU_CHROME_ARGS,
      '--enable-features=CanvasDrawElement',
      '--ignore-gpu-blocklist',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
    ],
  })

  if (fault) {
    const declared = faults[fault]
    const steps = { selection: checkSelection }
    let failure = null
    try {
      await steps[declared.step](browser, baseUrl)
    } catch (error) {
      failure = error
    }
    assert.ok(failure, `${fault}: the ${declared.step} step passed with the fault served`)
    assert.match(String(failure.message), declared.fails, `${fault}: the ${declared.step} step failed for another reason`)
    console.log(JSON.stringify({ gate: 'gpu-wave3', fault, step: declared.step, caught: String(failure.message).slice(0, 300) }, null, 2))
  } else {
    const materialFinishes = await checkMaterialFinishes(browser, baseUrl)
    const materialFinishesGlass = await checkMaterialFinishesGlass(browser, baseUrl)
    const candidateCopy = await checkCandidateCopy(browser, baseUrl)
    const selection = await checkSelection(browser, baseUrl)
    const veil = await checkVeil(browser, baseUrl)
    const flight = await checkFlight(browser, baseUrl)
    const frontierBounce = await checkFrontierBounce(browser, baseUrl)
    const distortionWave = await checkDistortionWave(browser, baseUrl)
    const refraction = await checkRefraction(browser, baseUrl)
    console.log(
      JSON.stringify(
        { gate: 'gpu-wave3', dpr: DPR, materialFinishes, materialFinishesGlass, candidateCopy, selection, veil, flight, frontierBounce, distortionWave, refraction },
        null,
        2,
      ),
    )
  }
} finally {
  clearTimeout(deadline)
  await browser?.close()
  await server?.close()
}

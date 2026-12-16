// Wave 2 browser acceptance gate (DPR 2) for `@petepetrash/munari/gpu`:
// verifies zero Three.js / R3F scripts load on `?scene=slider`, `?scene=fisheye`,
// and `?scene=tear-planner`, checks scene presentation, live TearPlanner checkbox/
// text interaction + Tear-off page transition, a press on the hovered corner
// lifting the sheet, and zero idle renders after settle, with the corner hovered too.

import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { openGatePage } from '../gpuGatePage.mjs'
import { assertCanvasSettles, waitForCanvasCondition, waitForCanvasFrameAfter } from '../gpuSettle.mjs'

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')

const chromePath = findChrome()

assert.ok(chromePath, 'Chrome executable is required (set CHROME_PATH)')

const DPR = 2

const readCanvasStats = (page, canvasId) => () => page.evaluate((id) => window.__munari?.gpuStats?.(id), canvasId)

async function assertZeroIdle(page, canvasId, label) {
  return assertCanvasSettles(page, readCanvasStats(page, canvasId), label, { budgetMs: 6000, idleMs: 400 })
}

async function checkSlider(browser, baseUrl) {
  const { page, threeUrls, errors } = await openGatePage(browser, `${baseUrl}/?scene=slider&bare=1`, { deviceScaleFactor: DPR })
  try {
    await waitForCanvasCondition(page, readCanvasStats(page, 'munari-slider'), 'Slider in the scene', () => window.__slider?.state().presented === 'scene')
    const idleRenders = await assertZeroIdle(page, 'munari-slider', 'Slider')
    assert.deepEqual(threeUrls, [], `slider unexpectedly requested Three.js modules: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `slider wave2 errors: ${errors.join('; ')}`)
    return { presented: 'scene', idleRenders, zeroThreeModules: true }
  } finally {
    await page.close()
  }
}

async function checkFisheye(browser, baseUrl) {
  const { page, threeUrls, errors } = await openGatePage(browser, `${baseUrl}/?scene=fisheye&bare=1`, { deviceScaleFactor: DPR })
  try {
    await waitForCanvasCondition(page, readCanvasStats(page, 'munari-fisheye'), 'Fisheye in the scene', () => window.__fisheye?.state().presented === 'scene')
    const idleRenders = await assertZeroIdle(page, 'munari-fisheye', 'Fisheye')
    assert.deepEqual(threeUrls, [], `fisheye unexpectedly requested Three.js modules: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `fisheye wave2 errors: ${errors.join('; ')}`)
    return { presented: 'scene', idleRenders, zeroThreeModules: true }
  } finally {
    await page.close()
  }
}

async function checkTearPlanner(browser, baseUrl) {
  const { page, threeUrls, errors } = await openGatePage(browser, `${baseUrl}/?scene=tear-planner&bare=1`, { deviceScaleFactor: DPR })
  try {
    await waitForCanvasCondition(
      page,
      readCanvasStats(page, 'munari-tear-planner'),
      'TearPlanner first frame',
      () => {
        const slots = [...document.querySelectorAll('[data-gpu-page-slot]')]
        const s = window.__munari?.gpuStats?.('munari-tear-planner')
        return slots.length === 2 && s && s.renderCount > 0 && slots.every((el) => getComputedStyle(el).visibility === 'hidden')
      },
    )
    const initialIdleRenders = await assertZeroIdle(page, 'munari-tear-planner', 'TearPlanner initial')

    const initialWeekday = await page.$eval('.tp-statement', (el) => el.textContent)
    assert.ok(initialWeekday?.includes('Monday'), `Expected initial Monday statement, got ${initialWeekday}`)

    // Edit top sheet blank task line through live DOM & verify carry-over after Tear off.
    const box = await page.evaluate(() => {
      const layer = document.querySelector('.tp-layer[data-top="true"]')
      const slot = document.querySelector('.tp-slot')
      const sheet = layer?.querySelector('.tp-sheet')
      const inputs = [...(layer?.querySelectorAll('.tp-task') ?? [])]
      const blank = inputs.find((el) => el instanceof HTMLInputElement && el.value === '')
      if (!slot || !sheet || !blank) return null
      const sr = slot.getBoundingClientRect()
      const pr = sheet.getBoundingClientRect()
      const er = blank.getBoundingClientRect()
      return {
        x: sr.left + (er.left - pr.left) + er.width / 2,
        y: sr.top + (er.top - pr.top) + er.height / 2,
      }
    })
    assert.ok(box, 'Missing blank task input on TearPlanner top sheet')
    await page.mouse.click(box.x, box.y)
    await page.keyboard.type('Verify WebGPU sheet')
    const typedMonday = await page.evaluate(() =>
      [...document.querySelectorAll('.tp-layer[data-top="true"] .tp-task')].some(
        (el) => el instanceof HTMLInputElement && el.value === 'Verify WebGPU sheet',
      ),
    )
    assert.equal(typedMonday, true, 'Typing into WebGPU TearPlanner sheet input failed before Tear off')

    // `.tp-statement` switches to Tuesday as soon as fall starts; `.tp-tear` stays aria-disabled until the sheet finishes falling and the page turns.
    await waitForCanvasFrameAfter(
      page,
      readCanvasStats(page, 'munari-tear-planner'),
      'TearPlanner tear',
      () => page.click('.tp-tear'),
      () => {
        const stmt = document.querySelector('.tp-statement')?.textContent
        const btn = document.querySelector('.tp-tear')
        return Boolean(stmt?.includes('Tuesday') && btn instanceof HTMLButtonElement && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true')
      },
    )
    const settledIdleRenders = await assertZeroIdle(page, 'munari-tear-planner', 'TearPlanner after tear')
    const carriedFound = await page.evaluate(() =>
      [...document.querySelectorAll('.tp-layer[data-top="true"] .tp-task')].some(
        (el) => el instanceof HTMLInputElement && el.value === 'Verify WebGPU sheet',
      ),
    )
    assert.equal(carriedFound, true, 'Typed task did not carry onto Tuesday sheet')

    // A visitor rests the pointer on the corner, sees it lift, and presses where
    // the pointer already is. The hover curls the corner away from that point,
    // so a grab decided by the element under the pointer misses it. The hover
    // settle needs a frame drawn after the move, so it fails if hover never lifts.
    const stats = readCanvasStats(page, 'munari-tear-planner')
    const corner = await page.$eval('.tp-slot', (el) => {
      const r = el.getBoundingClientRect()
      return { x: r.right - 8, y: r.bottom - 8 }
    })
    const hoverIdleRenders = await assertCanvasSettles(page, stats, 'TearPlanner corner hovered', {
      budgetMs: 6000,
      idleMs: 400,
      request: () => page.mouse.move(corner.x, corner.y),
    })
    await page.mouse.down()
    for (let i = 1; i <= 20; i++) {
      await waitForCanvasFrameAfter(page, stats, `TearPlanner hovered-corner drag step ${i}`, () => page.mouse.move(corner.x - i * 4, corner.y - i * 6))
    }
    const afterHoverPress = await page.evaluate(() => ({
      reading: document.querySelector('.tp-readout-line')?.textContent ?? '',
      selection: String(getSelection()),
    }))
    const liftMm = Number(/^lift (\d+) mm/.exec(afterHoverPress.reading)?.[1] ?? 0)
    // The hover alone lifts the corner 6 mm; the drag carries it about 42 mm.
    assert.ok(liftMm >= 30, `A drag from the hovered corner did not carry the sheet: ${afterHoverPress.reading}`)
    assert.equal(afterHoverPress.selection, '', `A press on the hovered corner selected text: ${afterHoverPress.selection}`)
    // A 144 px pull is far short of the perforation, so letting go returns the sheet to rest, untorn.
    await waitForCanvasFrameAfter(
      page,
      stats,
      'TearPlanner back at rest after the hovered-corner drag',
      async () => {
        await page.mouse.up()
        await page.mouse.move(1, 1)
      },
      () => {
        const reading = document.querySelector('.tp-readout-line')?.textContent ?? ''
        return !reading.startsWith('lift') && !reading.includes('torn')
      },
    )
    await assertZeroIdle(page, 'munari-tear-planner', 'TearPlanner after the hovered-corner drag')

    assert.deepEqual(threeUrls, [], `tear-planner unexpectedly requested Three.js modules: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `tear-planner wave2 errors: ${errors.join('; ')}`)
    return {
      initialIdleRenders,
      settledIdleRenders,
      carriedTaskToTuesday: true,
      hoverIdleRenders,
      hoveredCornerLiftMm: liftMm,
      zeroThreeModules: true,
    }
  } finally {
    await page.close()
  }
}

const server = await createServer({
  configFile: path.join(labRoot, 'vite.config.ts'),
  root: labRoot,
  logLevel: 'silent',
  server: { host: '127.0.0.1', port: 0, strictPort: false },
})
await server.listen()
const address = server.httpServer.address()
const baseUrl = `http://127.0.0.1:${address && 'port' in address ? address.port : 0}`

const browser = await launchChrome({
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

try {
  const slider = await checkSlider(browser, baseUrl)
  const fisheye = await checkFisheye(browser, baseUrl)
  const tearPlanner = await checkTearPlanner(browser, baseUrl)
  console.log(JSON.stringify({ gate: 'gpu-wave2', dpr: DPR, slider, fisheye, tearPlanner }, null, 2))
} finally {
  await browser.close()
  await server.close()
}

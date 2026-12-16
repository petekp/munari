// Degraded-fallback checks for Genie, Knobs, Selection, Logo, and Gravity.

import { checkSelectionHighlight } from './selectionHighlight.mjs'

export async function checkDegradedScenes({ go, currentPage, centre, dragSteps, settle, sleep, note }) {
  // ── genie: a window goes away, comes back, and can be moved ─────────────
  await go('genie', '.gen-sheet')
  let page = currentPage()
  const docked = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[aria-label]')]
        .filter((el) => / — on the desk$/.test(el.getAttribute('aria-label')))
        .map((el) => el.getAttribute('aria-label')),
    )
  const minimizeAt = await centre('[aria-label^="minimize "]')
  if (!minimizeAt) note('genie: no minimize control found')
  else {
    const win = await page.$eval('[aria-label^="minimize "]', element => element.closest('[data-win]').dataset.win)
    const visible = () => page.$eval(`.gen-slot[data-win="${win}"] .gen-sheet`, element => element.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }))
    if (!await visible()) note(`genie: ${win} was not visible before minimize`)
    const before = (await docked()).length
    await page.mouse.click(minimizeAt.x, minimizeAt.y)
    await sleep(900)
    const after = (await docked()).length
    if (after !== before - 1) {
      note(`genie: minimize left ${after} windows on the desk, expected ${before - 1}`)
    }
    if (await visible()) note(`genie: ${win} still paints its native sheet after minimize`)
    const restoreAt = await centre('[aria-label^="restore "]')
    if (!restoreAt) note('genie: minimizing produced no restorable bay')
    else {
      await page.mouse.click(restoreAt.x, restoreAt.y)
      await sleep(900)
      if ((await docked()).length !== before) {
        note('genie: restore did not bring the window back to the desk')
      }
      if (!await visible()) note(`genie: ${win} stayed hidden after restore`)
    }
  }
  // Identify the window by the titlebar grabbed, not the first `.gen-sheet` in DOM order.
  const bar = await page.evaluate(() => {
    const el = document.querySelector('.gen-titlebar')
    if (!el) return null
    const sheet = el.closest('.gen-sheet')
    if (!sheet) return null
    sheet.dataset.degradedProbe = 'true'
    const r = el.getBoundingClientRect()
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
  })
  if (!bar) note('genie: no titlebar found')
  else {
    const at = () =>
      page.evaluate(() =>
        Math.round(
          document.querySelector('[data-degraded-probe]').getBoundingClientRect().left,
        ),
      )
    const winBefore = await at()
    await dragSteps(bar, { x: bar.x + 140, y: bar.y - 10 }, 8)
    const winAfter = await at()
    if (Math.abs(winAfter - winBefore) < 20) {
      note(`genie: a titlebar drag moved the window ${winAfter - winBefore}px`)
    }
  }
  await settle('genie')

  // ── knobs: the panel can be carried and reflowed ────────────────────────
  await go('knobs', '.knb-handle')
  page = currentPage()
  const panelBox = () =>
    page.evaluate(() => {
      const r = document.querySelector('.knb-panel, .knb-page-degraded > *').getBoundingClientRect()
      return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width) }
    })
  const handleAt = await centre('.knb-handle')
  if (!handleAt) note('knobs: no carry handle found')
  else {
    const before = await panelBox()
    await dragSteps(handleAt, { x: handleAt.x + 120, y: handleAt.y + 60 }, 8)
    const after = await panelBox()
    const moved = Math.hypot(after.left - before.left, after.top - before.top)
    if (moved < 20) note(`knobs: the carry handle moved the panel ${moved.toFixed(1)}px`)
  }
  const gripAt = await centre('.knb-resize')
  if (!gripAt) note('knobs: no resize grip found')
  else {
    const before = await panelBox()
    await dragSteps(gripAt, { x: gripAt.x - 120, y: gripAt.y }, 8)
    const after = await panelBox()
    if (Math.abs(after.width - before.width) < 20) {
      note(`knobs: the resize grip changed the panel width by ${after.width - before.width}px`)
    }
  }
  await checkKnobsLayout({ page, sleep, note })
  await settle('knobs')

  // ── selection: the prose is still prose, and a selection still shows ──
  await go('selection', '.sel-prose')
  page = currentPage()
  try {
    await checkSelectionHighlight(page)
  } catch (error) {
    note(`selection: ${String(error)}`)
  }
  await settle('selection')

  // ── logo: the scene does not offer the renderer it cannot run ──────────
  await go('logo', '.logo-word')
  page = currentPage()
  const logoPhase = await page.evaluate(() => document.querySelector('.logo-word').dataset.phase)
  if (logoPhase !== 'page') note(`logo: the word is not on the page ('${logoPhase}')`)
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Tweaks').click())
  await page.waitForSelector('.m-panel')
  const offered = await page.$$eval('[data-renderer]', (els) =>
    els.map((el) => el.dataset.renderer),
  )
  if (offered.length) {
    note(`logo: the panel still offers a renderer choice degraded (${offered.join(', ')})`)
  }
  await settle('logo')

  await checkGravity({ go, currentPage, centre, dragSteps, settle, note })
}

// ── knobs: a phone stands the panel under the art, a short window opens
// it in two columns, as the scene does (knobsDock) ────────────────────────
async function checkKnobsLayout({ page, sleep, note }) {
  const knobsLayout = async (width, height) => {
    await page.setViewport({ width, height, deviceScaleFactor: 1 })
    await page.reload({ waitUntil: 'load' })
    await page.waitForSelector('.knb-handle', { timeout: 20_000 })
    await sleep(500)
    return page.evaluate(() => {
      const panel = document.querySelector('.knb-page-degraded .knb-panel').getBoundingClientRect()
      const art = document.querySelector('.knb-art svg').getBoundingClientRect()
      const controls = [...document.querySelectorAll('.knb-page-degraded .knb-dial, .knb-page-degraded .knb-toggle')]
      const outside = controls
        .map((element) => ({ name: element.getAttribute('aria-label') ?? element.className, box: element.getBoundingClientRect() }))
        .filter(({ box }) => box.top < art.bottom || box.bottom > innerHeight || box.left < 0 || box.right > innerWidth)
        .map(({ name }) => name)
      return { width: panel.width, height: panel.height, bottom: panel.bottom, art: art.height, controls: controls.length, outside }
    })
  }
  const phone = await knobsLayout(390, 844)
  if (phone.width !== 338) note(`knobs: on a 390px phone the fallback panel opened ${phone.width}px wide, not 338`)
  if (Math.abs(phone.bottom - (844 - 26)) > 1) note(`knobs: on a phone the fallback panel ends at ${phone.bottom}, not the inset above the window's foot`)
  if (Math.abs(phone.art - (844 - phone.height - 52)) > 1) note(`knobs: on a phone the art is ${phone.art}px tall, not the ${844 - phone.height - 52}px above the panel`)
  if (phone.controls < 8 || phone.outside.length) note(`knobs: on a phone ${phone.outside.length} of ${phone.controls} fallback controls sat outside the window or over the art (${phone.outside.join(', ')})`)
  const short = await knobsLayout(1366, 700)
  if (short.width !== 512) note(`knobs: a 1366×700 window opened the fallback panel ${short.width}px wide, not in two columns`)
  console.log(`knobs: fallback on a 390×844 phone ${phone.width}×${phone.height} under ${phone.art}px of art, ${phone.controls - phone.outside.length} of ${phone.controls} controls in view; 1366×700 opens ${short.width}×${short.height}`)
}

// ── gravity: a renderer that cannot start leaves a plain poem ──────────
// Gravity draws pulled words with its own renderer. With WebGPU and WebGL 2
// both refused, init() rejects; the page must say so rather than keep
// offering a drag that does nothing.
async function checkGravity({ go, currentPage, centre, dragSteps, settle, note }) {
  await go('gravity', '.gv-word', false, true)
  const page = currentPage()
  const marked = await page.waitForSelector('.gv-page[data-degraded]', { timeout: 4_000 }).then(() => true, () => false)
  if (!marked) note('gravity: a renderer that could not start left the page unmarked')
  const gravityState = await page.evaluate(() => ({
    canvas: Boolean(document.querySelector('.gv-canvas')),
    hint: document.querySelector('.gv-hint')?.checkVisibility() ?? false,
    cursor: getComputedStyle(document.querySelector('.gv-word')).cursor,
  }))
  if (gravityState.canvas) note('gravity: a renderer that could not start still added its canvas')
  if (gravityState.hint) note('gravity: the drag hint still shows without a renderer')
  if (gravityState.cursor === 'grab') note('gravity: words still show a grab cursor without a renderer')
  const wordAt = await centre('.gv-word')
  if (!wordAt) note('gravity: no word found')
  else {
    await dragSteps(wordAt, { x: wordAt.x + 40, y: wordAt.y + 160 }, 6)
    const hiddenWords = await page.$$eval('.gv-word', words => words.filter(word => !word.checkVisibility()).length)
    if (hiddenWords) note(`gravity: a drag hid ${hiddenWords} word(s) with no renderer to draw them`)
  }
  await settle('gravity')
}

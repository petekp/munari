// ElementSurface first copy check — an ElementSurface that mounts with its
// canvas builds its element's copy once (decisions/element-copy.md #124).
//
// The copy follower's first build lands before WebGPU is ready, and the
// canvas's arrival asks only whether it can draw that copy where the page
// draws the element. The case loads the form with the Surface, logs each copy
// root that comes into the page and whether the canvas was ready then, and
// asks for:
// - the first copy in the page before the canvas was ready, or the case tests
//   nothing (a load where the canvas won is retried);
// - one copy built from the load until the drawn copy has settled.
// Then it loses the renderer. The new canvas draws the copy it already has,
// so it asks for no copy built across the loss and the same pixels, over a
// cover that hides the form, before the loss and after the scene draws again.
// The pixels before the loss must match the page's form, shot from a load that
// attaches the Surface later, or a canvas that drew nothing both times would
// pass: the exclusive Surface hides the form once its scene draws.
//
// copyPlacementFaults.mjs serves the deliberate faults: `ready-rebuilds-copy`
// builds the copy again whenever the canvas is ready, `loss-rebuilds-copy`
// only after a loss, and `loss-drops-copy` empties the copy at the loss and
// builds nothing, which a rebuild at each ready used to cover. The loss must
// give the page the form until the scene draws again, so sourcePatches.mjs's
// `loss-keeps-hold` fails here too.

import assert from 'node:assert/strict'
import { CHANNEL_DELTA, score } from './captureFidelityCheck.mjs'
import { clipAround, formGeometry, openElementSurface, waitForElementSurface } from './elementSurfaceCheck.mjs'

const LOADS = 3
// A blank canvas over the cover differs from the page by at least this share:
// elementSurfaceCheck.mjs asks the cover to hide more of the form's clip.
const BLANK_SHARE = 0.02


/** Logs each copy the page comes to show, with whether the canvas was ready when it came. */
const logCopies = (page) => page.evaluateOnNewDocument(() => {
  window.__copies = []
  new MutationObserver(() => {
    for (const node of document.querySelectorAll('[data-api-snapshot$="-0"]')) {
      const id = node.getAttribute('data-api-snapshot')
      if (!window.__copies.some((copy) => copy.id === id)) window.__copies.push({ id, canvasReady: Boolean(window.elementSurfaceProof?.ready) })
    }
  }).observe(document, { subtree: true, childList: true, attributeFilter: ['data-api-snapshot'] })
})

const copyCount = (page) => page.evaluate(() => window.__copies.length)
const quiet = (page, name) => page.waitForFunction(() => !window.elementSurfaceProof.copyQueued(), { timeout: 10_000 })
  .catch(() => assert.fail(`${name}: the copy follower never went quiet`))

/** The page's form before any Surface attaches, and the cover alone, from their own load. */
async function pageReference(browser, baseUrl, engine, dpr) {
  const { page } = await openElementSurface(browser, baseUrl, dpr, `engine=${engine}&attach=later`)
  try {
    const geometry = await formGeometry(page)
    const shot = () => page.screenshot({ encoding: 'base64', clip: clipAround(geometry), captureBeyondViewport: false })
    const png = await shot()
    await page.evaluate(() => window.elementSurfaceProof.cover(true))
    return { geometry, png, cover: await shot() }
  } finally {
    await page.close()
  }
}

/** Loses the renderer once the copy draws, and compares the copy the new canvas draws with the one before. */
async function checkLossRedraw(page, helper, name, dpr, reference) {
  const geometry = await formGeometry(page)
  assert.deepEqual(geometry, reference.geometry, `${name}: the form sits elsewhere than on the page the reference was shot from`)
  const clip = clipAround(geometry)
  const shot = () => page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false })
  const pageShot = reference.png
  await page.evaluate(() => window.elementSurfaceProof.cover(true))
  await quiet(page, name)
  await waitForElementSurface(page, `${name} settle under the cover`, () => window.elementSurfaceProof.settled())
  const before = await shot()
  const [blank, drawn] = await score(helper, [reference.cover, before], geometry, clip, dpr, pageShot)
  assert.ok(blank.differing >= BLANK_SHARE * blank.pixels, `${name}: the cover alone differs from the page in only ${blank.differing} of ${blank.pixels} pixels, so the case cannot tell a drawn copy from none`)
  assert.ok(drawn.differing < BLANK_SHARE * drawn.pixels, `${name}: over the cover the canvas drew ${drawn.differing} of ${drawn.pixels} pixels unlike the page, so it did not draw the copy`)
  const copies = await copyCount(page)
  const shown = await page.evaluate(() => window.elementSurfaceProof.presentations.length)
  assert.equal(await page.evaluate(() => window.elementSurfaceProof.loseDevice()), true, `${name}: no renderer to lose`)
  await page.waitForFunction((shown) => window.elementSurfaceProof.presentations.slice(shown).includes('page'), { timeout: 10_000 }, shown)
    .catch(() => assert.fail(`${name}: the renderer loss did not give the page back the form`))
  await page.waitForFunction((shown) => window.elementSurfaceProof.presentations.slice(shown).at(-1) === 'scene', { timeout: 10_000 }, shown)
    .catch(() => assert.fail(`${name}: the scene did not draw the copy again after the renderer loss`))
  await quiet(page, name)
  await waitForElementSurface(page, `${name} settle after loss`, () => window.elementSurfaceProof.settled())
  assert.equal(await copyCount(page), copies, `${name}: the renderer loss built the copy again, though the page did not change`)
  const [redrawn] = await score(helper, [await shot()], geometry, clip, dpr, before)
  assert.equal(redrawn.differing, 0, `${name}: after the renderer loss the canvas drew ${redrawn.differing} of ${redrawn.pixels} pixels unlike before it (channel delta over ${CHANNEL_DELTA})`)
  return { drawnDiffering: drawn.differing, pixels: drawn.pixels }
}

async function checkFirstCopy(browser, helper, baseUrl, { engine, dpr }) {
  const name = `first-copy ${engine} @${dpr}x`
  const reference = await pageReference(browser, baseUrl, engine, dpr)
  for (let load = 0; load < LOADS; load++) {
    const { page, errors } = await openElementSurface(browser, baseUrl, dpr, `engine=${engine}`, { beforeLoad: logCopies })
    try {
      await page.waitForFunction(() => window.elementSurfaceProof.presentations.at(-1) === 'scene', { timeout: 10_000 })
        .catch(() => assert.fail(`${name}: the scene never drew the copy`))
      await quiet(page, name)
      await waitForElementSurface(page, `${name} settle`, () => window.elementSurfaceProof.settled())
      const copies = await page.evaluate(() => window.__copies)
      assert.deepEqual(errors, [], `${name} errors: ${errors.join('; ')}`)
      if (copies[0]?.canvasReady !== false) continue
      assert.equal(copies.length, 1, `${name}: the unchanged form was built again: ${copies.length} copies came into the page`)
      const drawn = await checkLossRedraw(page, helper, name, dpr, reference)
      const unexpected = errors.filter((error) => !/device|lost/i.test(error))
      assert.deepEqual(unexpected, [], `${name} errors: ${unexpected.join('; ')}`)
      return { copies: copies.length, loads: load + 1, ...drawn }
    } finally {
      await page.close()
    }
  }
  assert.fail(`${name}: in ${LOADS} loads the canvas was ready before the first copy, so the case tests nothing`)
}

export const firstCopyCases = ['native', 'snapdom'].flatMap((engine) => [1, 2].map((dpr) => (
  { label: `first-copy ${engine} @${dpr}x`, run: (browser, baseUrl, helper) => checkFirstCopy(browser, helper, baseUrl, { engine, dpr }) }
)))

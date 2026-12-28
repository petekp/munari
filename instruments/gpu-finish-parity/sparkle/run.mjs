// Sparkle — whether very smooth finishes blink or glint as a card tilts, on
// /gpu and three.js, at one and two device px a CSS px. README.md has the method.
//
//   node instruments/gpu-finish-parity/sparkle/run.mjs <package dist> <output folder> [dist to compare with]

import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { decodePng } from '../../quality/png.mjs'
import { openChrome, serve, visit } from '../fold/pages.mjs'
import { SMOOTH_FINISHES, SWEEPS, compareSparkle } from './cases.mjs'
import { blink, change, loneliest } from './measure.mjs'

const [candidate, output, reference] = process.argv.slice(2)
assert.ok(candidate && output, 'Pass a package dist, an output folder, and optionally a dist to compare with')

/** The least any pixel must change over a sweep, in levels, for the highlight to have moved. Clear glass changes 5.8 over a fine sweep at two device px a CSS px. */
const LEAST_CHANGE = 2

async function sweep(browser, url, params, { frames, box, perPixel }) {
  return visit(browser, url, params, async (page) => {
    const images = []
    for (const at of frames) {
      await page.evaluate(([shape, angle, lamp]) => window.foldCheck.display(shape, angle, lamp), at)
      images.push(decodePng(Buffer.from(await page.screenshot({ captureBeyondViewport: false }))))
    }
    const lone = images.map((image) => loneliest(image, box))
    const moved = images.reduce((most, image) => Math.max(most, change(images[0], image, box)), 0)
    assert.ok(moved > LEAST_CHANGE, 'The highlight did not move: ' + JSON.stringify({ params, moved }))
    return { moved, blink: perPixel ? blink(images, box, perPixel) : null, lone: lone.reduce((a, b) => (b.levels > a.levels ? b : a)) }
  })
}

async function measure(browser, url) {
  const rows = []
  for (const page of ['gpu', 'three'])
    for (const preset of SMOOTH_FINISHES)
      for (const scale of [1, 2])
        for (const [name, make] of Object.entries(SWEEPS)) {
          const { segments, ...plan } = make(scale)
          const params = { page, preset, scale, segments, lampHeight: 480, axis: 'y' }
          rows.push({ page, preset, scale, sweep: name, ...(await sweep(browser, url, params, plan)) })
        }
  return rows
}

const cleanup = []
const report = {}
try {
  await mkdir(output, { recursive: true })
  const url = await serve(candidate, cleanup)
  const before = reference ? await serve(reference, cleanup) : null
  const browser = await openChrome(cleanup)
  report.browser = await browser.version()
  report.after = await measure(browser, url)
  if (before) report.before = await measure(browser, before)
  report.worse = compareSparkle(report.after, report.before ?? null)
  assert.deepEqual(report.worse, [])
} finally {
  await writeFile(path.join(output, 'sparkle.json'), JSON.stringify(report, null, 2) + '\n')
  for (const close of cleanup.reverse()) await close()
}

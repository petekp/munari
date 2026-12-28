// Card captures — each finish alone on the card stage, on both renderers, under both lights.
//
//   node instruments/gpu-finish-parity/captureCards.mjs <output folder> [finish ...]
//
// Writes <finish>.<light>.<renderer>.png and cards.json, then fails when a finish
// looks different on the two. With no names it draws every finish in registry/finishes.

import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { servePages } from '../fixturePage.mjs'
import { openLab } from '../labGate.mjs'
import { decodePng } from '../quality/png.mjs'
import { watchPageErrors } from '../pageErrors.mjs'
import { compareCards } from './cardMeasures.mjs'

const SCALE = 2
const VIEW = { width: 1100, height: 760, deviceScaleFactor: SCALE }
/** The part of the page a capture keeps, CSS px: the card, and the backdrop behind glass. */
const CLIP = { x: 340, y: 150, width: 380, height: 300 }
const LIGHTS = ['softbox', 'point']
const RENDERERS = { three: 'ThreeCard.tsx', gpu: 'GpuCard.tsx' }

/**
 * The most the two renderers may differ on average, in levels of 255, over the
 * card and over the key's reflection. Two runs on the M5 (2026-12-27) gave the
 * same gaps: up to 1.05 and 0.61, except for the finishes named here. With a
 * roughness floor of 0.1 on /gpu, lacquer measured 4.0 and 19.2.
 */
const LIMITS = { card: 1.5, highlight: 1.5 }
const WIDER_LIMITS = {
  // three.js draws a brushed point highlight 2.1 levels away over the card.
  'aluminum-blue': { card: 3, highlight: 1.5 },
  // 4.3 and 2.9: three.js bakes the studio room too sharp at medium roughness, so the room it mirrors is too bright.
  'titanium-brushed': { card: 5.5, highlight: 4 },
  // three.js draws frost as dots, and /gpu draws it smooth (decisions.md #80): 3.3 and 4.3.
  'glass-frosted': { card: 5, highlight: 6 },
}

function tooFar({ preset, light, gaps }) {
  const limits = WIDER_LIMITS[preset] ?? LIMITS
  return Object.entries(limits)
    .filter(([box, limit]) => !(gaps[box].mean <= limit))
    .map(([box, limit]) => `${preset}, ${light}: ${box} differs by ${gaps[box].mean.toFixed(2)} levels, more than ${limit}`)
}

const pageHtml = (entry) => `<!doctype html>
<html><head><meta charset="utf-8"><link rel="icon" href="data:,"><title>Munari card stage</title></head>
<body><div id="root"></div><script type="module" src="/@fs/${path.join(import.meta.dirname, entry)}"></script></body></html>`

async function capture(browser, url) {
  const page = await browser.newPage()
  const errors = watchPageErrors(page)
  try {
    await page.setViewport(VIEW)
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(() => Boolean(window.__parityReady), { timeout: 30_000 })
    const png = Buffer.from(await page.screenshot({ clip: CLIP, captureBeyondViewport: false }))
    const boxes = (await page.evaluate(() => window.__parityBoxes())).map((box) => ({ ...box, left: box.left - CLIP.x, top: box.top - CLIP.y }))
    const validation = await page.evaluate(() => window.__parityErrors)
    assert.deepEqual([...errors, ...validation], [], url)
    return { png, boxes }
  } finally {
    await page.close()
  }
}

const [output, ...names] = process.argv.slice(2)
assert.ok(output, 'Pass an output folder')
const { server, baseUrl, browser } = await openLab({
  deviceScaleFactor: SCALE,
  server: { fs: { strict: false } },
  plugins: [servePages('munari-card-stage', Object.fromEntries(Object.entries(RENDERERS).map(([name, entry]) => [`/__card-${name}.html`, pageHtml(entry)])))],
})
try {
  await mkdir(output, { recursive: true })
  const { finishes } = await server.ssrLoadModule(path.resolve(import.meta.dirname, '../../registry/finishes/finishes.ts'))
  const presets = names.length > 0 ? names : Object.keys(finishes)
  const rows = []
  const boxes = {}
  for (const preset of presets)
    for (const light of LIGHTS) {
      const drawn = {}
      for (const renderer of Object.keys(RENDERERS)) {
        drawn[renderer] = await capture(browser, `${baseUrl}/__card-${renderer}.html?rig=${light}&preset=${preset}`)
        await writeFile(path.join(output, `${preset}.${light}.${renderer}.png`), drawn[renderer].png)
      }
      assert.deepEqual(drawn.gpu.boxes, drawn.three.boxes)
      boxes[light] = drawn.three.boxes
      const [three, gpu] = [decodePng(drawn.three.png), decodePng(drawn.gpu.png)]
      const gaps = Object.fromEntries(drawn.three.boxes.map((box) => [box.id, compareCards(three, gpu, box, SCALE)]))
      rows.push({ preset, light, gaps })
    }
  await writeFile(path.join(output, 'cards.json'), JSON.stringify({ browser: await browser.version(), scale: SCALE, boxes, rows }, null, 2) + '\n')
  assert.deepEqual(rows.flatMap(tooFar), [])
} finally {
  await browser.close()
  await server.close()
}

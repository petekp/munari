// probe:capture-copy — does a capture hold the pixels the page paints?
//
// The question it answers: when a scene's first frame differs from the page
// by a level or two, is the difference already in the capture, or does the
// scene add it on the way to the screen (sampling, the 8-bit sRGB round trip)?
// gate:handoff-fidelity compares the page with the scene and cannot say
// which. This reads each capture canvas's own pixels while the Surface is on
// the page, warm, and compares them with a screenshot of the same box.
//
// Each lab scene the gate drives is opened on both engines at device scale 1
// and 2, with the case's media features, the pointer rests on the toggle the
// gate presses, and every painted capture canvas whose element is on the page
// is compared over its box. The gate hovers before it clicks. A native capture
// draws the page itself, :hover included. A snapDOM lift stamps the page's
// :hover chain onto data-hover before the capture (surfacePageSnapshot.ts,
// seedHoverFromPage), so on snapDOM the probe stamps the same chain on each
// capture's copy and waits for the repaint. Any differing pixel
// is reported, with the box's offset from the device grid: a box off the grid
// paints text at a different phase on the page than at the canvas origin, so
// a difference there is placement and not precision.
//
// CSS animations, transitions and videos are stopped where they stand before
// the comparison, so a live capture (genie's sheets) repaints once at that
// pose. What it leaves out: content a script changes (a ticking clock)
// differs whenever it changed after the last capture. A source whose element the page does not
// show, or whose text no longer matches the page's, gets no row. Pixels the capture leaves
// translucent are not compared either: there the page shows what is behind
// the element. Read the evidence PNG (page, capture, differing pixels) before
// trusting a count.
//
// Measured 2026-12-05 (m2, Chrome 159): the postcard's capture equals the
// page on both engines (0 px at device scale 1), so the scene adds the gate's
// level-one differences there. The gallery's genie card, natively captured,
// already holds the gate's residual: 127 px, max delta 1, at scale 1, on the
// lattice of its CSS-scaled photo's resampling filter (platform.md #40).
// At scale 2 with genie's reduced motion and the hover twin (2026-12-08),
// quadrato's snapDOM capture differs by 4 px, one at Δ19: Chrome's raster of
// snapDOM's SVG as an image differs there from the same SVG painted as DOM.
// Its native capture differs by 21 px at Δ1.
//
// Environment:
//   CAPTURE_COPY_ONLY=<re>   run only the rows whose name matches
//   CAPTURE_COPY_OUT=<dir>   where the report and the evidence go

import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { requireChrome } from '../findChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { hoverControl, sceneCases, settleFrames } from '../handoff-fidelity/cases.mjs'
import { sourcePatches } from './sourcePatches.mjs'

const ROOT = path.resolve(import.meta.dirname, '../..')
const ENGINES = ['native', 'snapdom']
const DENSITIES = [1, 2]
const WAIT_MS = 20_000
// Long enough for a hover to be captured and uploaded (cases.mjs HOVER_FRAMES).
const SETTLE_FRAMES = 30
const only = process.env.CAPTURE_COPY_ONLY ? new RegExp(process.env.CAPTURE_COPY_ONLY) : null
const outDir = process.env.CAPTURE_COPY_OUT || path.join(os.tmpdir(), `capture-copy-${Date.now()}`)
mkdirSync(outDir, { recursive: true })

// Page content drawn over a Surface (a sheen, a HUD, a sibling Surface that
// overlaps it) is not in its capture, so each source gets its own screenshot
// that shows only its element: everything else turns invisible for it.
const isolate = (index) => `body [data-capture-copy="${index}"] ~ *, body *:not([data-capture-copy="${index}"], [data-capture-copy="${index}"] *, :has([data-capture-copy="${index}"])) { visibility: hidden !important }`

async function freezeMotion(page) {
  await page.evaluate(() => {
    const style = document.createElement('style')
    style.textContent = '*, *::before, *::after { animation-play-state: paused !important; transition: none !important }'
    document.head.append(style)
    for (const video of document.querySelectorAll('video')) video.pause()
  })
}

async function compareCopies(page, engine) {
  const count = await page.evaluate(() => {
    let index = 0
    for (const body of globalThis.__captureCopies ?? []) {
      // A disposed source has taken its parked copy off the page.
      if (!body.element.isConnected || !body.painted()) continue
      const copyRoot = body.element.querySelector('[data-munari-snapshot] > *') ?? body.element
      if (!copyRoot.className) continue
      const [boxWidth, boxHeight] = body.size()
      // Sibling Surfaces can share a class and a size (the gallery's cards),
      // so the copy's text must match too.
      const original = [...document.getElementsByClassName(String(copyRoot.className).split(' ')[0])].find((candidate) => {
        if (candidate.closest('[data-munari-parked], [data-munari-source-host], [data-capture-copy]') || !candidate.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false
        const box = candidate.getBoundingClientRect()
        return Math.abs(box.width - boxWidth) < 1 && Math.abs(box.height - boxHeight) < 1 && candidate.textContent === copyRoot.textContent
      })
      if (!original) continue
      original.setAttribute('data-capture-copy', String(index))
      body.copyIndex = index++
    }
    return index
  })
  const seeded = engine === 'snapdom' ? await page.evaluate(seedHoverTwins) : []
  if (seeded.length > 0) {
    await settleFrames(page, SETTLE_FRAMES)
    const stale = await page.evaluate((seeded) => seeded.filter(([index, , paints]) =>
      globalThis.__captureCopies.find((body) => body.copyIndex === index).paintCount() === paints), seeded)
    for (const [, hovered] of stale) console.log(`  the capture did not repaint after the hover twin reached ${hovered}`)
  }
  const rows = []
  for (let index = 0; index < count; index++) {
    await page.evaluate((css) => {
      const style = document.createElement('style')
      style.id = 'capture-copy-isolate'
      style.textContent = css
      document.head.append(style)
    }, isolate(index))
    await settleFrames(page, 3)
    const shot = await page.screenshot({ encoding: 'base64' })
    await page.evaluate(() => document.getElementById('capture-copy-isolate')?.remove())
    rows.push(await page.evaluate(compareOne, shot, index))
  }
  return rows
}

function seedHoverTwins() {
  const seeded = []
  for (const root of document.querySelectorAll('[data-capture-copy]')) {
    const matches = root.querySelectorAll(':hover')
    const deepest = matches.length > 0 ? matches[matches.length - 1] : root.matches(':hover') ? root : null
    if (!deepest) continue
    const body = globalThis.__captureCopies.find((candidate) => candidate.copyIndex === Number(root.getAttribute('data-capture-copy')))
    const path = []
    for (let node = deepest; node !== root; node = node.parentElement) path.unshift([...node.parentElement.children].indexOf(node))
    const copyRoot = body.element.querySelector('[data-munari-snapshot] > *') ?? body.element
    let twin = copyRoot
    for (const step of path) twin = twin?.children[step]
    if (!twin || twin.tagName !== deepest.tagName || twin.getAttribute('class') !== deepest.getAttribute('class')) throw new Error(`The capture of ${root.getAttribute('class')} has no copy of its hovered ${deepest.getAttribute('class')}`)
    for (let node = twin; node; node = node.parentElement) {
      node.setAttribute('data-hover', '')
      if (node === copyRoot) break
    }
    seeded.push([body.copyIndex, deepest.getAttribute('class'), body.paintCount()])
  }
  return seeded
}

async function compareOne(shot, index) {
  const body = globalThis.__captureCopies.find((candidate) => candidate.copyIndex === index)
  const element = document.querySelector(`[data-capture-copy="${index}"]`)
  const image = new Image()
  image.src = `data:image/png;base64,${shot}`
  await image.decode()
  const screen = document.createElement('canvas')
  screen.width = image.width
  screen.height = image.height
  const screenContext = screen.getContext('2d', { willReadFrequently: true })
  if (!screenContext) throw new Error('No 2D context to read the screenshot')
  screenContext.drawImage(image, 0, 0)
  const dpr = image.width / innerWidth
  const { canvas } = body
  const rect = element.getBoundingClientRect()
  const left = rect.left * dpr
  const top = rect.top * dpr
  const x = Math.round(left)
  const y = Math.round(top)
  // Rows of the box outside the screenshot (a window dragged above the top
  // edge) have no page pixels to compare.
  const skipX = Math.max(0, -x)
  const skipY = Math.max(0, -y)
  // The store holds the box inside its pad, centred.
  const [boxX, boxY] = body.boxStore()
  const padX = (canvas.width - boxX) / 2
  const padY = (canvas.height - boxY) / 2
  const width = Math.min(boxX, screen.width - x) - skipX
  const height = Math.min(boxY, screen.height - y) - skipY
  const row = {
    label: String(element.className),
    store: [canvas.width, canvas.height],
    rasterScale: body.rasterScale(),
    box: [rect.left, rect.top, rect.width, rect.height],
    offGrid: [left - x, top - y],
  }
  // A store drawn at another density (genie captures at 2 on a scale-1
  // page) holds different pixels by construction; the run at the store's
  // density compares it.
  const [scaleX, scaleY] = row.rasterScale
  if (scaleX !== dpr || scaleY !== dpr) return { ...row, otherDensity: true }
  if (width <= 0 || height <= 0) return row
  const context = canvas.getContext('2d')
  if (!context) throw new Error('A capture canvas has no 2D context')
  const copy = context.getImageData(padX + skipX, padY + skipY, width, height).data
  const seen = screenContext.getImageData(x + skipX, y + skipY, width, height).data
  let pixels = 0
  let maxDelta = 0
  let translucent = 0
  const mask = new ImageData(width, height)
  for (let i = 0; i < width * height; i++) {
    const o = i * 4
    if (copy[o + 3] < 255) translucent++
    // Only where the capture is opaque: elsewhere the page shows what is
    // behind the element, which the capture does not hold.
    const delta = copy[o + 3] < 255 ? 0 : Math.max(Math.abs(copy[o] - seen[o]), Math.abs(copy[o + 1] - seen[o + 1]), Math.abs(copy[o + 2] - seen[o + 2]))
    mask.data[o] = 255
    mask.data[o + 1] = delta ? 0 : 255
    mask.data[o + 2] = delta ? 0 : 255
    mask.data[o + 3] = 255
    if (!delta) continue
    pixels++
    if (delta > maxDelta) maxDelta = delta
  }
  const sheet = document.createElement('canvas')
  sheet.width = width * 3
  sheet.height = height
  const ink = sheet.getContext('2d')
  if (!ink) throw new Error('No 2D context for the evidence image')
  ink.drawImage(screen, x + skipX, y + skipY, width, height, 0, 0, width, height)
  ink.drawImage(canvas, padX + skipX, padY + skipY, width, height, width, 0, width, height)
  ink.putImageData(mask, width * 2, 0)
  return { ...row, compared: [width, height], pixels, maxDelta, translucent, evidence: sheet.toDataURL('image/png').slice('data:image/png;base64,'.length) }
}

const server = await createServer({
  root: path.join(ROOT, 'apps', 'lab'),
  logLevel: 'warn',
  server: { port: 0 },
  plugins: [sourcePatchPlugin('capture-copy', sourcePatches)],
})
await server.listen()
const base = server.resolvedUrls?.local[0]
assert(base, 'Vite did not start')
const report = []
try {
  for (const density of DENSITIES) {
    const browser = await puppeteer.launch({
      executablePath: requireChrome(),
      headless: true,
      defaultViewport: null,
      args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', `--force-device-scale-factor=${density}`,
        '--window-size=800,600', '--hide-scrollbars', ...(process.env.CI ? ['--no-sandbox'] : [])],
    })
    try {
      for (const kase of sceneCases()) {
        for (const engine of ENGINES) {
          const name = `${kase.name} ${engine} dpr${density}`
          if (only && !only.test(name)) continue
          const page = await browser.newPage()
          page.setDefaultTimeout(WAIT_MS)
          try {
            if (kase.media) await page.emulateMediaFeatures(kase.media)
            await page.goto(kase.url(base, engine), { waitUntil: 'load' })
            await kase.ready(page, WAIT_MS)
            const [step] = kase.steps
            if (!step?.control) throw new Error(`${kase.name} names no control for the pointer to rest on`)
            await step.prepare?.(page)
            await hoverControl(page, step.control)
            await freezeMotion(page)
            await settleFrames(page, SETTLE_FRAMES)
            const rows = await compareCopies(page, engine)
            for (const [index, row] of rows.entries()) {
              const { evidence, ...rest } = row
              const entry = { name, ...rest }
              if (evidence && row.pixels > 0) {
                entry.evidence = `${name.replaceAll(/[^a-z0-9]+/gi, '-')}-${index + 1}.png`
                writeFileSync(path.join(outDir, entry.evidence), Buffer.from(evidence, 'base64'))
              }
              report.push(entry)
              const verdict = row.otherDensity ? `captured at density ${row.rasterScale.join('x')}, not compared` : row.pixels === undefined ? 'not compared' : `${row.pixels} px differ (max channel delta ${row.maxDelta})`
              console.log(`${name} ${entry.label}: store ${row.store.join('x')}, box ${row.box.map(v => +v.toFixed(2)).join(',')}, off grid ${row.offGrid.map(v => +v.toFixed(2)).join(',')}: ${verdict}`)
            }
            if (rows.length === 0) console.log(`${name}: no capture on the page`)
          } catch (error) {
            console.log(`${name}: ${error.message}`)
            report.push({ name, error: String(error.message ?? error) })
          } finally {
            await page.close()
          }
        }
      }
    } finally {
      await browser.close()
    }
  }
} finally {
  await server.close()
}
writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2))
console.log(`[capture-copy] report and evidence in ${outDir}`)

// probe:arc-reach — how far past an ideal rounded corner Chrome antialiases.
//
// Draws black rounded boxes, 1 px borders and 2 px outlines on white, at the
// radii the gate's cases use (4, 12 and 28 CSS px) and at quarter-pixel
// offsets, at device scale 1 and 2, and measures with arcReach.ts how far
// from each arc ink appears or goes missing. gate:handoff-fidelity widens its
// corner ramp by the largest reach printed here (decisions.md #92). It reads
// Chrome's page painting only; the scene's own corner masks are not measured.

import puppeteer from 'puppeteer-core'
import { requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { arcReach } from './arcReach.ts'

const RADII = [4, 12, 28]
const OFFSETS = [0, 0.25, 0.5, 0.75]
const SIZE = 64
const CELL = 90
const OUTLINE = { width: 2, offset: 1 }

const kinds = ['fill', 'border', 'outline']
const shapes = []
for (const [k, kind] of kinds.entries()) {
  for (const [r, radius] of RADII.entries()) {
    for (const [o, offset] of OFFSETS.entries()) {
      const index = (k * RADII.length + r) * OFFSETS.length + o
      const left = 10 + (index % 6) * CELL + offset
      const top = 10 + Math.floor(index / 6) * CELL + offset
      shapes.push({ kind, radius, left, top })
    }
  }
}
const styleOf = ({ kind, radius, left, top }) => {
  const base = `position:absolute;left:${left}px;top:${top}px;width:${SIZE}px;height:${SIZE}px;box-sizing:border-box;border-radius:${radius}px;`
  if (kind === 'fill') return base + 'background:#000;'
  if (kind === 'border') return base + 'background:#fff;border:1px solid #000;'
  return base + `background:#fff;outline:${OUTLINE.width}px solid #000;outline-offset:${OUTLINE.offset}px;`
}
const inkShape = ({ kind, radius, left, top }) => {
  if (kind === 'fill') return { left, top, right: left + SIZE, bottom: top + SIZE, radius, ring: 0 }
  if (kind === 'border') return { left, top, right: left + SIZE, bottom: top + SIZE, radius, ring: 1 }
  const grow = OUTLINE.offset + OUTLINE.width
  return { left: left - grow, top: top - grow, right: left + SIZE + grow, bottom: top + SIZE + grow, radius: radius + grow, ring: OUTLINE.width }
}
const html = `<!doctype html><body style="margin:0;background:#fff">${shapes.map((shape) => `<div style="${styleOf(shape)}"></div>`).join('')}</body>`

const results = []
for (const scale of [1, 2]) {
  const browser = await puppeteer.launch({ executablePath: requireChrome(), headless: true, defaultViewport: null,
    args: [...WEBGPU_CHROME_ARGS, `--force-device-scale-factor=${scale}`, '--window-size=800,600', '--hide-scrollbars'] })
  try {
    const page = await browser.newPage()
    await page.setContent(html, { waitUntil: 'load' })
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const shot = await page.screenshot({ encoding: 'base64', type: 'png' })
    const { width, levels } = await page.evaluate(async (data) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) throw new Error('No 2D context to read the screenshot')
      context.drawImage(image, 0, 0)
      const rgba = context.getImageData(0, 0, image.width, image.height).data
      let text = ''
      for (let i = 0; i < rgba.length; i += 4) text += String.fromCharCode(rgba[i])
      return { width: image.width, levels: btoa(text) }
    }, shot)
    const red = Buffer.from(levels, 'base64')
    const value = (x, y) => red[y * width + x]
    for (const kind of kinds) {
      const measured = arcReach(value, shapes.filter((shape) => shape.kind === kind).map(inkShape), scale)
      results.push({ scale, kind, ...measured })
      console.log(`[arc-reach] DPR ${scale} ${kind}: ink ${measured.outward.toFixed(3)} device px past the edge, missing ink ${measured.inward.toFixed(3)} px inside it, ${measured.pixels} corner px`)
    }
  } finally {
    await browser.close()
  }
}
const reach = Math.max(...results.flatMap((result) => [result.outward, result.inward]))
console.log(`[arc-reach] largest reach: ${reach.toFixed(3)} device px`)

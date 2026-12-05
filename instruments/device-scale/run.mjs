// Device-scale rounding probe — where Chrome paints a box and a canvas that
// start between device pixels, at a real device scale and at Puppeteer's
// emulated one.
//
// The law it measures (platform.md #39): a real device scale rounds a box's
// edge to the nearest device pixel, a half rounding up; page.setViewport's
// emulated scale rounds on CSS pixels instead. A gate that checks device-row
// placement under emulation measures the emulation. Found 2026-12-05 when
// gate:gpu-flight-handoff passed a snap that drew its card one device row
// above where a real scale-2 display paints it.
//
// Prints one JSON object: for each mode and offset, the first device row a
// black box and a black-filled canvas cover. No assertions; this is a probe.
import puppeteer from 'puppeteer-core'
import { findChrome } from '../findChrome.mjs'

const OFFSETS = [40.25, 40.5, 40.75, 78.25, 78.5, 78.75]
const MODES = [
  { name: 'real 2x', args: ['--force-device-scale-factor=2'], viewport: null },
  { name: 'emulated 2x', args: [], viewport: { width: 400, height: 300, deviceScaleFactor: 2 } },
  { name: 'real 1x', args: [], viewport: { width: 400, height: 300, deviceScaleFactor: 1 } },
]

const html = (top) => `<body style="margin:0;background:#fff">
<div style="position:absolute;left:10px;top:${top}px;width:40px;height:50px;background:#000"></div>
<canvas width="80" height="100" style="position:absolute;left:100px;top:${top}px;width:40px;height:50px"></canvas>
<script>document.querySelector('canvas').getContext('2d').fillRect(0, 0, 80, 100)</script></body>`

function firstDarkRow(png, cssX) {
  return (async () => {
    const image = new Image()
    image.src = `data:image/png;base64,${png}`
    await image.decode()
    const canvas = new OffscreenCanvas(image.width, image.height)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(image, 0, 0)
    const { data } = ctx.getImageData(0, 0, image.width, image.height)
    const x = Math.round(cssX * devicePixelRatio)
    for (let y = 0; y < image.height; y++) if (data[(y * image.width + x) * 4] < 128) return y
    return null
  })()
}

const executablePath = findChrome()
if (!executablePath) throw new Error('device-scale probe: Chrome executable is required (set CHROME_PATH)')
const rows = {}
for (const mode of MODES) {
  const browser = await puppeteer.launch({ executablePath, headless: 'new', args: ['--window-size=400,300', ...mode.args], defaultViewport: mode.viewport })
  try {
    const page = await browser.newPage()
    if (mode.viewport) await page.setViewport(mode.viewport)
    for (const top of OFFSETS) {
      await page.setContent(html(top))
      const png = await page.screenshot({ encoding: 'base64' })
      rows[`${mode.name} @ ${top}`] = {
        dpr: await page.evaluate(() => devicePixelRatio),
        box: await page.evaluate(firstDarkRow, png, 30),
        canvas: await page.evaluate(firstDarkRow, png, 120),
      }
    }
  } finally {
    await browser.close()
  }
}
console.log(JSON.stringify(rows, null, 1))

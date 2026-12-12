// Layer phase probe — where Chrome paints an element's content when the
// element is composited at a position between device pixels.
//
// The law it measures (platform.md #51): Chrome gives a composited element a
// paint offset translation rounded to the nearest device pixel. For some
// styles it carries the fraction it rounded away into the content, so the
// content paints where it would without the layer. For others it drops the
// fraction, so the content paints at the rounded device pixel
// (paint_property_tree_builder.cc, UpdateForPaintOffsetTranslation and
// CanPropagateSubpixelAccumulation). A copy laid out at the element's layout
// phase then draws the content a fraction of a device pixel from where the
// page does. Found 2026-12-12: a form with will-change: transform at a
// quarter CSS px drew its input text one device pixel apart from its copy at
// DPR 2 (gate:handoff-fidelity, 2,870 px).
//
// For each device scale and each style, a specimen (a bordered box with a
// paragraph and an input) is placed a fraction of a device pixel off the
// grid on both axes, and its pixels are compared with plain specimens at
// every quarter device pixel. A nested pair puts a plain specimen inside a
// layered ancestor, both off the grid. Prints, for each specimen, the plain
// offset whose pixels it matches exactly, and the differing pixels at each.
// Asserts nothing; this is a probe.
import { launchChrome, requireChrome } from '../findChrome.mjs'

const SCALES = (process.env.LAYER_PHASE_SCALES ?? '1,2').split(',').map(Number)
const PHASES = [0, 0.25, 0.5, 0.75]
const REFERENCES = [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75]
const STYLES = {
  'will-change: transform': 'will-change: transform',
  'will-change: translate': 'will-change: translate',
  'will-change: scale': 'will-change: scale',
  'will-change: rotate': 'will-change: rotate',
  'will-change: opacity': 'will-change: opacity',
  'transform: translateZ(0)': 'transform: translateZ(0)',
  'translate: 0px': 'translate: 0px',
  'backface-visibility: hidden': 'backface-visibility: hidden',
  'contain: paint': 'contain: paint',
  'contain: layout style': 'contain: layout style',
  'content-visibility: auto': 'content-visibility: auto',
}
// A layered ancestor at the first phase, a plain specimen inside it at the second.
const NESTED = [[0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75]]
const CELL = [260, 84]
const SPECIMEN = [200, 64]

function specimens(dpr) {
  const list = []
  const add = (name, phase, style, nested) => list.push({ name, phase, style, nested })
  for (const g of REFERENCES) add(`plain +${g}`, g, '', null)
  for (const [label, style] of Object.entries(STYLES)) for (const f of PHASES) add(`${label} +${f}`, f, style, null)
  for (const [outer, inner] of NESTED) add(`will-change: transform ancestor +${outer}, plain child +${inner}`, outer, 'will-change: transform', inner)
  return list.map((s, i) => ({ ...s, x: 20 + (i % 4) * CELL[0], y: 20 + Math.floor(i / 4) * CELL[1], dpr }))
}

const html = (list) => `<!doctype html><body style="margin:0;background:#e9e6df">
<style>
  .s { position: absolute; box-sizing: border-box; width: ${SPECIMEN[0]}px; height: ${SPECIMEN[1]}px; background: #fff; border: 1px solid #333; padding: 4px 6px; font: 13px/1.3 Helvetica, Arial, sans-serif; color: #121416; }
  .s p { margin: 0 0 4px; }
  .s input { font: 13px Helvetica, Arial, sans-serif; width: 150px; border: 1px solid #999; padding: 2px 4px; background: #fffdf5; }
  .a { position: absolute; width: ${SPECIMEN[0] + 4}px; height: ${SPECIMEN[1] + 4}px; }
  .a .s { left: 0; top: 0; }
</style>
${list.map(s => {
  const at = (v, f) => `${v + f / s.dpr}px`
  const body = '<p>Hamburgefonstiv 0123 ag</p><input value="Input text, ag 0.25">'
  if (s.nested !== null) return `<div class="a" style="left:${at(s.x, s.phase)};top:${at(s.y, s.phase)};${s.style}"><div class="s" style="left:${s.nested / s.dpr}px;top:${s.nested / s.dpr}px">${body}</div></div>`
  return `<div class="s" style="left:${at(s.x, s.phase)};top:${at(s.y, s.phase)};${s.style}">${body}</div>`
}).join('')}
</body>`

async function compareAll(png, list, cell) {
  const image = new Image()
  image.src = `data:image/png;base64,${png}`
  await image.decode()
  const canvas = new OffscreenCanvas(image.width, image.height)
  const ctx = canvas.getContext('2d')
  ctx.drawImage(image, 0, 0)
  const dpr = devicePixelRatio
  const [w, h] = [Math.ceil(cell[0] * dpr) + 8, Math.ceil(cell[1] * dpr) + 8]
  const crop = (s) => ctx.getImageData(Math.round(s.x * dpr) - 2, Math.round(s.y * dpr) - 2, w, h).data
  const refs = list.filter(s => s.style === '' && s.nested === null).map(s => [s.phase, crop(s)])
  const rows = {}
  for (const s of list) {
    if (s.style === '' && s.nested === null) continue
    const mine = crop(s)
    const diffs = {}
    for (const [g, ref] of refs) {
      let n = 0
      for (let i = 0; i < mine.length; i += 4) if (mine[i] !== ref[i] || mine[i + 1] !== ref[i + 1] || mine[i + 2] !== ref[i + 2]) n++
      diffs[g] = n
    }
    const matches = Object.entries(diffs).filter(([, n]) => n === 0).map(([g]) => Number(g))
    rows[s.name] = { matches, diffs }
  }
  return rows
}

const out = {}
for (const scale of SCALES) {
  const browser = await launchChrome({
    executablePath: requireChrome(), headless: true, defaultViewport: null,
    args: [`--force-device-scale-factor=${scale}`, '--window-size=1100,1400', '--hide-scrollbars', ...(process.env.CI ? ['--no-sandbox'] : [])],
  })
  try {
    const page = await browser.newPage()
    const list = specimens(scale)
    await page.setContent(html(list))
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
    const dpr = await page.evaluate(() => devicePixelRatio)
    const png = await page.screenshot({ encoding: 'base64' })
    out[`dpr${dpr}`] = await page.evaluate(compareAll, png, list, SPECIMEN)
  } finally {
    await browser.close()
  }
}
for (const [scale, rows] of Object.entries(out)) {
  console.log(scale)
  for (const [name, { matches, diffs }] of Object.entries(rows)) {
    console.log(`  ${name}: matches plain at ${matches.length ? matches.map(g => '+' + g).join(', ') : 'none'}  (${Object.entries(diffs).map(([g, n]) => `+${g}:${n}`).join(' ')})`)
  }
}

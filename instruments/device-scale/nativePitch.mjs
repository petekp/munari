// Native pitch probe — where Chrome's native replay (`drawElementImage`)
// lands an element in its canvas's store, for whole and fractional CSS boxes
// at real device scales.
//
// Each canvas is laid out the way a capture canvas is (domTextureSource.ts):
// fixed CSS size, a frame filling it, the specimen inside the frame, drawn
// with `drawElementImage(frame, 0, 0)` under the identity transform. For each
// device scale and box it cuts these canvases:
//   box       CSS size = the box, store = round(box × scale)
//   whole     CSS size = round(box), store = round(round(box) × scale): the
//             capture canvas's own rounding of its box (only fractional boxes)
//   exact     CSS size = store ÷ scale, the same store: the control, where
//             every candidate law says the pitch is the scale
//   held×k    CSS size = the box, store = round(box × scale × k), k 0.9 and
//             1.1: a store the density band holds (decisions.md #15)
//   store±1   CSS size = the box, one texel more or fewer than the box cut
//   box+Ndp   the box cut, its canvas N device px off the pixel grid
//   padded    the box cut grown by PAD_TEXELS on each side, the CSS size by
//             the pad at the store's own pitch, and the frame padded by it
//   parked    padded, its canvas drawn back by the pad, so the box's corner
//             is on the grid: where a capture canvas parks (parking.ts)
//   capture   the box cut grown by PAD_TEXELS on each side and padded by as
//             many device px, as a capture canvas pads a store cut at the
//             device scale (capturePlacement.ts); `capture parked` draws it
//             back by the pad
//   held×k parked  a held store grown by PAD_TEXELS, padded at its own
//             pitch, as a capture canvas pads it, and drawn back by the pad
//
// Two specimens:
//   ramp   two triangle gradients, red across and green down, period 8 CSS
//          px. A gradient is evaluated at each texel centre and never snapped
//          to the pixel grid, so inverting it gives the CSS coordinate each
//          texel shows; a line fitted through those gives the replay's pitch
//          (texels per CSS px) and origin on each axis, to about 0.001 texel.
//   text   a bordered box with two lines of text and 1 px bars, compared
//          with the same box painted on the page: the pixels more than 24
//          levels apart. This is what a viewer sees.
// For every canvas it prints the device pixels the canvas's edges snap to
// (round(corner) to round(corner + CSS size × scale)), the fitted pitch and
// origin, where the box's far edge lands, and where each candidate law puts
// it:
//   scale       pitch = the device scale
//   store/css   pitch = store ÷ CSS size (the replay fills the store)
// Asserts nothing; this is a probe (platform.md #55).
//
//   NATIVE_PITCH_SCALES      device scales, default 1,1.25,1.75,2
//   NATIVE_PITCH_TRANSFORMS  CSS transforms, separated by `;`, each applied
//                            to every canvas about its corner, default none:
//                            the native route rides a capture canvas under
//                            the Surface's projection (nativeRoute.ts)
//   NATIVE_PITCH_JSON    a path: also write every measurement there as JSON
import { writeFileSync } from 'node:fs'
import { launchChrome, requireChrome } from '../findChrome.mjs'

const SCALES = (process.env.NATIVE_PITCH_SCALES ?? '1,1.25,1.75,2').split(',').map(Number)
const TRANSFORMS = (process.env.NATIVE_PITCH_TRANSFORMS ?? 'none').split(';').map((t) => t.trim())
// Whole boxes, a whole box whose store is a rounding tie at device scales
// 1.25 and 1.75 (110 × 1.25 = 137.5, 62 × 1.75 = 108.5), and fractional boxes
// whose store is a tie at device scale 1 (.5) or 2 (.25, .75).
const BOXES = [[111, 61], [112, 60], [333, 61], [110, 62], [111.25, 61.25], [111.5, 61.5], [111.75, 61.75]]
const HELD = [0.9, 1.1]
// Device px the canvas sits off the grid, on both axes.
const OFFSETS = [0.25, 0.5, 0.75]
const PAD_TEXELS = 4
const CHANNEL_DELTA = 24
const BAR_STEP = 5
const RAMP_PERIOD = 8
// CSS px between cells and rows: past the widest and tallest canvas, and
// multiples of 4, so every cell starts on a whole device pixel at device
// scales 1, 1.25, 1.75 and 2.
const COLUMN = 348
const ROW = 76
const ORIGIN = 8

const bars = (w) => {
  const xs = []
  for (let x = 6; x <= w - 8; x += BAR_STEP) xs.push(x)
  return xs
}

const specimen = (kind, w, h) => kind === 'ramp'
  ? `<div class="r" style="width:${w}px;height:${h}px"></div>`
  : `<div class="s" style="width:${w}px;height:${h}px"><p>Pitch 0123 quick fox</p><p>WMIl| 4567 89</p>${bars(w).map((x) => `<i style="left:${x}px"></i>`).join('')}</div>`

/** Every cell, one row per box and specimen. */
function layout(scale) {
  const items = []
  let row = 0
  for (const [w, h] of BOXES) {
    const fractional = !Number.isInteger(w) || !Number.isInteger(h)
    const cutFor = (cw, ch, d) => [Math.round(cw * d), Math.round(ch * d)]
    const [sx, sy] = cutFor(w, h, scale)
    // The capture canvas's pad: PAD_TEXELS of store on each side, and the CSS
    // padding that lands the box on them at the store's own pitch (padTexels).
    const padded = ([bx, by], pad = [(PAD_TEXELS * w) / bx, (PAD_TEXELS * h) / by]) =>
      ({ kind: 'padded', store: [bx + 2 * PAD_TEXELS, by + 2 * PAD_TEXELS], css: [w + 2 * pad[0], h + 2 * pad[1]], pad })
    const devicePad = [PAD_TEXELS / scale, PAD_TEXELS / scale]
    const rows = [
      ['ramp', [
        { kind: 'page' },
        { kind: 'box', store: [sx, sy], css: [w, h] },
        ...(fractional ? [{ kind: 'whole', store: cutFor(Math.round(w), Math.round(h), scale), css: [Math.round(w), Math.round(h)] }] : []),
        { kind: 'exact', store: [sx, sy], css: [sx / scale, sy / scale] },
        ...HELD.map((k) => ({ kind: `held×${k}`, store: cutFor(w, h, scale * k), css: [w, h] })),
      ]],
      ['ramp', [
        { kind: 'store+1', store: [sx + 1, sy + 1], css: [w, h] },
        { kind: 'store-1', store: [sx - 1, sy - 1], css: [w, h] },
        ...OFFSETS.map((offset) => ({ kind: `box+${offset}dp`, store: [sx, sy], css: [w, h], offset })),
        padded([sx, sy]),
      ]],
      ['text', [
        { kind: 'page' },
        { kind: 'box', store: [sx, sy], css: [w, h] },
        ...(fractional ? [{ kind: 'whole', store: cutFor(Math.round(w), Math.round(h), scale), css: [Math.round(w), Math.round(h)] }] : []),
        { kind: 'exact', store: [sx, sy], css: [sx / scale, sy / scale] },
        // In the text row's spare cell, which keeps the page inside the window.
        { ...padded([sx, sy]), kind: 'parked', specimen: 'ramp', parked: true },
      ]],
      ['ramp', [
        { ...padded([sx, sy], devicePad), kind: 'capture' },
        { ...padded([sx, sy], devicePad), kind: 'capture parked', parked: true },
        ...HELD.map((k) => ({ ...padded(cutFor(w, h, scale * k)), kind: `held×${k} parked`, parked: true })),
      ]],
    ]
    for (const [specimenKind, cells] of rows) {
      const top = ORIGIN + row++ * ROW
      cells.forEach((cell, column) => {
        const shift = cell.parked ? [-cell.pad[0], -cell.pad[1]] : [(cell.offset ?? 0) / scale, (cell.offset ?? 0) / scale]
        const left = ORIGIN + column * COLUMN + shift[0]
        items.push({ ...cell, specimen: cell.specimen ?? specimenKind, box: [w, h], left, top: top + shift[1], corner: [left * scale, (top + shift[1]) * scale] })
      })
    }
  }
  return items
}

const html = (items, transform) => `<!doctype html><style>
  html,body{margin:0;background:#fff}
  .s{box-sizing:border-box;position:relative;border:1px solid #222;background:#fff;padding:3px 5px;font:13px/16px Helvetica,Arial,sans-serif;color:#111;overflow:hidden}
  .s p{margin:0}
  .s i{position:absolute;bottom:4px;width:1px;height:14px;background:#000}
  .r{background:repeating-linear-gradient(90deg,#000 0px,#f00 ${RAMP_PERIOD / 2}px,#000 ${RAMP_PERIOD}px),repeating-linear-gradient(180deg,#000 0px,#0f0 ${RAMP_PERIOD / 2}px,#000 ${RAMP_PERIOD}px);background-blend-mode:lighten}
  .f{display:flow-root;box-sizing:border-box;height:100%}
</style><body>${items.map((item, i) => item.kind === 'page'
    ? `<div data-i="${i}" style="position:absolute;left:${item.left}px;top:${item.top}px">${specimen(item.specimen, ...item.box)}</div>`
    : `<canvas data-i="${i}" width="${item.store[0]}" height="${item.store[1]}" style="position:absolute;left:${item.left}px;top:${item.top}px;width:${item.css[0]}px;height:${item.css[1]}px;transform:${transform};transform-origin:0 0"><div class="f"${item.pad ? ` style="padding:${item.pad[1]}px ${item.pad[0]}px"` : ''}>${specimen(item.specimen, ...item.box)}</div></canvas>`).join('')}</body>`

// Runs in the page, before the two functions below: pixels go back as
// base64, since a device scale 2 page's pixels as a JSON array are too large
// for one protocol message.
function definePixelEncoding() {
  globalThis.base64 = (bytes) => {
    let text = ''
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(text)
  }
}

// Runs in the page: replays each canvas's frame once and returns its pixels.
async function replayAll() {
  const canvases = [...document.querySelectorAll('canvas[data-i]')]
  await Promise.all(canvases.map((canvas) => new Promise((resolve) => {
    canvas.setAttribute('content', 'drawable')
    canvas.layoutSubtree = true
    canvas.firstElementChild.setAttribute('drawable', '')
    canvas.onpaint = () => {
      const ctx = canvas.getContext('2d')
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawElementImage(canvas.firstElementChild, 0, 0)
      canvas.onpaint = null
      requestAnimationFrame(() => requestAnimationFrame(resolve))
    }
    canvas.requestPaint()
  })))
  return canvases.map((canvas) => ({
    i: Number(canvas.dataset.i), w: canvas.width, h: canvas.height,
    px: globalThis.base64(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data),
  }))
}

// Runs in the page: crops each page specimen out of a screenshot at its device-pixel box.
async function cropPage(png, scale) {
  const image = new Image()
  image.src = `data:image/png;base64,${png}`
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const ctx = canvas.getContext('2d')
  ctx.drawImage(image, 0, 0)
  return [...document.querySelectorAll('div[data-i]')].map((holder) => {
    const rect = holder.firstElementChild.getBoundingClientRect()
    const [x, y] = [rect.left, rect.top].map((v) => Math.round(v * scale))
    const w = Math.round((rect.left + rect.width) * scale) - x
    const h = Math.round((rect.top + rect.height) * scale) - y
    return { i: Number(holder.dataset.i), w, h, px: globalThis.base64(ctx.getImageData(x, y, w, h).data) }
  })
}

// ── the ramp fit ─────────────────────────────────────────────────────────

/**
 * The replay's pitch and origin on one axis: each texel's channel value,
 * averaged across the middle half of the other axis, inverted through the
 * triangle wave to the CSS coordinate it shows, then a least-squares line of
 * texel centre against that coordinate. `guess` (texels per CSS px) picks the
 * wave's rising or falling half; texels within 0.6 CSS px of a peak or a
 * trough, where the wave folds, are left out.
 */
function rampFit({ w, h, px }, axis, guess, start) {
  const along = axis === 'x' ? w : h
  const across = axis === 'x' ? h : w
  const channel = axis === 'x' ? 0 : 1
  const a0 = Math.floor(across * 0.25), a1 = Math.ceil(across * 0.75)
  const ts = [], cs = []
  // The last texel or two can be partly outside the box; leave them out.
  for (let t = Math.ceil(start) + 1; t < along - 2 - Math.ceil(start); t++) {
    let sum = 0
    for (let a = a0; a < a1; a++) {
      const [x, y] = axis === 'x' ? [t, a] : [a, t]
      sum += px[(y * w + x) * 4 + channel]
    }
    const v = sum / (a1 - a0) / 255
    if (v < 0.08 || v > 0.92) continue
    const c0 = (t + 0.5 - start) / guess
    const m0 = ((c0 % RAMP_PERIOD) + RAMP_PERIOD) % RAMP_PERIOD
    const base = c0 - m0
    const half = RAMP_PERIOD / 2
    let c
    if (m0 > 0.6 && m0 < half - 0.6) c = base + half * v
    else if (m0 > half + 0.6 && m0 < RAMP_PERIOD - 0.6) c = base + RAMP_PERIOD - half * v
    else continue
    ts.push(t + 0.5)
    cs.push(c)
  }
  // texel = origin + pitch × css
  const n = cs.length
  const mc = cs.reduce((p, q) => p + q, 0) / n, mt = ts.reduce((p, q) => p + q, 0) / n
  let sct = 0, scc = 0
  for (let i = 0; i < n; i++) { sct += (cs[i] - mc) * (ts[i] - mt); scc += (cs[i] - mc) ** 2 }
  const pitch = sct / scc
  const origin = mt - pitch * mc
  const residuals = ts.map((t, i) => t - (origin + pitch * cs[i]))
  const sd = Math.sqrt(residuals.reduce((p, r) => p + r * r, 0) / (n - 2))
  return { pitch, origin, pitchError: sd / Math.sqrt(scc), residualSd: sd, samples: n }
}

function differing(a, b) {
  const w = Math.min(a.w, b.w), h = Math.min(a.h, b.h)
  let count = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * a.w + x) * 4, j = (y * b.w + x) * 4
      if (Math.max(Math.abs(a.px[i] - b.px[j]), Math.abs(a.px[i + 1] - b.px[j + 1]), Math.abs(a.px[i + 2] - b.px[j + 2])) > CHANNEL_DELTA) count++
    }
  }
  return { count, compared: `${w}x${h}`, sizes: a.w === b.w && a.h === b.h ? 'same' : `${a.w}x${a.h} against ${b.w}x${b.h}` }
}

const fmt = (v, d = 4) => (v >= 0 ? ' ' : '') + v.toFixed(d)
const results = []

for (const scale of SCALES) {
  const items = layout(scale)
  const columns = Math.max(...items.map((item) => item.left)) + COLUMN
  const rows = Math.max(...items.map((item) => item.top)) + ROW
  const browser = await launchChrome({
    executablePath: requireChrome(), headless: true, defaultViewport: null,
    args: ['--enable-features=CanvasDrawElement', `--force-device-scale-factor=${scale}`, `--window-size=${columns + ORIGIN},${rows + 120}`, '--hide-scrollbars'],
  })
  try {
    for (const transform of TRANSFORMS) {
      const page = await browser.newPage()
      await page.setContent(html(items, transform))
      await page.evaluate(() => document.fonts.ready)
      const dpr = await page.evaluate(() => devicePixelRatio)
      if (dpr !== scale) throw new Error(`native-pitch: asked for device scale ${scale}, the page has ${dpr}`)
      const viewport = await page.evaluate(() => [innerWidth, innerHeight])
      if (viewport[0] < columns || viewport[1] < rows) throw new Error(`native-pitch: the viewport is ${viewport.join(' × ')} CSS px, the cells need ${columns} × ${rows}`)
      const version = await browser.version()
      await page.evaluate(definePixelEncoding)
      const replays = await page.evaluate(replayAll)
      const pages = await page.evaluate(cropPage, await page.screenshot({ encoding: 'base64' }), scale)
      const pixels = new Map([...replays, ...pages].map((entry) => [entry.i, { ...entry, px: Buffer.from(entry.px, 'base64') }]))
      console.log(`\ndevice scale ${scale}, transform ${transform} (${version})`)
      const indexed = items.map((item, i) => ({ ...item, i }))
      for (const [w, h] of BOXES) {
        const of = (specimenKind) => indexed.filter((item) => item.box[0] === w && item.box[1] === h && item.specimen === specimenKind)
        const textPage = pixels.get(of('text').find((cell) => cell.kind === 'page').i)
        console.log(`  box ${w} × ${h} CSS px (${(w * scale).toFixed(3)} × ${(h * scale).toFixed(3)} device px)`)
        for (const cell of of('ramp')) {
          const px = pixels.get(cell.i)
          const css = cell.css ?? cell.box
          const store = cell.store ?? [px.w, px.h]
          const text = of('text').find((t) => t.kind === cell.kind)
          const diff = text && cell.kind !== 'page' ? differing(pixels.get(text.i), textPage) : null
          const snapped = [0, 1].map((k) => Math.round(cell.corner[k] + css[k] * scale) - Math.round(cell.corner[k]))
          const row = { scale, transform, box: [w, h], kind: cell.kind, css, store, pad: cell.pad ?? [0, 0], corner: cell.corner, snapped, chrome: version, text: diff }
          console.log(`    ${cell.kind.padEnd(8)} css ${css.map((v) => +v.toFixed(4)).join(' × ')}, store ${store.join(' × ')}, snaps to ${snapped.join(' × ')}${diff ? `, text off the page: ${diff.count} px (${diff.sizes === 'same' ? diff.compared : `${diff.compared} of ${diff.sizes}`})` : ''}`)
          for (const [axis, k] of [['x', 0], ['y', 1]]) {
            const pitchGuess = cell.kind === 'page' ? scale : store[k] / css[k]
            const fit = rampFit(px, axis, pitchGuess, cell.pad ? cell.pad[k] * pitchGuess : 0)
            // Where the specimen's far edge lands, in store texels.
            const far = fit.origin + fit.pitch * cell.box[k]
            const reach = (cell.pad?.[k] ?? 0) + cell.box[k]
            const laws = { scale: scale * reach, 'store/css': (store[k] / css[k]) * reach }
            row[axis] = { ...fit, far, laws }
            console.log(`      ${axis}: pitch ${fit.pitch.toFixed(5)} ± ${fit.pitchError.toFixed(5)}, origin ${fmt(fit.origin)}, far edge ${far.toFixed(3)} | scale ${laws.scale.toFixed(3)} (${fmt(far - laws.scale, 3)}), store/css ${laws['store/css'].toFixed(3)} (${fmt(far - laws['store/css'], 3)}) | residual sd ${fit.residualSd.toFixed(3)}, n ${fit.samples}`)
          }
          results.push(row)
        }
      }
      await page.close()
    }
  } finally {
    await browser.close()
  }
}

if (process.env.NATIVE_PITCH_JSON) writeFileSync(process.env.NATIVE_PITCH_JSON, JSON.stringify(results, null, 1))

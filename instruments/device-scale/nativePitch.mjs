// Native pitch probe — the store texels per CSS px at which Chrome replays an
// element into a canvas at a real fractional device scale.
//
// What it measures (platform.md #55): for whole boxes, a replay lands at the
// device scale when the canvas store is the canvas's device-pixel size, and
// fills the store at store ÷ CSS size otherwise. Found 2026-12-20: at device
// scale 1.75 a 111 px box cut a 194 px store, store ÷ box 1.7477, and its
// replay matched the page pixel for pixel, at 1.75. A 111.5 px box at
// device scale 1 instead filled its store (`gate:gpu`), so a capture's
// placement keeps store ÷ box (decisions.md #15) until a law fits both.
//
// For each device scale, each specimen (a bordered box with two lines of
// text and a row of 1 px bars, one every 5 CSS px) is painted on the page at
// a whole device pixel and replayed by `drawElementImage` into canvases cut
// at round(box × density):
//   box      CSS size = the box, so store ÷ CSS size is the replay ratio
//   exact    CSS size = store ÷ density, so the ratio is the density itself
//   +0.13%, +0.5%, +1%   CSS size that much larger than the box
// at the device scale, and the box and exact canvases at densities 1.5 and 2.
// Prints the pixels of each canvas that differ from the page by more than 24
// levels (device-scale canvases only), a least-squares fit of bar centre
// against CSS x for the page and the box canvas, and the last two bar centres
// of each off-scale pair. Asserts nothing; this is a probe.
//
//   NATIVE_PITCH_SCALES  device scales, default 1.25,1.75
import { launchChrome, requireChrome } from '../findChrome.mjs'

const SCALES = (process.env.NATIVE_PITCH_SCALES ?? '1.25,1.75').split(',').map(Number)
const BOXES = [[111, 61], [112, 60], [333, 61]]
const LARGER = { '+0.13%': 1.0013, '+0.5%': 1.005, '+1%': 1.01 }
const OFF_SCALE = [1.5, 2]
const CHANNEL_DELTA = 24
const BAR_STEP = 5
// CSS px between specimens and between rows: past the widest and tallest
// box, and multiples of 4, so every specimen starts on a whole device pixel
// at device scales 1.25 and 1.75.
const COLUMN = 360
const ROW = 92

const bars = (w) => {
  const xs = []
  for (let x = 6; x <= w - 8; x += BAR_STEP) xs.push(x)
  return xs
}

const specimen = (w, h) =>
  `<div class="s" style="width:${w}px;height:${h}px"><p>Pitch 0123 quick fox</p><p>WMIl| 4567 89</p>${bars(w).map((x) => `<i style="left:${x}px"></i>`).join('')}</div>`

/** Every specimen and canvas, one row per box. */
function layout(scale) {
  const items = []
  BOXES.forEach(([w, h], row) => {
    const top = 8 + row * ROW
    const store = (d) => [Math.round(w * d), Math.round(h * d)]
    const [sx, sy] = store(scale)
    const cells = [
      { kind: 'page', box: [w, h] },
      { kind: 'box', box: [w, h], store: [sx, sy], css: [w, h] },
      { kind: 'exact', box: [w, h], store: [sx, sy], css: [sx / scale, sy / scale] },
      ...Object.entries(LARGER).map(([kind, k]) => ({ kind, box: [w, h], store: [sx, sy], css: [w * k, h * k] })),
      ...OFF_SCALE.flatMap((d) => {
        const [dx, dy] = store(d)
        return [
          { kind: `box@${d}`, density: d, box: [w, h], store: [dx, dy], css: [w, h] },
          { kind: `exact@${d}`, density: d, box: [w, h], store: [dx, dy], css: [dx / d, dy / d] },
        ]
      }),
    ]
    cells.forEach((cell, column) => items.push({ ...cell, left: 8 + column * COLUMN, top }))
  })
  return items
}

const html = (items) => `<!doctype html><style>
  html,body{margin:0;background:#fff}
  .s{box-sizing:border-box;position:relative;border:1px solid #222;background:#fff;padding:3px 5px;font:13px/16px Helvetica,Arial,sans-serif;color:#111;overflow:hidden}
  .s p{margin:0}
  .s i{position:absolute;bottom:4px;width:1px;height:14px;background:#000}
</style><body>${items.map((item, i) => item.kind === 'page'
    ? `<div data-i="${i}" style="position:absolute;left:${item.left}px;top:${item.top}px">${specimen(...item.box)}</div>`
    : `<canvas data-i="${i}" width="${item.store[0]}" height="${item.store[1]}" style="position:absolute;left:${item.left}px;top:${item.top}px;width:${item.css[0]}px;height:${item.css[1]}px">${specimen(...item.box)}</canvas>`).join('')}</body>`

// Runs in the page: replays each canvas's specimen once and returns its pixels.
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
    px: Array.from(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data),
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
    const [x, y, w, h] = [rect.left, rect.top, rect.width, rect.height].map((v) => Math.round(v * scale))
    return { i: Number(holder.dataset.i), w, h, px: Array.from(ctx.getImageData(x, y, w, h).data) }
  })
}

/**
 * Intensity-weighted centre of each bar, in store texels: the dark mass of
 * the rows the bars alone cross, within 2 CSS px either side of where the
 * bar stands at `density`.
 */
function barCentres({ w, px }, density, boxWidth, boxHeight) {
  const y0 = Math.round((boxHeight - 15) * density), y1 = Math.round((boxHeight - 9) * density)
  const dark = []
  for (let x = 0; x < w; x++) {
    let sum = 0
    for (let y = y0; y < y1; y++) sum += 255 - px[(y * w + x) * 4 + 1]
    dark.push(sum / (y1 - y0))
  }
  return bars(boxWidth).map((bar) => {
    let mass = 0, moment = 0
    for (let x = Math.max(0, Math.floor((bar - 2) * density)); x < Math.min(w, Math.ceil((bar + 3) * density)); x++) {
      mass += dark[x]
      moment += dark[x] * (x + 0.5)
    }
    return moment / mass
  })
}

function fit(xs, ys) {
  const n = xs.length
  const mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n
  let sxy = 0, sxx = 0
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2 }
  const slope = sxy / sxx
  const residuals = ys.map((y, i) => y - (my + slope * (xs[i] - mx)))
  const standardError = Math.sqrt(residuals.reduce((a, r) => a + r * r, 0) / (n - 2) / sxx)
  return { slope: +slope.toFixed(5), standardError: +standardError.toFixed(5) }
}

function differing(a, b) {
  if (a.w !== b.w || a.h !== b.h) return `size ${a.w}x${a.h} against ${b.w}x${b.h}`
  let count = 0
  for (let i = 0; i < a.px.length; i += 4) {
    if (Math.max(Math.abs(a.px[i] - b.px[i]), Math.abs(a.px[i + 1] - b.px[i + 1]), Math.abs(a.px[i + 2] - b.px[i + 2])) > CHANNEL_DELTA) count++
  }
  return count
}

for (const scale of SCALES) {
  const items = layout(scale)
  const width = Math.ceil(8 + COLUMN * (items.filter((item) => item.top === 8).length) + 8)
  const height = 8 + ROW * BOXES.length + 120
  const browser = await launchChrome({
    executablePath: requireChrome(), headless: true, defaultViewport: null,
    args: ['--enable-features=CanvasDrawElement', `--force-device-scale-factor=${scale}`, `--window-size=${width},${height}`, '--hide-scrollbars'],
  })
  try {
    const page = await browser.newPage()
    await page.setContent(html(items))
    await page.evaluate(() => document.fonts.ready)
    const dpr = await page.evaluate(() => devicePixelRatio)
    if (dpr !== scale) throw new Error(`native-pitch: asked for device scale ${scale}, the page has ${dpr}`)
    const viewport = await page.evaluate(() => [innerWidth, innerHeight])
    const needed = [Math.max(...items.map((item) => item.left)) + COLUMN, Math.max(...items.map((item) => item.top)) + ROW]
    if (viewport[0] < needed[0] || viewport[1] < needed[1]) throw new Error(`native-pitch: the viewport is ${viewport.join(' × ')} CSS px, the specimens need ${needed.join(' × ')}`)
    const replays = await page.evaluate(replayAll)
    const pages = await page.evaluate(cropPage, await page.screenshot({ encoding: 'base64' }), scale)
    const pixels = new Map([...replays, ...pages].map((entry) => [entry.i, entry]))
    console.log(`device scale ${scale}`)
    for (const [w, h] of BOXES) {
      const cells = items.map((item, i) => ({ ...item, i })).filter((item) => item.box[0] === w && item.box[1] === h)
      const of = (kind) => cells.find((cell) => cell.kind === kind)
      const reference = pixels.get(of('page').i)
      const xs = bars(w).map((x) => x + 0.5)
      const slope = (kind, density) => {
        return fit(xs, barCentres(pixels.get(of(kind).i), density, w, h))
      }
      const box = of('box')
      const atScale = ['box', 'exact', ...Object.keys(LARGER)].map((kind) => `${kind} ${differing(pixels.get(of(kind).i), reference)}`)
      const offScale = OFF_SCALE.map((d) => {
        const last = (kind) => barCentres(pixels.get(of(kind).i), d, w, h).slice(-2).map((v) => v.toFixed(2)).join(' ')
        return `density ${d} store ${of(`box@${d}`).store.join('x')}: box ${last(`box@${d}`)} | exact ${last(`exact@${d}`)}`
      })
      console.log(`  ${w}x${h} px, store ${box.store.join('x')}, store ÷ box ${(box.store[0] / w).toFixed(5)}`)
      console.log(`    pixels off the page: ${atScale.join(', ')}`)
      console.log(`    bar fit: page ${JSON.stringify(slope('page', scale))}, box ${JSON.stringify(slope('box', scale))}`)
      console.log(`    last bar centres (texels): ${offScale.join('; ')}`)
    }
  } finally {
    await browser.close()
  }
}

// Sheet freshness — does the picture a restore flies back show the window as it was when it was minimized?
//
// The law: the sheet carried from the dock to the desk shows the window's content at
// minimize. A held picture that stopped following the page passes every clause that
// judges when the window paints (restore-flash.mjs): it arrives on time and shows a
// window, and the window is the old one. A swatch added just before minimize is in the
// page and, if the picture is current, in the sheet.
//
// Measured 2026-12-01 on m2 (Chrome 159, 236x256 desk, 50%x40% swatch), both engines at
// cpu /1 and /4: the swatch is absent from the arrival image, because the funnel's wide
// top reaches the desk first. It has 700-1400 pixels one image later, 6400-7400 where
// the sheet covers 90-93% of the desk and 9100-9600 from 96%, then 9700-13700 until the
// page window takes over, whose own count is 10086. So judging starts where the sheet
// covers 95% of the desk, and the floor is half the page window's own count.
//
// Limit: images the recorder did not send are not judged, and a picture that is stale
// only before the sheet covers 95% of the desk is not seen.

/** One swatch hue per restore: a picture left from the previous restore shows the other hue, never this one. */
export const SWATCH_COLORS = [
  [255, 0, 255],
  [0, 255, 0],
]
/** Share of the desk the sheet must cover before its swatch is judged (measured above). */
export const SHEET_AT_REST_PCT = 95
/** Fraction of the page window's swatch pixels each judged sheet image must hold; measured sheets hold 0.9-1.4, a stale one 0. */
export const MIN_SWATCH_SHARE = 0.5
const MAX_WATCHED_FRAMES = 600

/** Paint the swatch in the window's body, and wait two animation frames so the page has drawn it. */
export function addSwatch(page, win, restoreNumber) {
  const color = SWATCH_COLORS[restoreNumber % SWATCH_COLORS.length]
  return page
    .evaluate(
      async ({ id, rgb }) => {
        const body = document.querySelector(`.gen-slot[data-win="${id}"] .gen-body`)
        let swatch = body.querySelector('[data-swatch]')
        if (!swatch) {
          swatch = document.createElement('div')
          swatch.dataset.swatch = ''
          swatch.style.cssText = 'position:absolute;left:25%;top:30%;width:50%;height:40%'
          body.append(swatch)
        }
        swatch.style.background = `rgb(${rgb.join(',')})`
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      },
      { id: win, rgb: color },
    )
    .then(() => color)
}

/** Record the page frame at which the slot stops being away. Call before the press. */
export function watchTakeoverFrame(page, win) {
  return page.evaluate(
    ({ id, limit }) => {
      const slot = document.querySelector(`.gen-slot[data-win="${id}"]`)
      window.__sheetTakeoverFrame = null
      let frames = 0
      const tick = () => {
        if (slot.dataset.away !== 'true') {
          window.__sheetTakeoverFrame = window.__screencastClock?.current() ?? null
          return
        }
        if (++frames < limit) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    },
    { id: win, limit: MAX_WATCHED_FRAMES },
  )
}

export const readTakeoverFrame = (page) => page.evaluate(() => window.__sheetTakeoverFrame ?? null)

/**
 * The scorer scoreScreencast runs in the page for each image: the share of the desk rect that
 * differs from the reference, and the pixels of the restore's swatch hue. Serialized into the
 * page, so it reads no module scope. `desk` is the desk rect with a `swatch` [r, g, b] added.
 */
export function createDeskScorer(referenceImage, desk) {
  const crop = (image) => {
    const sx = image.width / window.innerWidth
    const sy = image.height / window.innerHeight
    return image.ctx.getImageData(
      Math.round(desk.left * sx),
      Math.round(desk.top * sy),
      Math.round(desk.width * sx),
      Math.round(desk.height * sy),
    ).data
  }
  const reference = crop(referenceImage)
  const [sr, sg, sb] = desk.swatch
  return {
    inspect(image) {
      const pixels = crop(image)
      let changed = 0
      let swatch = 0
      for (let i = 0; i < pixels.length; i += 4) {
        const delta =
          Math.abs(pixels[i] - reference[i]) +
          Math.abs(pixels[i + 1] - reference[i + 1]) +
          Math.abs(pixels[i + 2] - reference[i + 2])
        if (delta > 30) changed++
        if (Math.abs(pixels[i] - sr) + Math.abs(pixels[i + 1] - sg) + Math.abs(pixels[i + 2] - sb) < 90) swatch++
      }
      return { pct: (100 * changed) / (pixels.length / 4), swatch }
    },
    summarize: () => null,
  }
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

/**
 * Judge the sheet images from `arrival` until the page window takes over at `takeoverFrame`.
 * `rows` are the recorded images: { pageFrame, pct, swatch }. Returns state 'fresh', 'stale' or
 * 'unverified' (missing evidence, which a caller may retry), with the numbers behind it.
 */
export function judgeSheetFreshness(rows, arrival, takeoverFrame) {
  const unverified = (reason) => ({ state: 'unverified', reason })
  if (takeoverFrame === null) return unverified('the page window never took over from the sheet')
  const from = rows.indexOf(arrival)
  if (from < 0) return unverified('the arrival image is not among the recorded images')
  const known = rows.slice(from).filter((row) => row.pageFrame !== null)
  const pageWindow = known.filter((row) => row.pageFrame > takeoverFrame)
  if (pageWindow.length === 0) return unverified('no image shows the page window after the sheet')
  const windowPixels = median(pageWindow.map((row) => row.swatch))
  if (windowPixels === 0) return unverified('the page window shows no swatch')
  const settled = known.filter((row) => row.pageFrame < takeoverFrame && row.pct >= SHEET_AT_REST_PCT)
  if (settled.length === 0) return unverified(`no sheet image covered ${SHEET_AT_REST_PCT}% of the desk before the page window took over`)
  const floor = windowPixels * MIN_SWATCH_SHARE
  const missing = settled.filter((row) => row.swatch < floor)
  return {
    state: missing.length > 0 ? 'stale' : 'fresh',
    windowPixels,
    judged: settled.length,
    missing: missing.length,
    leastSheetPixels: Math.min(...settled.map((row) => row.swatch)),
  }
}

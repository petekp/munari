// Shadow strip — the column right of a Genie window's border that only its
// drop shadow fills, read against a bench control a little further out.
//
// WHERE it looks is the whole design. A first attempt counted every
// pixel at the shadow's luma inside the flight corridor, and the number
// turned out to be mostly TYPE: the DOM copy's glyphs get subpixel
// antialiasing and the texture's get grayscale, so thousands of edge
// pixels cross that band on the way through the swap and swamp the few
// thousand the shadow contributes. The measurement moved instead of the
// threshold. This reads one strip — the column immediately right of the
// window's border, exactly as wide as the drop, which the shadow
// occupies and nothing else can — against a bench control the same size
// a little further out.
//
// Each recorded image is read in the page: the median luma of the strip and
// of the control, with the page time of the frame its clock strip names
// (the clock's timeOf, recordPageFrames.mjs).
//
// This module owns where the strip is and how one image is read;
// shadow-travels.mjs owns the drive and the verdicts.

// Below a quarter of the measured 30-luma shadow compounding with itself
// (the bug measured a 24-luma pulse), so that fault cannot pass. A correct
// handoff moves the strip far less: lossless recordings read it at 187 luma
// in every frame of both handoffs, the transfer boundary, the 27 judged
// flight frames and the 11 reverse frames (m2, 2026-12-11).
export const TRANSFER_LUMA_TOLERANCE = 6

/** The strip and its control, in CSS px, derived from the live boxes of the scheda window. */
export function measureShadowStrip(page) {
  // The strip, and its control, both derived from the live boxes: the
  // drop is however much wider the capture root is than the window it
  // holds, so the geometry is never restated as a number here.
  return page.evaluate(() => {
    const sheet = document.querySelector('.gen-sheet[data-win="scheda"]').getBoundingClientRect()
    const win = document
      .querySelector('.gen-sheet[data-win="scheda"] .gen-window')
      .getBoundingClientRect()
    const drop = Math.round(sheet.right - win.right)
    const strip = {
      x0: Math.round(win.right),
      x1: Math.round(win.right) + drop,
      // Skip the top `drop` rows: that corner is the one part of the
      // column the offset leaves empty.
      y0: Math.round(win.top) + drop,
      y1: Math.round(win.bottom),
    }
    // Far enough out to clear the shadow and any antialiasing on its
    // edge, and the same size so the two medians are comparable.
    const control = { ...strip, x0: strip.x1 + 8, x1: strip.x1 + 8 + drop }
    const clear = []
    for (const el of document.querySelectorAll('.gen-sheet:not([data-win="scheda"])')) {
      const b = el.getBoundingClientRect()
      for (const [name, r] of [['strip', strip], ['control', control]])
        if (b.left < r.x1 && b.right > r.x0 && b.top < r.y1 && b.bottom > r.y0)
          clear.push(`${el.dataset.win} overlaps the ${name}`)
    }
    if (control.x1 > innerWidth) clear.push('the control strip is off the right of the viewport')
    return { drop, strip, control, clear }
  })
}

// Runs in the page: serialized, so it reads no module scope. Returns, for each
// image that names a page frame, the strip's and the control's median luma and
// that frame's page time.
export function createStripScorer(_reference, { strip, control }) {
  const median = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1] ?? 0
  const x0 = strip.x0
  const width = control.x1 - x0
  return {
    inspect(image, frame) {
      if (image.width !== innerWidth || image.height !== innerHeight) throw new Error(`A recorded image is ${image.width} x ${image.height} px on a ${innerWidth} x ${innerHeight} page`)
      if (frame.pageFrame === null) return null
      const { data: d } = image.ctx.getImageData(x0, strip.y0, width, strip.y1 - strip.y0)
      const lumas = (r) => {
        const xs = []
        for (let y = r.y0; y < r.y1; y++)
          for (let x = r.x0; x < r.x1; x++) {
            const i = ((y - strip.y0) * width + (x - x0)) * 4
            xs.push(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])
          }
        return xs
      }
      // Median, not mean: the column's edges meet the window's border on
      // one side and the bench on the other, and the flying sheet's
      // resampled edge crosses them, so a few pixels on either edge of a
      // 7px column must not decide whether a shadow is there.
      return { strip: median(lumas(strip)), control: median(lumas(control)), time: window.__screencastClock.timeOf(frame.pageFrame) }
    },
    summarize() {
      return null
    },
  }
}

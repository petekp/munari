// Film scorer — reads one recorded image against the film sampler's row for
// the page frame it shows.
//
// The law: an image is judged only against the sampler row of its own page
// frame, found through the page clock's timeOf, and against the film samples
// of nearby frames. An image whose frame has no row is returned without a
// state, and film-window.mjs fails it as unverified.
//
// filmSampler.mjs owns the rows; film-window.mjs owns the thresholds and the
// verdicts.

// Runs in the page: serialized, so it reads no module scope. Finds the
// sampler's row for the page frame an image shows, reads 45 interior points of
// the film rectangle that row measured, and returns the smallest error against
// the film samples of nearby frames and the share of dark points. Samples use
// the same normalized grid as the source canvas recorder, so this finds a
// transparent hole as well as a black texture: both differ from the source
// picture at the handoff wall.
export function createFilmScorer(_reference, { windowFrames, darkLuma, clockClearY }) {
  const mae = (left, right) => {
    let total = 0
    for (let i = 0; i < left.length; i++) total += Math.abs(left[i] - right[i])
    return total / left.length
  }
  return {
    inspect(image, frame) {
      if (frame.pageFrame === null) return null
      const { trace } = window.__filmWindowGate
      const frameTime = window.__screencastClock.timeOf(frame.pageFrame)
      let at = -1
      for (let i = trace.length - 1; i >= 0 && frameTime !== null; i--) {
        if (trace[i].frameTime === frameTime) {
          at = i
          break
        }
      }
      if (at < 0) return { frameTime, state: null }
      const row = trace[at]
      const { rect } = row
      if (rect.y < clockClearY) throw new Error(`The film rectangle starts ${rect.y} px down, inside the page clock strip`)
      const sx = image.width / innerWidth
      const sy = image.height / innerHeight
      // One readback, then indexed: forty-five 1x1 reads each flush the 2D context.
      const data = image.ctx.getImageData(0, 0, image.width, image.height).data
      const pixels = []
      for (let y = 2; y <= 6; y++) {
        for (let x = 2; x <= 10; x++) {
          const px = Math.max(0, Math.min(image.width - 1, Math.round((rect.x + ((x + 0.5) / 13) * rect.w) * sx)))
          const py = Math.max(0, Math.min(image.height - 1, Math.round((rect.y + ((y + 0.5) / 9) * rect.h) * sy)))
          const offset = (py * image.width + px) * 4
          pixels.push(data[offset], data[offset + 1], data[offset + 2])
        }
      }
      let sourceError = Infinity
      let sourceOffset = null
      for (let i = Math.max(0, at - windowFrames); i <= Math.min(trace.length - 1, at + windowFrames); i++) {
        const error = mae(pixels, trace[i].sourcePixels)
        if (error < sourceError) {
          sourceError = error
          sourceOffset = i - at
        }
      }
      let dark = 0
      for (let i = 0; i < pixels.length; i += 3) {
        const luma = (pixels[i] * 77 + pixels[i + 1] * 150 + pixels[i + 2] * 29) >> 8
        if (luma < darkLuma) dark++
      }
      return {
        frameTime,
        phase: row.phase,
        state: { away: row.away, filled: row.filled, progress: row.progress },
        sourceError,
        sourceOffset,
        dark: dark / (pixels.length / 3),
      }
    },
    summarize() {
      return null
    },
  }
}

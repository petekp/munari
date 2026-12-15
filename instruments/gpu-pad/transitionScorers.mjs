// Transition scorers — the in-page readers probe:gpu-pad-transitions hands
// the page-frame recorder.
//
// Each runs in the page, serialized, so it reads no module scope: the probe
// passes its region, box and change frame in. transitions.mjs owns the cases
// and the verdicts; this module owns what one recorded image is read as.

// Runs in the page: serialized, so it reads no module scope. Keeps the region of
// every image and, once all are in, counts for each frame after the change the
// pixels (all of the region, or only the shadow band) that differ from the
// last image showing a page frame before the change and from the last image.
// With a reference image, it also counts the pixels of the last image that
// differ from the reference's. An image equal to the one before it shares its
// pixels. It also counts, in each settled picture, the counted pixels in the
// focus outline's red (#dc2626, fixture.tsx), which the default blue outline
// (#2563eb) and the grey shadow never reach.
export function createPictureScorer(reference, { region, box, band, from, to, tolerance, changeFrame, changeTime }) {
  const entries = []
  if (reference !== null && (reference.width !== innerWidth || reference.height !== innerHeight)) throw new Error(`The reference image is ${reference.width} x ${reference.height} px on a ${innerWidth} x ${innerHeight} page`)
  const referenceData = reference === null ? null : reference.ctx.getImageData(region.x, region.y, region.width, region.height).data
  const clock = () => window.__screencastClock
  return {
    inspect(image, frame) {
      if (image.width !== innerWidth || image.height !== innerHeight) throw new Error(`A recorded image is ${image.width} x ${image.height} px on a ${innerWidth} x ${innerHeight} page`)
      const { data } = image.ctx.getImageData(region.x, region.y, region.width, region.height)
      const previous = entries.at(-1)
      const repeated = previous !== undefined && previous.data.every((value, i) => value === data[i])
      const time = frame.pageFrame === null ? null : clock().timeOf(frame.pageFrame)
      entries.push({ index: frame.index, pageFrame: frame.pageFrame, time, data: repeated ? previous.data : data })
      return null
    },
    summarize() {
      const outside = (x, y) => Math.max(box.left - x - 0.5, x + 0.5 - box.right, box.top - y - 0.5, y + 0.5 - box.bottom)
      const counted = (x, y) => !band || (outside(x, y) > from && outside(x, y) < to)
      const differ = (a, b) => {
        let n = 0
        for (let y = 0; y < region.height; y++) for (let x = 0; x < region.width; x++) {
          if (!counted(x + region.x, y + region.y)) continue
          const i = (y * region.width + x) * 4
          if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > tolerance) n++
        }
        return n
      }
      const red = (data) => {
        let n = 0
        for (let y = 0; y < region.height; y++) for (let x = 0; x < region.width; x++) {
          if (!counted(x + region.x, y + region.y)) continue
          const i = (y * region.width + x) * 4
          if (data[i] > 150 && data[i + 1] < 100 && data[i + 2] < 100) n++
        }
        return n
      }
      const prior = entries.findLast((entry) => entry.pageFrame !== null && entry.pageFrame <= changeFrame)
      const last = entries.findLast((entry) => entry.pageFrame !== null)
      if (prior === undefined || last === undefined) return null
      const rows = entries
        .filter((entry) => entry.pageFrame !== null && entry.pageFrame > changeFrame)
        .map((entry) => ({ index: entry.index, pageFrame: entry.pageFrame, at: Math.round(entry.time - changeTime), fromBefore: differ(entry.data, prior.data), fromAfter: differ(entry.data, last.data) }))
      return { priorIndex: prior.index, lastIndex: last.index, rows, settledApart: differ(prior.data, last.data), red: { before: red(prior.data), after: red(last.data) }, referenceApart: referenceData === null ? null : differ(last.data, referenceData) }
    },
  }
}

// Runs in the page: serialized, so it reads no module scope. Reads, in every
// image, how far the slide card's shadow reaches right of its box and how wide
// its bar is, in CSS px, each summed from the coverage of one row so a partly
// covered pixel counts in part.
export function createSlideScorer(_reference, { box, changeFrame, changeTime }) {
  const entries = []
  const clock = () => window.__screencastClock
  // The page is #f4f4f4 (green 244) and the shadow #111 (17); the card is
  // white (255) and the bar #dc2626 (38).
  const reach = (ctx, x, y, width, from, to) => {
    const { data } = ctx.getImageData(x, y, width, 1)
    let sum = 0
    for (let i = 0; i < width; i++) sum += Math.min(1, Math.max(0, (from - data[i * 4 + 1]) / (from - to)))
    return Math.round(sum * 10) / 10
  }
  return {
    inspect(image, frame) {
      if (image.width !== innerWidth || image.height !== innerHeight) throw new Error(`A recorded image is ${image.width} x ${image.height} px on a ${innerWidth} x ${innerHeight} page`)
      const time = frame.pageFrame === null ? null : clock().timeOf(frame.pageFrame)
      const shadow = reach(image.ctx, box.right, Math.round((box.top + box.bottom) / 2), 160, 244, 17)
      const bar = reach(image.ctx, box.left + 8, box.bottom - 20, 152, 255, 38)
      entries.push({ index: frame.index, pageFrame: frame.pageFrame, time, shadow, bar })
      return null
    },
    summarize() {
      const prior = entries.findLast((entry) => entry.pageFrame !== null && entry.pageFrame <= changeFrame)
      if (prior === undefined) return null
      const rows = entries
        .filter((entry) => entry.pageFrame !== null && entry.pageFrame > changeFrame)
        .map((entry) => ({ index: entry.index, pageFrame: entry.pageFrame, at: Math.round(entry.time - changeTime), shadow: entry.shadow, bar: entry.bar }))
      return { priorIndex: prior.index, prior: { shadow: prior.shadow, bar: prior.bar }, rows }
    },
  }
}

// Frame comparison — counts the pixels that differ between a handoff's
// reference frame and each frame after it, inside the handoff's region, in the
// page, so the recorded images decode exactly as the browser drew them.
//
// The law: any differing pixel counts, at any channel delta. The excluded
// rectangles and the snapDOM selection highlight are the only pixels it skips,
// and a delta of one is accepted only on a pixel of a rounded edge's
// antialiasing ramp (decisions.md #92) or of content painted after a focused
// text field (decisions.md #93). Each skipped pixel is named by the case or a
// decision entry, and the ramp and the content after the field come from the
// page's measured geometry (cornerRamp.ts, pageInk.ts), never from where
// the frames differ.

// With highlight, the highlight's pixels are those where the page with the
// selection differs from the page without it (decisions.md #91). There a lift
// may show the page without the selection over a reference that shows it, the
// highlight a snapDOM copy lacks, and a landing must show the page with it.
// Anything else on those pixels counts, so a page that lost its selection at
// the handoff fails.
//
// Chrome paints a rounded edge's antialiasing up to 0.485 device px past the
// ideal arc and leaves ink missing up to 0.485 px inside it (probe:arc-reach,
// Chrome 159 on an Apple M2, 2026-12-06), so the ramp reaches that far.
const ARC_REACH = 0.485

// rampMask is a page handle to cornerRampMask, so the page runs the same
// classifier cornerRamp.test.ts checks.
export async function compareFrames(page, reference, compared, region, excluded, highlight, rounded, rampMask, afterCaret) {
  return page.evaluate(async (reference, compared, region, excluded, highlight, rounded, rampMask, arcReach, afterCaret) => {
    const decode = async (data) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) throw new Error('No 2D context to read a recorded image')
      context.drawImage(image, 0, 0)
      return { canvas, context, width: image.width, height: image.height }
    }
    const before = await decode(reference)
    const scaleX = before.width / innerWidth
    const scaleY = before.height / innerHeight
    const box = (rect) => ({
      left: Math.max(0, Math.floor(rect.left * scaleX)),
      top: Math.max(0, Math.floor(rect.top * scaleY)),
      right: Math.min(before.width, Math.ceil(rect.right * scaleX)),
      bottom: Math.min(before.height, Math.ceil(rect.bottom * scaleY)),
    })
    const area = box(region)
    const width = area.right - area.left
    const height = area.bottom - area.top
    if (width <= 0 || height <= 0) throw new Error(`The handoff region ${JSON.stringify(region)} is outside the viewport`)
    const covering = (rects) => {
      const mask = new Uint8Array(width * height)
      for (const rect of rects.map(box)) {
        for (let y = Math.max(rect.top, area.top); y < Math.min(rect.bottom, area.bottom); y++)
          for (let x = Math.max(rect.left, area.left); x < Math.min(rect.right, area.right); x++) mask[(y - area.top) * width + (x - area.left)] = 1
      }
      return mask
    }
    const skip = covering(excluded)
    const caret = covering(afterCaret)
    const base = before.context.getImageData(area.left, area.top, width, height).data
    const deltaOf = (from, pixels, i) => {
      const o = i * 4
      return Math.max(Math.abs(from[o] - pixels[o]), Math.abs(from[o + 1] - pixels[o + 1]), Math.abs(from[o + 2] - pixels[o + 2]))
    }
    const pixelsOf = async (data) => (await decode(data)).context.getImageData(area.left, area.top, width, height).data
    const selected = highlight ? await pixelsOf(highlight.selected) : null
    const unselected = highlight ? await pixelsOf(highlight.unselected) : null
    const same = (a, b, i) => a[i * 4] === b[i * 4] && a[i * 4 + 1] === b[i * 4 + 1] && a[i * 4 + 2] === b[i * 4 + 2]
    const ramp = rampMask(rounded, { left: area.left, top: area.top, width, height }, scaleX, scaleY, arcReach)
    const countWhere = (test) => {
      let found = 0
      for (let i = 0; i < width * height; i++) if (!skip[i] && test(i)) found++
      return found
    }
    const rampPixels = countWhere((i) => ramp[i] === 1)
    const caretPixels = countWhere((i) => caret[i] === 1)
    const SHADE = 1
    const EXCEPTED = -1
    const RAMP_EXCEPTED = -2
    const CARET_EXCEPTED = -3
    // The pixel's channel delta to count, 0 when it matches, EXCEPTED on the
    // selection highlight, or RAMP_EXCEPTED or CARET_EXCEPTED for one shade
    // on a corner ramp or after a focused field.
    const judge = (pixels, i) => {
      const delta = judgeHighlight(pixels, i)
      if (delta !== SHADE) return delta
      return ramp[i] ? RAMP_EXCEPTED : caret[i] ? CARET_EXCEPTED : delta
    }
    const judgeHighlight = (pixels, i) => {
      const inHighlight = selected !== null && unselected !== null && !same(selected, unselected, i)
      if (inHighlight && highlight.landing) {
        if (!same(pixels, selected, i)) return deltaOf(selected, pixels, i)
        return deltaOf(base, pixels, i) > 0 ? EXCEPTED : 0
      }
      if (inHighlight && same(base, selected, i) && same(pixels, unselected, i)) return EXCEPTED
      return deltaOf(base, pixels, i)
    }
    // Reference, compared frame, and the differing pixels in red, side by side.
    const evidenceSheet = (worst) => {
      const sheet = document.createElement('canvas')
      sheet.width = width * 3
      sheet.height = height
      const ink = sheet.getContext('2d')
      if (!ink) throw new Error('No 2D context for the evidence image')
      ink.drawImage(before.canvas, area.left, area.top, width, height, 0, 0, width, height)
      ink.drawImage(worst.after.canvas, area.left, area.top, width, height, width, 0, width, height)
      const mask = ink.createImageData(width, height)
      for (let i = 0; i < width * height; i++) {
        const o = i * 4
        const red = !skip[i] && judge(worst.pixels, i) > 0
        mask.data[o] = 255
        mask.data[o + 1] = red ? 0 : 255
        mask.data[o + 2] = red ? 0 : 255
        mask.data[o + 3] = 255
      }
      ink.putImageData(mask, width * 2, 0)
      return sheet.toDataURL('image/png').slice('data:image/png;base64,'.length)
    }
    const highlightPixels = selected !== null && unselected !== null ? countWhere((i) => !same(selected, unselected, i)) : 0
    // One compared frame's differing pixels, worst delta and excepted pixels.
    const tally = (pixels) => {
      const result = { pixels: 0, maxDelta: 0 }
      let excepted = 0
      let rampExcepted = 0
      let onRamp = 0
      let caretExcepted = 0
      let afterField = 0
      for (let i = 0; i < width * height; i++) {
        const delta = skip[i] ? 0 : judge(pixels, i)
        if (delta === EXCEPTED) excepted++
        else if (delta === RAMP_EXCEPTED) rampExcepted++
        else if (delta === CARET_EXCEPTED) caretExcepted++
        else if (delta > 0) {
          result.pixels++
          result.maxDelta = Math.max(result.maxDelta, delta)
          if (ramp[i]) onRamp++
          if (caret[i]) afterField++
        }
      }
      if (caretPixels > 0) {
        result.caretExcepted = caretExcepted
        result.afterField = afterField
      }
      if (highlight) result.excepted = excepted
      if (rampPixels > 0) {
        result.rampExcepted = rampExcepted
        result.onRamp = onRamp
      }
      return result
    }
    const results = []
    let worst = null
    for (const data of compared) {
      const after = await decode(data)
      const pixels = after.context.getImageData(area.left, area.top, width, height).data
      const result = tally(pixels)
      results.push(result)
      if (result.pixels > 0 && (!worst || result.pixels > worst.count)) worst = { count: result.pixels, after, pixels }
    }
    const evidence = worst ? evidenceSheet(worst) : null
    const comparison = { results, evidence, area: { ...area, width, height } }
    if (highlight) comparison.highlightPixels = highlightPixels
    if (rampPixels > 0) comparison.rampPixels = rampPixels
    if (caretPixels > 0) comparison.caretPixels = caretPixels
    return comparison
  }, reference, compared, region, excluded, highlight, rounded, rampMask, ARC_REACH, afterCaret)
}

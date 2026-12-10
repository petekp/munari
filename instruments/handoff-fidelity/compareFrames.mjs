// Frame comparison — counts the pixels that differ between a handoff's
// reference frame and each frame after it, inside the handoff's region, in the
// page, so the recorded images decode exactly as the browser drew them.
//
// The law: pixelJudge.ts decides each pixel. This module builds what it
// reads. The excluded rectangles come from the case; the ramp, the content
// after a focused field, the scaled images, the rotated or scaled content, the
// moving content and the
// selection's edge columns from the page's measured geometry (cornerRamp.ts,
// pageInk.ts, movingInk.ts, selectionEdge.ts), never from where the frames differ. With highlight, the
// highlight's pixels are those where the page with the selection differs from
// the page without it (decisions.md #91).
//
import { SELECTION_EDGE_LEVELS } from './selectionEdge.ts'

// Chrome paints a rounded edge's antialiasing up to 0.485 device px past the
// ideal arc and leaves ink missing up to 0.485 px inside it (probe:arc-reach,
// Chrome 159 on an Apple M2, 2026-12-06), so the ramp reaches that far.
const ARC_REACH = 0.485

// Chrome coarsens document.timeline readings to 0.1 ms on a page without
// cross-origin isolation, and the library pauses and rewinds motion by them
// (decisions.md #101). Content moving at v CSS px per ms can land v * 0.1 CSS
// px off, which moves an edge pixel at most that many device px of 255 levels.
const CLOCK_STEP_MS = 0.1

// Content Chrome draws rotated or scaled lands up to two levels apart on the
// page and in a capture (decisions.md #104).
export const TRANSFORMED_LEVELS = 2

// rampMask, edgeMask and frameJudge are page handles to cornerRampMask,
// selectionEdgeMask and judgeFrame, so the page runs the same code their tests check.
export async function compareFrames(page, reference, compared, region, excluded, highlight, rounded, rampMask, frameJudge, afterCaret, selectedBoxes, edgeMask, scaledBoxes, transformedBoxes, movingBoxes) {
  return page.evaluate(async (reference, compared, region, excluded, highlight, rounded, rampMask, frameJudge, arcReach, afterCaret, selectedBoxes, edgeMask, edgeLevels, scaledBoxes, transformedBoxes, transformedLevels, movingBoxes, clockStep) => {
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
    // Each rectangle's pixels take its value, the largest where they overlap.
    const covering = (rects, valueOf = () => 1) => {
      const mask = new Uint8Array(width * height)
      for (const measured of rects) {
        const value = valueOf(measured)
        const rect = box(measured)
        for (let y = Math.max(rect.top, area.top); y < Math.min(rect.bottom, area.bottom); y++)
          for (let x = Math.max(rect.left, area.left); x < Math.min(rect.right, area.right); x++) {
            const at = (y - area.top) * width + (x - area.left)
            mask[at] = Math.max(mask[at], value)
          }
      }
      return mask
    }
    const skip = covering(excluded)
    const caret = covering(afterCaret)
    const scaled = covering(scaledBoxes)
    const transformed = covering(transformedBoxes, () => transformedLevels)
    const motion = covering(movingBoxes, (moving) => Math.min(255, Math.ceil(moving.speed * Math.max(scaleX, scaleY) * clockStep * 255)))
    const base = before.context.getImageData(area.left, area.top, width, height).data
    const pixelsOf = async (data) => (await decode(data)).context.getImageData(area.left, area.top, width, height).data
    const selectedPixels = highlight ? await pixelsOf(highlight.selected) : null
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
    const scaledPixels = countWhere((i) => scaled[i] === 1)
    const transformedPixels = countWhere((i) => transformed[i] > 0)
    const motionPixels = countWhere((i) => motion[i] > 0)
    const edge = edgeMask(selectedBoxes, { left: area.left, top: area.top, width, height }, scaleX, scaleY)
    const edgePixels = countWhere((i) => edge[i] === 1)
    const judge = (pixels) => frameJudge({ base, pixels, selected: selectedPixels, unselected, landing: Boolean(highlight?.landing), skip, ramp, caret, edge, scaled, transformed, motion, edgeLevels })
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
        const red = worst.failing[i] === 1
        mask.data[o] = 255
        mask.data[o + 1] = red ? 0 : 255
        mask.data[o + 2] = red ? 0 : 255
        mask.data[o + 3] = 255
      }
      ink.putImageData(mask, width * 2, 0)
      return sheet.toDataURL('image/png').slice('data:image/png;base64,'.length)
    }
    const highlightPixels = selectedPixels !== null && unselected !== null ? countWhere((i) => !same(selectedPixels, unselected, i)) : 0
    // One compared frame's differing pixels, worst delta and excepted pixels.
    const tally = (pixels) => {
      const { failing, excepted, rampExcepted, onRamp, caretExcepted, afterField, edgeExcepted, onEdge, scaledExcepted, onScaled, transformedExcepted, onTransformed, motionExcepted, onMotion, ...result } = judge(pixels)
      if (caretPixels > 0) Object.assign(result, { caretExcepted, afterField })
      if (edgePixels > 0) Object.assign(result, { edgeExcepted, onEdge })
      if (scaledPixels > 0) Object.assign(result, { scaledExcepted, onScaled })
      if (transformedPixels > 0) Object.assign(result, { transformedExcepted, onTransformed })
      if (motionPixels > 0) Object.assign(result, { motionExcepted, onMotion })
      if (highlight) result.excepted = excepted
      if (rampPixels > 0) Object.assign(result, { rampExcepted, onRamp })
      return { result, failing }
    }
    const results = []
    let worst = null
    for (const data of compared) {
      const after = await decode(data)
      const pixels = after.context.getImageData(area.left, area.top, width, height).data
      const { result, failing } = tally(pixels)
      results.push(result)
      if (result.pixels > 0 && (!worst || result.pixels > worst.count)) worst = { count: result.pixels, after, failing }
    }
    const evidence = worst ? evidenceSheet(worst) : null
    const comparison = { results, evidence, area: { ...area, width, height }, maxDelta: Math.max(0, ...results.map((result) => result.maxDelta)) }
    if (highlight) comparison.highlightPixels = highlightPixels
    if (rampPixels > 0) comparison.rampPixels = rampPixels
    if (caretPixels > 0) comparison.caretPixels = caretPixels
    if (edgePixels > 0) comparison.edgePixels = edgePixels
    if (scaledPixels > 0) comparison.scaledPixels = scaledPixels
    if (transformedPixels > 0) comparison.transformedPixels = transformedPixels
    if (motionPixels > 0) Object.assign(comparison, { motionPixels, motionLevels: motion.reduce((most, levels) => Math.max(most, levels), 0) })
    return comparison
  }, reference, compared, region, excluded, highlight, rounded, rampMask, frameJudge, ARC_REACH, afterCaret, selectedBoxes, edgeMask, SELECTION_EDGE_LEVELS, scaledBoxes, transformedBoxes, TRANSFORMED_LEVELS, movingBoxes, CLOCK_STEP_MS)
}

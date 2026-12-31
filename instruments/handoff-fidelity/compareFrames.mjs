// Frame comparison — counts the pixels that differ between a handoff's
// reference frame and each frame after it, inside the handoff's region, in the
// page, so the recorded images decode exactly as the browser drew them.
//
// The law: pixelJudge.ts decides each pixel. This module builds what it
// reads. The excluded rectangles come from the case; each exception rule's
// mask (exceptionRules.ts) comes from the page's measured geometry
// (cornerRamp.ts, pageInk.ts, movingInk.ts, selectionEdge.ts), never from where
// the frames differ. The comparison states, for each rule whose mask covers a
// compared pixel, how many pixels it covers and its highest level. With
// highlight, it also counts the pixels where the page with the selection
// differs from the page without it, and excepts them where the step says so
// (decisions.md #91).
//
import { EXCEPTION_RULES } from './exceptionRules.ts'
import { SELECTION_EDGE_LEVELS } from './selectionEdge.ts'
import { DEFAULT_FRAME_COLOR_SPACE, normalizeRequestedColorSpace } from './decodeColorSpace.ts'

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
const TRANSFORMED_LEVELS = 2

// rampMask, edgeMask and frameJudge are page handles to cornerRampMask,
// selectionEdgeMask and judgeFrame, so the page runs the same code their tests
// check. `masks` holds each rule's measured boxes.
export async function compareFrames(page, { reference, compared, region, excluded, highlight, masks, rampMask, edgeMask, frameJudge, colorSpace = DEFAULT_FRAME_COLOR_SPACE }) {
  const requestedColorSpace = normalizeRequestedColorSpace(colorSpace)
  const ruleNames = EXCEPTION_RULES.map((rule) => rule.name)
  return page.evaluate(async (reference, compared, region, excluded, highlight, masks, rampMask, edgeMask, frameJudge, ruleNames, constants, requestedCS) => {
    const { arcReach, edgeLevels, transformedLevels, clockStep } = constants
    const pickColorSpace = () => {
      if (requestedCS === 'srgb' || requestedCS === 'display-p3') return requestedCS
      if ('matchMedia' in globalThis && !globalThis.matchMedia('(color-gamut: p3)').matches) return 'srgb'
      try {
        const probe = document.createElement('canvas')
        probe.width = 1
        probe.height = 1
        const ctx = probe.getContext('2d', { colorSpace: 'display-p3' })
        return ctx?.getContextAttributes?.().colorSpace === 'display-p3' ? 'display-p3' : 'srgb'
      } catch {
        return 'srgb'
      }
    }
    let activeColorSpace = pickColorSpace()
    const decode = async (data, colorSpace) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      let context = null
      let actualSpace = 'srgb'
      if (colorSpace === 'display-p3') {
        try {
          context = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'display-p3' })
          actualSpace = context?.getContextAttributes?.().colorSpace === 'display-p3' ? 'display-p3' : 'srgb'
        } catch {
          context = null
          actualSpace = 'srgb'
        }
      }
      if (!context) {
        context = canvas.getContext('2d', { willReadFrequently: true })
        actualSpace = 'srgb'
      }
      if (!context) throw new Error('No 2D context to read a recorded image')
      context.drawImage(image, 0, 0)
      return { canvas, context, width: image.width, height: image.height, colorSpace: actualSpace }
    }
    const readPixels = (decoded, x, y, w, h, colorSpace) => {
      if (colorSpace === 'display-p3' && decoded.colorSpace === 'display-p3') {
        try {
          const img = decoded.context.getImageData(x, y, w, h, { colorSpace: 'display-p3' })
          if (img.colorSpace === 'display-p3') return { data: img.data, colorSpace: 'display-p3' }
        } catch {
          // Fall through to sRGB readback; caller restarts whole comparison in sRGB.
        }
      }
      return { data: decoded.context.getImageData(x, y, w, h).data, colorSpace: 'srgb' }
    }
    const before = await decode(reference, activeColorSpace)
    if (before.colorSpace !== activeColorSpace) activeColorSpace = 'srgb'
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
    const leveled = (mask, levels) => mask.map((covered) => (covered ? levels : 0))
    const pixelArea = { left: area.left, top: area.top, width, height }
    const levelsOf = {
      ramp: () => leveled(rampMask(masks.rounded, pixelArea, scaleX, scaleY, arcReach), 1),
      caret: () => covering(masks.afterCaret),
      scaled: () => covering(masks.scaled),
      edge: () => leveled(edgeMask(masks.selected, pixelArea, scaleX, scaleY), edgeLevels),
      transformed: () => covering(masks.transformed, () => transformedLevels),
      motion: () => covering(masks.moving, (moving) => Math.min(255, Math.ceil(moving.speed * Math.max(scaleX, scaleY) * clockStep * 255))),
    }
    const skip = covering(excluded)
    const rules = ruleNames.map((name) => {
      const levelsFor = levelsOf[name]
      if (!levelsFor) throw new Error(`No mask is built for exception rule ${name}`)
      return { name, levels: levelsFor() }
    })
    // Decode every frame before reading pixels so any P3 degradation falls back consistently to sRGB.
    const loadConsistentPixels = async () => {
      const selectedDecoded = highlight ? await decode(highlight.selected, activeColorSpace) : null
      const unselectedDecoded = highlight ? await decode(highlight.unselected, activeColorSpace) : null
      const afterDecoded = []
      for (const data of compared) afterDecoded.push(await decode(data, activeColorSpace))
      const allDecoded = [before, ...(selectedDecoded ? [selectedDecoded] : []), ...(unselectedDecoded ? [unselectedDecoded] : []), ...afterDecoded]
      if (activeColorSpace === 'display-p3' && allDecoded.some((d) => d.colorSpace !== 'display-p3')) activeColorSpace = 'srgb'
      const readAll = (space) => {
        const b = readPixels(before, area.left, area.top, width, height, space)
        const s = selectedDecoded ? readPixels(selectedDecoded, area.left, area.top, width, height, space) : null
        const u = unselectedDecoded ? readPixels(unselectedDecoded, area.left, area.top, width, height, space) : null
        const a = afterDecoded.map((d) => readPixels(d, area.left, area.top, width, height, space))
        const degraded = space === 'display-p3' && (b.colorSpace !== 'display-p3' || (s && s.colorSpace !== 'display-p3') || (u && u.colorSpace !== 'display-p3') || a.some((r) => r.colorSpace !== 'display-p3'))
        return degraded ? null : { base: b.data, selectedPixels: s?.data ?? null, unselected: u?.data ?? null, afterPixels: a.map((r) => r.data), afterDecoded }
      }
      const chosen = readAll(activeColorSpace)
      if (chosen) return chosen
      activeColorSpace = 'srgb'
      return readAll('srgb')
    }
    const { base, selectedPixels, unselected, afterPixels, afterDecoded } = await loadConsistentPixels()
    const same = (a, b, i) => a[i * 4] === b[i * 4] && a[i * 4 + 1] === b[i * 4 + 1] && a[i * 4 + 2] === b[i * 4 + 2]
    const countWhere = (test) => {
      let found = 0
      for (let i = 0; i < width * height; i++) if (!skip[i] && test(i)) found++
      return found
    }
    const covered = {}
    for (const { name, levels } of rules) {
      const pixels = countWhere((i) => levels[i] > 0)
      if (pixels > 0) covered[name] = { pixels, levels: levels.reduce((most, level) => Math.max(most, level), 0) }
    }
    const present = Object.keys(covered)
    const judge = (pixels) => frameJudge({ base, pixels, selected: highlight?.excepted ? selectedPixels : null, unselected, landing: Boolean(highlight?.landing), skip, rules })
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
      const { failing, excepted, byRule, ...result } = judge(pixels)
      if (present.length > 0) result.byRule = Object.fromEntries(present.map((name) => [name, byRule[name]]))
      if (highlight?.excepted) result.excepted = excepted
      return { result, failing }
    }
    const results = []
    let worst = null
    for (let idx = 0; idx < afterDecoded.length; idx++) {
      const after = afterDecoded[idx]
      const pixels = afterPixels[idx]
      const { result, failing } = tally(pixels)
      results.push(result)
      if (result.pixels > 0 && (!worst || result.pixels > worst.count)) worst = { count: result.pixels, after, failing }
    }
    const evidence = worst ? evidenceSheet(worst) : null
    const comparison = { results, evidence, area: { ...area, width, height }, maxDelta: Math.max(0, ...results.map((result) => result.maxDelta)), colorSpace: activeColorSpace }
    if (highlight) comparison.highlightPixels = highlightPixels
    if (present.length > 0) comparison.rules = covered
    return comparison
  }, reference, compared, region, excluded, highlight, masks, rampMask, edgeMask, frameJudge, ruleNames, { arcReach: ARC_REACH, edgeLevels: SELECTION_EDGE_LEVELS, transformedLevels: TRANSFORMED_LEVELS, clockStep: CLOCK_STEP_MS }, requestedColorSpace)
}

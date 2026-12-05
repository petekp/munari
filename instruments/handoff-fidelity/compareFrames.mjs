// Frame comparison — counts the pixels that differ between a handoff's
// reference frame and each frame after it, inside the handoff's region, in the
// page, so the recorded images decode exactly as the browser drew them.
//
// The law: any differing pixel counts, at any channel delta. The excluded
// rectangles and the snapDOM selection highlight are the only pixels it skips.
// Each skipped pixel is named by the case or a decision entry, never by a
// tolerance.

// With highlight, a differing pixel is excepted when one frame shows the page
// with the selection and the other the page without it, both exactly: the
// highlight a snapDOM copy lacks (decisions.md #91). A pixel the copy changes
// any other way still counts.
export async function compareFrames(page, reference, compared, region, excluded, highlight) {
  return page.evaluate(async (reference, compared, region, excluded, highlight) => {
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
    const skip = new Uint8Array(width * height)
    for (const rect of excluded.map(box)) {
      for (let y = Math.max(rect.top, area.top); y < Math.min(rect.bottom, area.bottom); y++)
        for (let x = Math.max(rect.left, area.left); x < Math.min(rect.right, area.right); x++) skip[(y - area.top) * width + (x - area.left)] = 1
    }
    const base = before.context.getImageData(area.left, area.top, width, height).data
    const differs = (pixels, i) => {
      const o = i * 4
      return Math.max(Math.abs(base[o] - pixels[o]), Math.abs(base[o + 1] - pixels[o + 1]), Math.abs(base[o + 2] - pixels[o + 2]))
    }
    const pixelsOf = async (data) => (await decode(data)).context.getImageData(area.left, area.top, width, height).data
    const selected = highlight ? await pixelsOf(highlight.selected) : null
    const unselected = highlight ? await pixelsOf(highlight.unselected) : null
    const same = (a, b, i) => a[i * 4] === b[i * 4] && a[i * 4 + 1] === b[i * 4 + 1] && a[i * 4 + 2] === b[i * 4 + 2]
    const highlightOnly = (pixels, i) => selected !== null && unselected !== null &&
      ((same(base, selected, i) && same(pixels, unselected, i)) || (same(base, unselected, i) && same(pixels, selected, i)))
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
        const red = !skip[i] && differs(worst.pixels, i) > 0 && !highlightOnly(worst.pixels, i)
        mask.data[o] = 255
        mask.data[o + 1] = red ? 0 : 255
        mask.data[o + 2] = red ? 0 : 255
        mask.data[o + 3] = 255
      }
      ink.putImageData(mask, width * 2, 0)
      return sheet.toDataURL('image/png').slice('data:image/png;base64,'.length)
    }
    const results = []
    let worst = null
    for (const data of compared) {
      const after = await decode(data)
      const pixels = after.context.getImageData(area.left, area.top, width, height).data
      let count = 0
      let maxDelta = 0
      let excepted = 0
      for (let i = 0; i < width * height; i++) {
        if (skip[i]) continue
        const delta = differs(pixels, i)
        if (delta === 0) continue
        if (highlightOnly(pixels, i)) {
          excepted++
          continue
        }
        count++
        if (delta > maxDelta) maxDelta = delta
      }
      results.push(highlight ? { pixels: count, maxDelta, excepted } : { pixels: count, maxDelta })
      if (count > 0 && (!worst || count > worst.count)) worst = { count, after, pixels }
    }
    const evidence = worst ? evidenceSheet(worst) : null
    return { results, evidence, area: { ...area, width, height } }
  }, reference, compared, region, excluded, highlight)
}

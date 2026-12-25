// Marble-hand frame comparison — opaque-pixel deltas between two canvas
// samples, and the authored ink step between two themes, for the gate.
// Pixels below alpha 250 in either sample are not counted: the shadow and
// the clear canvas are not evidence of the hand or the page's type.

export function compareHandFrames(page, before, after, resized = 'hand sample resized') {
  return page.evaluate((before, after, resized) => {
    if (before.width !== after.width || before.height !== after.height) throw new Error(resized)
    let opaquePixels = 0
    let changedPixels = 0
    let maxDelta = 0
    for (let offset = 0; offset < before.pixels.length; offset += 4) {
      if (before.pixels[offset + 3] < 250 || after.pixels[offset + 3] < 250) continue
      const delta = Math.max(
        Math.abs(before.pixels[offset] - after.pixels[offset]),
        Math.abs(before.pixels[offset + 1] - after.pixels[offset + 1]),
        Math.abs(before.pixels[offset + 2] - after.pixels[offset + 2]),
      )
      opaquePixels++
      maxDelta = Math.max(maxDelta, delta)
      if (delta >= 4) changedPixels++
    }
    return { opaquePixels, changedPixels, maxDelta }
  }, before, after, resized)
}

// The largest channel difference between two computed `rgb()` colours.
export function inkDelta(from, to) {
  const channels = (color) => color.match(/\d+/g).slice(0, 3).map(Number)
  const a = channels(from)
  const b = channels(to)
  return Math.max(...a.map((value, index) => Math.abs(value - b[index])))
}

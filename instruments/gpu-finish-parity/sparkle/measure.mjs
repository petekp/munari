// Sparkle measures — how much a small patch of a card blinks as its highlight
// moves by less than a pixel, and how far a lone pixel outshines those around it.
//
// A highlight narrower than about a pixel falls between pixel centres. Where a
// card bends or carries relief, it brightens and dims as the card tilts. Both
// numbers read finished screenshots, so they include tone mapping and clipping
// at white, as the eye does.

/** Half the side of the patch that blinks, in device px: 5 x 5, about what one eye resolves at arm's length on a dense screen. */
const PATCH_REACH = 2

export function luma(image, x, y) {
  const i = (y * image.width + x) * 4
  return 0.2126 * image.data[i] + 0.7152 * image.data[i + 1] + 0.0722 * image.data[i + 2]
}

function lumaOf(image, box) {
  const out = new Float64Array(box.w * box.h)
  for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) out[y * box.w + x] = luma(image, box.x + x, box.y + y)
  return out
}

/** The mean of every full patch in `values`, by its centre; the rim that holds no full patch stays 0. */
function patchMeans(values, box) {
  const side = 2 * PATCH_REACH + 1
  const sums = new Float64Array((box.w + 1) * (box.h + 1))
  for (let y = 0; y < box.h; y++) {
    let row = 0
    for (let x = 0; x < box.w; x++) {
      row += values[y * box.w + x]
      sums[(y + 1) * (box.w + 1) + x + 1] = sums[y * (box.w + 1) + x + 1] + row
    }
  }
  const out = new Float64Array(box.w * box.h)
  for (let y = PATCH_REACH; y < box.h - PATCH_REACH; y++) {
    for (let x = PATCH_REACH; x < box.w - PATCH_REACH; x++) {
      const [top, left] = [(y - PATCH_REACH) * (box.w + 1), x - PATCH_REACH]
      const bottom = top + side * (box.w + 1)
      out[y * box.w + x] = (sums[bottom + left + side] - sums[bottom + left] - sums[top + left + side] + sums[top + left]) / (side * side)
    }
  }
  return out
}

/**
 * The most any patch departs from its own average over one device pixel of
 * travel, in levels of 255. `perPixel` is the even number of frames the
 * highlight takes to cross one device pixel.
 */
export function blink(frames, box, perPixel) {
  const half = perPixel / 2
  if (!Number.isInteger(half) || half < 1) throw new Error('A blink needs an even number of frames a pixel')
  if (frames.length <= perPixel) throw new Error('A blink needs more than one pixel of travel')
  const lights = frames.map((frame) => lumaOf(frame, box))
  let worst = { levels: 0, x: 0, y: 0, frame: 0 }
  for (let k = half; k < lights.length - half; k++) {
    const departure = lights[k].map((own, i) => {
      let window = (lights[k - half][i] + lights[k + half][i]) / 2
      for (let j = k - half + 1; j < k + half; j++) window += lights[j][i]
      return own - window / perPixel
    })
    patchMeans(departure, box).forEach((mean, i) => {
      if (Math.abs(mean) > worst.levels) worst = { levels: Math.abs(mean), x: box.x + (i % box.w), y: box.y + Math.floor(i / box.w), frame: k }
    })
  }
  return worst
}

/** The pixel in `box` that most outshines the brightest of its eight neighbours. */
export function loneliest(image, box) {
  let worst = { levels: 0, x: 0, y: 0 }
  for (let y = box.y; y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) {
      const own = luma(image, x, y)
      if (own <= worst.levels) continue
      let brightest = 0
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) brightest = Math.max(brightest, luma(image, x + dx, y + dy))
      if (own - brightest > worst.levels) worst = { levels: own - brightest, x, y }
    }
  }
  return worst
}

/** The largest change of any pixel in `box` between two frames, which says whether the highlight moved at all. */
export function change(a, b, box) {
  const [from, to] = [lumaOf(a, box), lumaOf(b, box)]
  return from.reduce((most, own, i) => Math.max(most, Math.abs(own - to[i])), 0)
}

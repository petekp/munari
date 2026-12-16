// Plume gate colour helpers — hue and mean ink of a premultiplied frame, for
// the colour-retention clause in run.mjs.

export const hexRgb = (hex) => [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16))

export function hueOf(rgb) {
  const [red, green, blue] = rgb.map((value) => value / 255)
  const high = Math.max(red, green, blue)
  const low = Math.min(red, green, blue)
  const delta = high - low
  if (delta < 1e-6) return { hue: 0, chroma: 0 }
  const sextant = high === red
    ? ((green - blue) / delta + 6) % 6
    : high === green ? (blue - red) / delta + 2 : (red - green) / delta + 4
  return { hue: sextant * 60, chroma: delta / high }
}

export function hueGap(left, right) {
  const gap = Math.abs(left - right) % 360
  return gap > 180 ? 360 - gap : gap
}

/** Alpha-weighted mean of the straight colour behind a premultiplied frame. */
export function meanInk(frame) {
  const alpha = frame.sum[3]
  return [0, 1, 2].map((channel) => frame.sum[channel] * 255 / alpha)
}

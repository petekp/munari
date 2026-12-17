// Colour difference — CIEDE2000 between display sRGB pixels, the measure
// the environment-bake checks and each consumer's before-and-after use.
//
// The law: two renders are compared as a person sees them, in CIELAB under
// D65, not as channel bytes, because a byte step is not the same visible
// step in every colour. A ΔE2000 near 1 is about the smallest difference a
// person notices side by side.
//
// The formula follows Sharma, Wu and Dalal, "The CIEDE2000 color-difference
// formula: implementation notes, supplementary test data, and mathematical
// observations" (2005), whose test pairs colorDifference.test.ts checks.
//
// Ownership: this module measures; each probe sets its own bars.

const D65 = [0.95047, 1, 1.08883]

function linear(channel) {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function labPivot(t) {
  return t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116
}

/** CIELAB (D65) of an 8-bit display sRGB colour. */
export function srgbToLab([r8, g8, b8]) {
  const r = linear(r8)
  const g = linear(g8)
  const b = linear(b8)
  const x = labPivot((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / D65[0])
  const y = labPivot((0.2126729 * r + 0.7151522 * g + 0.072175 * b) / D65[1])
  const z = labPivot((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / D65[2])
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}

const degrees = (radians) => (radians * 180) / Math.PI
const radians = (deg) => (deg * Math.PI) / 180

function hueAngle(b, a) {
  if (a === 0 && b === 0) return 0
  const h = degrees(Math.atan2(b, a))
  return h < 0 ? h + 360 : h
}

/** CIEDE2000 between two CIELAB colours, with kL = kC = kH = 1. */
export function deltaE2000([L1, a1, b1], [L2, a2, b2]) {
  const meanC = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2
  const g = 0.5 * (1 - Math.sqrt(meanC ** 7 / (meanC ** 7 + 25 ** 7)))
  const a1p = (1 + g) * a1
  const a2p = (1 + g) * a2
  const C1 = Math.hypot(a1p, b1)
  const C2 = Math.hypot(a2p, b2)
  const h1 = hueAngle(b1, a1p)
  const h2 = hueAngle(b2, a2p)
  const dL = L2 - L1
  const dC = C2 - C1
  let dh = 0
  if (C1 * C2 !== 0) {
    dh = h2 - h1
    if (dh > 180) dh -= 360
    else if (dh < -180) dh += 360
  }
  const dH = 2 * Math.sqrt(C1 * C2) * Math.sin(radians(dh / 2))
  const meanL = (L1 + L2) / 2
  const meanCp = (C1 + C2) / 2
  let meanH = h1 + h2
  if (C1 * C2 !== 0) {
    if (Math.abs(h1 - h2) <= 180) meanH /= 2
    else meanH = h1 + h2 < 360 ? (meanH + 360) / 2 : (meanH - 360) / 2
  }
  const t = 1
    - 0.17 * Math.cos(radians(meanH - 30))
    + 0.24 * Math.cos(radians(2 * meanH))
    + 0.32 * Math.cos(radians(3 * meanH + 6))
    - 0.2 * Math.cos(radians(4 * meanH - 63))
  const dTheta = 30 * Math.exp(-(((meanH - 275) / 25) ** 2))
  const rC = 2 * Math.sqrt(meanCp ** 7 / (meanCp ** 7 + 25 ** 7))
  const sL = 1 + (0.015 * (meanL - 50) ** 2) / Math.sqrt(20 + (meanL - 50) ** 2)
  const sC = 1 + 0.045 * meanCp
  const sH = 1 + 0.015 * meanCp * t
  const rT = -Math.sin(radians(2 * dTheta)) * rC
  return Math.sqrt((dL / sL) ** 2 + (dC / sC) ** 2 + (dH / sH) ** 2 + rT * (dC / sC) * (dH / sH))
}

/**
 * Mean and largest CIEDE2000 between two RGBA byte arrays of one size,
 * over the pixels `include(index)` selects (every pixel by default).
 */
export function compareImages(a, b, include = () => true) {
  if (a.length !== b.length) throw new RangeError(`images differ in size: ${a.length} and ${b.length} bytes`)
  let sum = 0
  let max = 0
  let count = 0
  for (let i = 0; i < a.length; i += 4) {
    if (!include(i / 4)) continue
    const difference = deltaE2000(srgbToLab([a[i], a[i + 1], a[i + 2]]), srgbToLab([b[i], b[i + 1], b[i + 2]]))
    sum += difference
    max = Math.max(max, difference)
    count++
  }
  return { mean: count ? sum / count : 0, max, count }
}

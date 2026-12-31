// Device-grid shift check — distinguishes sub-pixel blur from whole-pixel shift.
//
// The law: a translated page layer pinned to whole device pixels preserves
// gradient energy and aligns at zero offset; a sub-pixel shift softens edge
// gradients (energyRatio < 1) and matches no integer offset in [-1, 1], while
// a pure integer misalignment preserves energy and matches an exact offset.
//
// Ownership: pure pixel measurement helper for translated-grid probes; keeps
// deviceGridOffset's rounding contract under empirical observation.

export interface GridShiftReport {
  /** Number of pixels where any RGB channel differs by more than `channelTolerance`. */
  readonly diffPixels: number
  /** Largest per-channel absolute RGB difference across the region. */
  readonly maxDelta: number
  /** Ratio of candidate gradient energy to reference gradient energy (1 when sharp). */
  readonly energyRatio: number
  /** Integer offset in `[-1, 1]²` with the fewest differing pixels in the overlap. */
  readonly bestIntegerShift: {
    readonly dx: number
    readonly dy: number
    readonly diffPixels: number
  }
}

function lumaAt(data: Uint8ClampedArray, width: number, x: number, y: number): number {
  const i = (y * width + x) * 4
  return (data[i] ?? 0) * 0.2126 + (data[i + 1] ?? 0) * 0.7152 + (data[i + 2] ?? 0) * 0.0722
}

function gradientEnergy(data: Uint8ClampedArray, width: number, height: number): number {
  let energy = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = lumaAt(data, width, x, y)
      if (x + 1 < width) {
        const dx = lumaAt(data, width, x + 1, y) - c
        energy += dx * dx
      }
      if (y + 1 < height) {
        const dy = lumaAt(data, width, x, y + 1) - c
        energy += dy * dy
      }
    }
  }
  return energy
}

function rgbDiffAt(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  indexA: number,
  indexB: number,
): number {
  const dr = Math.abs((a[indexA] ?? 0) - (b[indexB] ?? 0))
  const dg = Math.abs((a[indexA + 1] ?? 0) - (b[indexB + 1] ?? 0))
  const db = Math.abs((a[indexA + 2] ?? 0) - (b[indexB + 2] ?? 0))
  return Math.max(dr, dg, db)
}

function shiftedDiffCount(
  reference: Uint8ClampedArray,
  candidate: Uint8ClampedArray,
  width: number,
  height: number,
  dx: number,
  dy: number,
  channelTolerance: number,
): number {
  let diffs = 0
  // Compare every candidate offset over the exact same common interior so a
  // shift can never look better by shrinking overlap.
  const hasInterior = width >= 3 && height >= 3
  const xStart = hasInterior ? 1 : 0
  const xEnd = hasInterior ? width - 1 : width
  const yStart = hasInterior ? 1 : 0
  const yEnd = hasInterior ? height - 1 : height
  for (let y = yStart; y < yEnd; y++) {
    for (let x = xStart; x < xEnd; x++) {
      const refI = (y * width + x) * 4
      const candI = ((y + dy) * width + (x + dx)) * 4
      if (rgbDiffAt(reference, candidate, refI, candI) > channelTolerance) diffs++
    }
  }
  return diffs
}

/** Measures RGB deltas, gradient-energy ratio, and best integer shift in `[-1, 1]²`. */
export function measureTranslatedGridShift(
  reference: Uint8ClampedArray,
  candidate: Uint8ClampedArray,
  width: number,
  height: number,
  channelTolerance = 0,
): GridShiftReport {
  let diffPixels = 0
  let maxDelta = 0
  const count = width * height
  for (let i = 0; i < count; i++) {
    const o = i * 4
    const delta = rgbDiffAt(reference, candidate, o, o)
    if (delta > maxDelta) maxDelta = delta
    if (delta > channelTolerance) diffPixels++
  }

  const refEnergy = gradientEnergy(reference, width, height)
  const candEnergy = gradientEnergy(candidate, width, height)
  const energyRatio = refEnergy > 0 ? candEnergy / refEnergy : 1

  let best = { dx: 0, dy: 0, diffPixels }
  if (width >= 3 && height >= 3) {
    best = { dx: 0, dy: 0, diffPixels: shiftedDiffCount(reference, candidate, width, height, 0, 0, channelTolerance) }
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue
        const candidateDiffs = shiftedDiffCount(reference, candidate, width, height, dx, dy, channelTolerance)
        const bestDist = Math.abs(best.dx) + Math.abs(best.dy)
        const candDist = Math.abs(dx) + Math.abs(dy)
        if (candidateDiffs < best.diffPixels || (candidateDiffs === best.diffPixels && candDist < bestDist)) {
          best = { dx, dy, diffPixels: candidateDiffs }
        }
      }
    }
  }

  return { diffPixels, maxDelta, energyRatio, bestIntegerShift: best }
}

// Seam curl law — where each vertex of a Surface goes when the part of it
// past a vertical seam curls up toward the viewer.
//
// Left of the seam the sheet stays flat at z = 0. Past it the sheet wraps a
// cylinder of `radius` until it reaches `maxAngle`, then runs on along the
// tangent. homeSeamCurl.material.ts recomputes the same angle per pixel for
// its normal, so the two must agree on radius and maxAngle.

export const SEAM_CURL = {
  radius: 90,
  maxAngle: 1.0,
} as const

/**
 * The seam Surface's mesh. The curl bends x alone, so rows add nothing; a
 * column spans 6.1 px of the 440 px form, under the √(8·radius·tolerance)
 * = 9.5 px chord whose sagitta reaches the mesh tolerance (lib/meshGap.ts).
 */
export const SEAM_MESH_SEGMENTS: readonly [number, number] = [72, 2]

export interface CurlPoint {
  readonly x: number
  readonly y: number
  readonly z: number
}

/** Place a content point (px, origin top-left, y down) on the curled sheet; `seamX` is in the same px. */
export function curlPlace(x: number, y: number, seamX: number, radius: number, maxAngle: number): CurlPoint {
  const past = x - seamX
  if (past <= 0) return { x, y, z: 0 }
  const arc = radius * maxAngle
  if (past <= arc) {
    const angle = past / radius
    return { x: seamX + radius * Math.sin(angle), y, z: radius * (1 - Math.cos(angle)) }
  }
  const run = past - arc
  return {
    x: seamX + radius * Math.sin(maxAngle) + run * Math.cos(maxAngle),
    y,
    z: radius * (1 - Math.cos(maxAngle)) + run * Math.sin(maxAngle),
  }
}

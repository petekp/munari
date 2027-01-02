// Projected density — the exact 2×2 screen-space Jacobian of a plane under perspective.
//
// The law: a Surface's texture demand is the maximum singular value (σ_max)
// of the Jacobian mapping local CSS pixels to device pixels, evaluated at the
// plane's local centre and four corners. Bounding-sphere diagonal ratios ignore
// perspective foreshortening and aspect ratio, so a wide tilted card either
// wastes texels or blurs along its near edge.
//
// Ownership: the kernel owns the pure matrix math with zero runtime
// dependencies. The root binding (`surfaceMeshLod.ts`) calls this helper when
// choosing LOD tiers.

/** Inputs for evaluating the screen-space Jacobian of a local plane. */
export interface ProjectedDensityInput {
  /** Column-major 4×4 model-view-projection matrix. */
  readonly mvp: ArrayLike<number>
  /** Render-target width in device pixels. */
  readonly viewportWidth: number
  /** Render-target height in device pixels. */
  readonly viewportHeight: number
  /** The Surface's CSS width (the box its texture represents). */
  readonly widthCss: number
  /** The Surface's CSS height (the box its texture represents). */
  readonly heightCss: number
  /** Local geometry width in model space; defaults to `widthCss`. */
  readonly localWidth?: number
  /** Local geometry height in model space; defaults to `heightCss`. */
  readonly localHeight?: number
  /** Local geometry bounding-box center `[x, y, z]`; defaults to `[0, 0, 0]`. */
  readonly localCenter?: readonly [number, number, number]
}

/** Screen-space singular values and clipping status for a projected plane. */
export interface ProjectedDensity {
  /** Worst-case device pixels per CSS pixel across valid sample points. */
  readonly sigmaMax: number
  /** Smallest device pixels per CSS pixel across valid sample points. */
  readonly sigmaMin: number
  /** Maximum `sigmaMax / sigmaMin` ratio across valid sample points; `1` when isotropic or empty. */
  readonly anisotropy: number
  /** True when input was degenerate or any sample point sat at or behind `w <= 1e-4`. */
  readonly clipped: boolean
}

const CLIP_W_FLOOR = 1e-4
const SINGULAR_FLOOR = 1e-9

const DEGENERATE: ProjectedDensity = { sigmaMax: 0, sigmaMin: 0, anisotropy: 1, clipped: true }

interface SampleResult {
  readonly sMax: number
  readonly sMin: number
  readonly aniso: number
}

function inputsValid(input: ProjectedDensityInput): boolean {
  const { mvp, viewportWidth, viewportHeight, widthCss, heightCss, localWidth, localHeight, localCenter } = input
  if (
    !Number.isFinite(viewportWidth) || viewportWidth <= 0 ||
    !Number.isFinite(viewportHeight) || viewportHeight <= 0 ||
    !Number.isFinite(widthCss) || widthCss <= 0 ||
    !Number.isFinite(heightCss) || heightCss <= 0 ||
    mvp.length < 16
  ) return false
  if (localWidth !== undefined && (!Number.isFinite(localWidth) || localWidth <= 0)) return false
  if (localHeight !== undefined && (!Number.isFinite(localHeight) || localHeight <= 0)) return false
  if (localCenter && !localCenter.every((v) => Number.isFinite(v))) return false
  for (const idx of [0, 1, 3, 4, 5, 7, 8, 9, 11, 12, 13, 15]) {
    if (!Number.isFinite(mvp[idx])) return false
  }
  return true
}

function sampleSingularValues(
  mvp: ArrayLike<number>,
  x: number,
  y: number,
  z: number,
  halfViewW: number,
  halfViewH: number,
  scaleU: number,
  scaleV: number,
): SampleResult | null {
  const m0 = mvp[0] ?? 0
  const m1 = mvp[1] ?? 0
  const m3 = mvp[3] ?? 0
  const m4 = mvp[4] ?? 0
  const m5 = mvp[5] ?? 0
  const m7 = mvp[7] ?? 0
  const m8 = mvp[8] ?? 0
  const m9 = mvp[9] ?? 0
  const m11 = mvp[11] ?? 0
  const cx = m0 * x + m4 * y + m8 * z + (mvp[12] ?? 0)
  const cy = m1 * x + m5 * y + m9 * z + (mvp[13] ?? 0)
  const cw = m3 * x + m7 * y + m11 * z + (mvp[15] ?? 0)
  if (!Number.isFinite(cw) || cw <= CLIP_W_FLOOR) return null

  const invW2 = 1 / (cw * cw)
  const a = halfViewW * ((m0 * cw - cx * m3) * invW2) * scaleU
  const b = halfViewW * ((m4 * cw - cx * m7) * invW2) * scaleV
  const c = -halfViewH * ((m1 * cw - cy * m3) * invW2) * scaleU
  const d = -halfViewH * ((m5 * cw - cy * m7) * invW2) * scaleV

  const e = a * a + c * c
  const g = b * b + d * d
  const f = a * b + c * d
  const disc = Math.hypot(e - g, 2 * f)
  const sMax = Math.sqrt(Math.max(0, 0.5 * (e + g + disc)))
  const sMin = Math.sqrt(Math.max(0, 0.5 * (e + g - disc)))
  if (!Number.isFinite(sMax) || !Number.isFinite(sMin)) return null
  const aniso = sMin > SINGULAR_FLOOR ? sMax / sMin : (sMax > 0 ? Number.POSITIVE_INFINITY : 1)
  return { sMax, sMin, aniso }
}

/**
 * Evaluates the exact 2×2 screen-space Jacobian (via the rational quotient
 * rule on NDC `cx/cw`, `cy/cw`) at the centre and four corners of the plane
 * `z = localCenter[2]`, returning its singular-value bounds and anisotropy.
 */
export function projectedJacobianDensity(input: ProjectedDensityInput): ProjectedDensity {
  if (!inputsValid(input)) return DEGENERATE
  const { mvp, viewportWidth, viewportHeight, widthCss, heightCss } = input
  const localW = input.localWidth ?? widthCss
  const localH = input.localHeight ?? heightCss
  const [cx0, cy0, cz0] = input.localCenter ?? [0, 0, 0]
  const scaleU = localW / widthCss
  const scaleV = localH / heightCss
  const halfW = localW * 0.5
  const halfH = localH * 0.5
  const halfViewW = viewportWidth * 0.5
  const halfViewH = viewportHeight * 0.5

  const samples: readonly (readonly [number, number])[] = [
    [cx0, cy0],
    [cx0 - halfW, cy0 - halfH],
    [cx0 + halfW, cy0 - halfH],
    [cx0 - halfW, cy0 + halfH],
    [cx0 + halfW, cy0 + halfH],
  ]

  let maxSigma = 0
  let minSigma = Number.POSITIVE_INFINITY
  let maxAniso = 1
  let validCount = 0
  let clipped = false

  for (const [x, y] of samples) {
    const res = sampleSingularValues(mvp, x, y, cz0, halfViewW, halfViewH, scaleU, scaleV)
    if (!res) {
      clipped = true
      continue
    }
    if (res.sMax > maxSigma) maxSigma = res.sMax
    if (res.sMin < minSigma) minSigma = res.sMin
    if (res.aniso > maxAniso) maxAniso = res.aniso
    validCount++
  }

  if (validCount === 0) return DEGENERATE
  return { sigmaMax: maxSigma, sigmaMin: minSigma, anisotropy: maxAniso, clipped }
}

/** Convenience wrapper returning the worst-case projected texel demand (`sigmaMax`). */
export function projectedTexelDemand(input: ProjectedDensityInput): number {
  return projectedJacobianDensity(input).sigmaMax
}

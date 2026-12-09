import { describe, expect, it } from 'vitest'
import {
  FISHEYE_DEFAULTS,
  FISHEYE_MESH_TOLERANCE_PX,
  fisheyeDisplace,
  fisheyeDisplaceX,
  fisheyeMeshSegments,
  fisheyeScale,
  fisheyeSource,
} from './fisheyeLaw'

const P = FISHEYE_DEFAULTS
const A = P.amplitude
const R = P.radius

describe('the lens is anchored at its focus', () => {
  it('the focus is a fixed point at any amplitude', () => {
    for (const focus of [0, 57, 176, 352]) {
      for (const amp of [1, 1.5, 2, 3]) {
        expect(fisheyeDisplace(focus, focus, amp, P)).toBeCloseTo(focus, 10)
      }
    }
  })

  it('amplitude 1 is the identity everywhere', () => {
    for (let y = -50; y <= 400; y += 13) {
      expect(fisheyeDisplace(y, 176, 1, P)).toBeCloseTo(y, 10)
    }
  })

  it('the inserted height splits evenly above and below the focus', () => {
    const focus = 176
    const up = focus - fisheyeDisplace(focus - R, focus, A, P)
    const down = fisheyeDisplace(focus + R, focus, A, P) - focus
    expect(up).toBeCloseTo(R + ((A - 1) * R) / 2, 8)
    expect(down).toBeCloseTo(R + ((A - 1) * R) / 2, 8)
  })

  it('beyond the rim, displacement is pure translation by (A−1)·R/2', () => {
    const focus = 176
    const shift = ((A - 1) * R) / 2
    // 60px at the defaults — nearly three of the scene's 22px rows,
    // which is what makes the gate's flat-pose counter-click land on a
    // different row. This is the teeth of instruments/fisheye-pointer;
    // changing radius or amplitude means re-deriving that margin.
    expect(shift).toBe(60)
    for (const y of [focus - R - 1, focus - 300, focus + R + 1, focus + 300]) {
      const expected = y + (y > focus ? shift : -shift)
      expect(fisheyeDisplace(y, focus, A, P)).toBeCloseTo(expected, 8)
    }
  })
})

describe('the lens preserves order and magnifies what it claims', () => {
  it('is strictly increasing across the whole span', () => {
    const focus = 176
    let prev = fisheyeDisplace(-200, focus, A, P)
    for (let y = -199; y <= 552; y++) {
      const next = fisheyeDisplace(y, focus, A, P)
      expect(next).toBeGreaterThan(prev)
      prev = next
    }
  })

  it('local magnification at the focus is the amplitude', () => {
    const focus = 176
    const eps = 1e-4
    const slope =
      (fisheyeDisplace(focus + eps, focus, A, P) -
        fisheyeDisplace(focus - eps, focus, A, P)) /
      (2 * eps)
    expect(slope).toBeCloseTo(A, 5)
    expect(fisheyeScale(focus, focus, A, P)).toBeCloseTo(A, 10)
  })

  it('reaches the rim at scale 1 with no kink', () => {
    const focus = 176
    expect(fisheyeScale(focus + R, focus, A, P)).toBe(1)
    // C¹ at the rim: the slope just inside matches the slope outside.
    const eps = 1e-3
    const inside =
      (fisheyeDisplace(focus + R - eps, focus, A, P) -
        fisheyeDisplace(focus + R - 2 * eps, focus, A, P)) /
      eps
    expect(inside).toBeCloseTo(1, 4)
  })
})

describe('the x spread keeps magnification uniform', () => {
  const center = 170
  const focus = 176

  it('the centerline is a fixed column at any amplitude and any y', () => {
    for (const y of [0, 100, 176, 300]) {
      for (const amp of [1, 1.5, 2]) {
        expect(fisheyeDisplaceX(center, y, center, focus, amp, P)).toBeCloseTo(center, 10)
      }
    }
  })

  it('horizontal scale equals vertical scale at every y — the legibility law', () => {
    const eps = 1e-4
    for (const y of [focus, focus + 40, focus + 100, focus + 119]) {
      const hScale =
        (fisheyeDisplaceX(center + 50 + eps, y, center, focus, A, P) -
          fisheyeDisplaceX(center + 50 - eps, y, center, focus, A, P)) /
        (2 * eps)
      const vScale =
        (fisheyeDisplace(y + eps, focus, A, P) - fisheyeDisplace(y - eps, focus, A, P)) /
        (2 * eps)
      expect(hScale).toBeCloseTo(vScale, 4)
    }
  })

  it('beyond the rim, x is untouched', () => {
    for (const y of [focus - R - 1, focus + R + 1, focus + 400]) {
      expect(fisheyeDisplaceX(300, y, center, focus, A, P)).toBe(300)
    }
  })
})

describe('the inverse', () => {
  it('round-trips through the forward map to sub-pixel precision', () => {
    const focus = 176
    for (let y = -100; y <= 452; y += 7) {
      const screen = fisheyeDisplace(y, focus, A, P)
      expect(fisheyeSource(screen, focus, A, P)).toBeCloseTo(y, 4)
    }
  })
})

type Placement = (x: number, y: number) => readonly [number, number]

const BARYCENTRIC_STEPS = 2

function largestMeshGap(
  size: readonly [number, number],
  segments: readonly [number, number],
  place: Placement,
): number {
  const [w, h] = size
  const [nx, ny] = segments
  let largest = 0
  const triangleGap = (corners: readonly (readonly [number, number])[]) => {
    const placed = corners.map(([x, y]) => place(x, y))
    for (let i = 0; i <= BARYCENTRIC_STEPS; i++) {
      for (let j = 0; i + j <= BARYCENTRIC_STEPS; j++) {
        const weights = [i / BARYCENTRIC_STEPS, j / BARYCENTRIC_STEPS, 1 - (i + j) / BARYCENTRIC_STEPS]
        let cx = 0
        let cy = 0
        let px = 0
        let py = 0
        weights.forEach((weight, k) => {
          const corner = corners[k]
          const at = placed[k]
          if (!corner || !at) throw new Error('a triangle needs three corners')
          cx += weight * corner[0]
          cy += weight * corner[1]
          px += weight * at[0]
          py += weight * at[1]
        })
        const [tx, ty] = place(cx, cy)
        largest = Math.max(largest, Math.hypot(tx - px, ty - py))
      }
    }
  }
  for (let iy = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++) {
      const x0 = (ix * w) / nx
      const x1 = ((ix + 1) * w) / nx
      const y0 = (iy * h) / ny
      const y1 = ((iy + 1) * h) / ny
      const topLeft = [x0, y0] as const
      const topRight = [x1, y0] as const
      const bottomLeft = [x0, y1] as const
      const bottomRight = [x1, y1] as const
      triangleGap([topLeft, bottomLeft, topRight])
      triangleGap([topRight, bottomLeft, bottomRight])
      triangleGap([topLeft, bottomLeft, bottomRight])
      triangleGap([topLeft, bottomRight, topRight])
    }
  }
  return largest
}

describe('a lens mesh carries the law between its vertices', () => {
  it('the gap measure reads zero for an affine placement and w·h·k/4 for a bilinear one', () => {
    const affine: Placement = (x, y) => [3 + 1.5 * x - 0.25 * y, 2 * y + 0.5 * x]
    expect(largestMeshGap([120, 80], [3, 4], affine)).toBeCloseTo(0, 9)
    const k = 0.02
    const bilinear: Placement = (x, y) => [x + k * x * y, y]
    expect(largestMeshGap([120, 80], [3, 4], bilinear)).toBeCloseTo((40 * 20 * k) / 4, 9)
  })

  it('a vertical lens sized by fisheyeMeshSegments stays within tolerance wherever the focus sits', () => {
    const lenses = [P, { radius: 120, amplitude: 0.5 }, { radius: 60, amplitude: 3 }]
    for (const size of [[340, 652], [360, 652], [600, 400]] as const) {
      const [w, h] = size
      for (const lensParams of lenses) {
        const segments = fisheyeMeshSegments(w, h, lensParams)
        for (const focus of [h / 3, h / 2 + 7.3]) {
          const lens: Placement = (x, y) => [
            fisheyeDisplaceX(x, y, w / 2, focus, lensParams.amplitude, lensParams),
            fisheyeDisplace(y, focus, lensParams.amplitude, lensParams),
          ]
          expect(largestMeshGap(size, segments, lens)).toBeLessThanOrEqual(FISHEYE_MESH_TOLERANCE_PX)
        }
      }
    }
  })

  it('a horizontal lens sized by fisheyeMeshSegments stays within tolerance wherever the focus sits', () => {
    const size = [560, 84] as const
    const [w, h] = size
    const [across, along] = fisheyeMeshSegments(h, w, P)
    for (const focus of [w / 3, w / 2 + 7.3]) {
      const lens: Placement = (x, y) => [
        fisheyeDisplace(x, focus, A, P),
        fisheyeDisplaceX(y, x, h / 2, focus, A, P),
      ]
      expect(largestMeshGap(size, [along, across], lens)).toBeLessThanOrEqual(FISHEYE_MESH_TOLERANCE_PX)
    }
  })

  it('a flat lens needs a single segment across', () => {
    expect(fisheyeMeshSegments(340, 652, { radius: 120, amplitude: 1 })[0]).toBe(1)
  })
})

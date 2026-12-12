// Silhouette shadow projection — the planar matrix that flattens a card onto
// `z = 0` along the key light, and the crop box the silhouette mask covers.
//
// The law: the crop box holds every point of the card's projected silhouette,
// with room for vertices a manifest moves on the GPU and for the blur's tails,
// so the mask never clips a shadow it should draw.
//
// Ownership: `surfaceSilhouetteShadow.ts` draws and blurs the mask inside
// this box; this module owns only the arithmetic.

import type { Mat4 } from './math'
import type { GpuGeometry, ShadowLight } from './webgpu'

// Conservative displacement pad outside card bounds when manifest `displace`
// runs on the GPU beyond static `cardGeo.bounds`, combined with `3.2 * sigma` blur tails.
const MAX_SHADER_XY_PAD_PX = 48
const MAX_SHADER_Z_PAD_PX = 96
const BLUR_CROP_SIGMAS = 3.2

export function buildPlanarShadowMatrix(light: ShadowLight, out: Float32Array): void {
  out.fill(0)
  const [lx, ly, lz] = light
  out[0] = lz
  out[5] = lz
  out[8] = -lx
  out[9] = -ly
  out[11] = -1
  out[15] = lz
}

export function writeOrthoZeroToOne(minX: number, maxX: number, minY: number, maxY: number, out: Float32Array): void {
  out.fill(0)
  const w = Math.max(1, maxX - minX)
  const h = Math.max(1, maxY - minY)
  out[0] = 2 / w
  out[5] = 2 / h
  out[10] = 1 / 1000
  out[12] = -(maxX + minX) / w
  out[13] = -(maxY + minY) / h
  out[14] = 0.5
  out[15] = 1
}

export function computeCropBounds(
  size: readonly [number, number],
  cardGeo: GpuGeometry,
  worldMat: Mat4,
  light: ShadowLight,
  sigma: number,
): readonly [number, number, number, number] {
  const hw = size[0] * 0.5 + MAX_SHADER_XY_PAD_PX
  const hh = size[1] * 0.5 + MAX_SHADER_XY_PAD_PX
  const minXBound = Math.min(-hw, cardGeo.bounds.minX)
  const maxXBound = Math.max(hw, cardGeo.bounds.maxX)
  const minYBound = Math.min(-hh, cardGeo.bounds.minY)
  const maxYBound = Math.max(hh, cardGeo.bounds.maxY)
  const minZBound = Math.min(-MAX_SHADER_Z_PAD_PX, cardGeo.bounds.minZ)
  const maxZBound = Math.max(MAX_SHADER_Z_PAD_PX, cardGeo.bounds.maxZ)
  const pad = Math.max(16, sigma * BLUR_CROP_SIGMAS)
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity

  for (const x of [minXBound, maxXBound]) {
    for (const y of [minYBound, maxYBound]) {
      for (const z of [minZBound, maxZBound]) {
        const wx = worldMat[0]! * x + worldMat[4]! * y + worldMat[8]! * z + worldMat[12]!
        const wy = worldMat[1]! * x + worldMat[5]! * y + worldMat[9]! * z + worldMat[13]!
        const wz = worldMat[2]! * x + worldMat[6]! * y + worldMat[10]! * z + worldMat[14]!
        const denom = Math.max(20, light[2] - wz)
        const t = wz / denom
        const px = wx + t * (wx - light[0])
        const py = wy + t * (wy - light[1])
        if (px < minX) minX = px
        if (px > maxX) maxX = px
        if (py < minY) minY = py
        if (py > maxY) maxY = py
      }
    }
  }
  return [minX - pad, maxX + pad, minY - pad, maxY + pad]
}

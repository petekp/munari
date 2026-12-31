// Projected density — the 2×2 screen-space Jacobian must agree with texelDemand
// on calibrated flat planes and track perspective foreshortening/anisotropy on
// tilted and wide quads without failing on clipped or degenerate inputs.
import { describe, expect, it } from 'vitest'

import { cameraDistance, projectedJacobianDensity, projectedTexelDemand, texelDemand } from '@munari/core'

function perspectiveZeroToOne(fovDeg: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan((fovDeg * Math.PI) / 360)
  const nf = 1 / (near - far)
  const out = new Float32Array(16)
  out[0] = f / aspect
  out[5] = f
  out[10] = far * nf
  out[11] = -1
  out[14] = near * far * nf
  return out
}

function orthographic(left: number, right: number, bottom: number, top: number, near: number, far: number): Float32Array {
  const out = new Float32Array(16)
  out[0] = 2 / (right - left)
  out[5] = 2 / (top - bottom)
  out[10] = 1 / (near - far)
  out[12] = -(right + left) / (right - left)
  out[13] = -(top + bottom) / (top - bottom)
  out[14] = near / (near - far)
  out[15] = 1
  return out
}

function mulMat4(a: ArrayLike<number>, b: ArrayLike<number>): Float32Array {
  const out = new Float32Array(16)
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0
      for (let k = 0; k < 4; k++) sum += (a[k * 4 + row] ?? 0) * (b[col * 4 + k] ?? 0)
      out[col * 4 + row] = sum
    }
  }
  return out
}

function modelMatrix(tx: number, ty: number, tz: number, ry: number, sx = 1, sy = 1): Float32Array {
  const c = Math.cos(ry)
  const s = Math.sin(ry)
  const out = new Float32Array(16)
  out[0] = c * sx
  out[2] = -s * sx
  out[5] = sy
  out[8] = s
  out[10] = c
  out[12] = tx
  out[13] = ty
  out[14] = tz
  out[15] = 1
  return out
}

const VIEW_W = 1280
const VIEW_H = 720
const DPR = 2
const FOV = 42
const CAM_Z = cameraDistance(VIEW_H, FOV)
const PROJ = perspectiveZeroToOne(FOV, VIEW_W / VIEW_H, 1, CAM_Z * 4)
const VIEW = modelMatrix(0, 0, -CAM_Z, 0)
const VIEW_PROJ = mulMat4(PROJ, VIEW)

describe('projectedJacobianDensity', () => {
  it('matches texelDemand on calibrated flat perspective planes at z = 0 and z = 96', () => {
    for (const z of [0, 96]) {
      const mvp = mulMat4(VIEW_PROJ, modelMatrix(0, 0, z, 0))
      const res = projectedJacobianDensity({
        mvp,
        viewportWidth: VIEW_W * DPR,
        viewportHeight: VIEW_H * DPR,
        widthCss: 320,
        heightCss: 200,
      })
      const expected = texelDemand(DPR, CAM_Z, z)
      expect(res.clipped).toBe(false)
      expect(res.sigmaMax).toBeCloseTo(expected, 5)
      expect(res.sigmaMin).toBeCloseTo(expected, 5)
      expect(res.anisotropy).toBeCloseTo(1, 5)
      expect(projectedTexelDemand({
        mvp,
        viewportWidth: VIEW_W * DPR,
        viewportHeight: VIEW_H * DPR,
        widthCss: 320,
        heightCss: 200,
      })).toBe(res.sigmaMax)
    }
  })

  it('matches exact uniform density under orthographic projection', () => {
    const scale = 1.5
    const ortho = orthographic(-VIEW_W / 2, VIEW_W / 2, -VIEW_H / 2, VIEW_H / 2, -500, 500)
    const mvp = mulMat4(ortho, modelMatrix(40, -20, 0, 0, scale, scale))
    const res = projectedJacobianDensity({
      mvp,
      viewportWidth: VIEW_W * DPR,
      viewportHeight: VIEW_H * DPR,
      widthCss: 400,
      heightCss: 240,
    })
    expect(res.clipped).toBe(false)
    expect(res.sigmaMax).toBeCloseTo(DPR * scale, 6)
    expect(res.sigmaMin).toBeCloseTo(DPR * scale, 6)
    expect(res.anisotropy).toBeCloseTo(1, 6)
  })

  it('tracks near-edge magnification and anisotropy on a perspective-tilted plane', () => {
    const mvp = mulMat4(VIEW_PROJ, modelMatrix(0, 0, 0, Math.PI / 4))
    const wide = projectedJacobianDensity({
      mvp,
      viewportWidth: VIEW_W * DPR,
      viewportHeight: VIEW_H * DPR,
      widthCss: 600,
      heightCss: 120,
    })
    const narrow = projectedJacobianDensity({
      mvp,
      viewportWidth: VIEW_W * DPR,
      viewportHeight: VIEW_H * DPR,
      widthCss: 120,
      heightCss: 120,
    })
    expect(wide.clipped).toBe(false)
    expect(wide.sigmaMax).toBeGreaterThan(DPR)
    expect(wide.sigmaMax).toBeGreaterThan(narrow.sigmaMax)
    expect(wide.sigmaMin).toBeLessThan(wide.sigmaMax)
    expect(wide.anisotropy).toBeGreaterThan(1.2)
  })

  it('maps unit local planes identically to CSS-sized planes when localWidth/localHeight are provided', () => {
    const widthCss = 480
    const heightCss = 180
    const cssMvp = mulMat4(VIEW_PROJ, modelMatrix(30, -15, 64, 0.35))
    const unitMvp = mulMat4(VIEW_PROJ, modelMatrix(30, -15, 64, 0.35, widthCss, heightCss))
    const fromCss = projectedJacobianDensity({
      mvp: cssMvp,
      viewportWidth: VIEW_W * DPR,
      viewportHeight: VIEW_H * DPR,
      widthCss,
      heightCss,
    })
    const fromUnit = projectedJacobianDensity({
      mvp: unitMvp,
      viewportWidth: VIEW_W * DPR,
      viewportHeight: VIEW_H * DPR,
      widthCss,
      heightCss,
      localWidth: 1,
      localHeight: 1,
    })
    expect(fromUnit.sigmaMax).toBeCloseTo(fromCss.sigmaMax, 5)
    expect(fromUnit.sigmaMin).toBeCloseTo(fromCss.sigmaMin, 5)
    expect(fromUnit.anisotropy).toBeCloseTo(fromCss.anisotropy, 5)
  })

  it('handles partially and fully clipped planes safely', () => {
    const partialMvp = mulMat4(VIEW_PROJ, modelMatrix(0, 0, CAM_Z - 10, Math.PI / 4))
    const partial = projectedJacobianDensity({
      mvp: partialMvp,
      viewportWidth: VIEW_W * DPR,
      viewportHeight: VIEW_H * DPR,
      widthCss: 600,
      heightCss: 200,
    })
    expect(partial.clipped).toBe(true)
    expect(Number.isFinite(partial.sigmaMax)).toBe(true)
    expect(partial.sigmaMax).toBeGreaterThan(0)

    const behindMvp = mulMat4(VIEW_PROJ, modelMatrix(0, 0, CAM_Z + 200, 0))
    const behind = projectedJacobianDensity({
      mvp: behindMvp,
      viewportWidth: VIEW_W * DPR,
      viewportHeight: VIEW_H * DPR,
      widthCss: 300,
      heightCss: 200,
    })
    expect(behind.clipped).toBe(true)
    expect(behind.sigmaMax).toBe(0)
    expect(behind.sigmaMin).toBe(0)
    expect(behind.anisotropy).toBe(1)
  })

  it('returns a safe degenerate result for zero, negative, non-finite, or short inputs', () => {
    const mvp = mulMat4(VIEW_PROJ, modelMatrix(0, 0, 0, 0))
    const nanMvp = new Float32Array(mvp)
    nanMvp[0] = Number.NaN
    for (const bad of [
      { viewportWidth: 0 },
      { viewportWidth: Number.NaN },
      { viewportHeight: -10 },
      { widthCss: 0 },
      { heightCss: -1 },
      { localWidth: 0 },
      { localHeight: Number.NaN },
      { localCenter: [0, 0, Number.POSITIVE_INFINITY] as const },
      { mvp: new Float32Array(8) },
      { mvp: nanMvp },
    ]) {
      const res = projectedJacobianDensity({
        mvp,
        viewportWidth: VIEW_W,
        viewportHeight: VIEW_H,
        widthCss: 300,
        heightCss: 200,
        ...bad,
      })
      expect(res).toEqual({ sigmaMax: 0, sigmaMin: 0, anisotropy: 1, clipped: true })
    }
  })

  it('respects localCenter for offset geometries', () => {
    const widthCss = 320
    const heightCss = 200
    const movedMesh = projectedJacobianDensity({
      mvp: mulMat4(VIEW_PROJ, modelMatrix(0, 0, 240, 0)),
      viewportWidth: VIEW_W * DPR,
      viewportHeight: VIEW_H * DPR,
      widthCss,
      heightCss,
    })
    const offsetGeom = projectedJacobianDensity({
      mvp: mulMat4(VIEW_PROJ, modelMatrix(0, 0, 0, 0)),
      viewportWidth: VIEW_W * DPR,
      viewportHeight: VIEW_H * DPR,
      widthCss,
      heightCss,
      localCenter: [0, 0, 240],
    })
    expect(offsetGeom.sigmaMax).toBeCloseTo(movedMesh.sigmaMax, 5)
    expect(offsetGeom.sigmaMin).toBeCloseTo(movedMesh.sigmaMin, 5)
  })
})

// Finish frame — the directions a finish is lit in: the front of the plane and
// its texture's U axis, in world space. Flat, they come from the model matrix.
// Bent, they come from the drawn triangle, and a curve blends its front across
// the triangles by the plane's own vertex directions.
//
// The three.js twin is packages/react/src/primitives/surface/finishNormals.ts.
// Which vertices are curves is decided in surfaceNormalLaw.ts there, for both.

import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import type { ExtraAttributeDef } from './author'

/**
 * The direction a Surface's plane faces at each vertex, in the plane's own
 * frame, with how far it may blend across the triangles there in `w`: 1 on a
 * curve, 0 at a crease. List it in a material's `extraAttributes` and read it
 * in `vertex` as `normal: d.location(15, d.vec4f)`. The Surface fills it, so a
 * scene sets nothing. It follows `deform`, not vertices a material's own vertex
 * shader moves. Location 15 is the last one every WebGPU device has, which
 * leaves the scene's slots free.
 */
export const PLANE_NORMAL_ATTRIBUTE: ExtraAttributeDef & { readonly source: 'plane' } = {
  name: 'normal',
  location: 15,
  format: 'float32x4',
  stride: 16,
  source: 'plane',
  layout: tgpu.vertexLayout((n) => d.disarrayOf(d.vec4f, n)),
}

const FinishFrame = d.struct({ right: d.vec3f, out: d.vec3f })

/** Geometric front normal and texture-U tangent of the triangle being shaded, in world space. */
export const finishSurfaceFrame = tgpu.fn([d.vec3f, d.vec2f, d.mat4x4f, d.bool], FinishFrame)((world, uv, model, deformed) => {
  'use gpu'
  if (deformed) {
    const dx = std.dpdx(world)
    const dy = std.dpdy(world)
    const duvX = std.dpdx(uv)
    const duvY = std.dpdy(uv)
    const det = duvX.x * duvY.y - duvX.y * duvY.x
    const normal = std.cross(dx, dy)
    const tangent = dx.mul(duvY.y).sub(dy.mul(duvX.y))
    if (det !== 0 && std.dot(normal, normal) > 0 && std.dot(tangent, tangent) > 0) {
      const orientation = std.sign(det)
      // Reflections reverse triangle winding; the rigid finish keeps its authored front direction.
      const mx = model.mul(d.vec4f(1.0, 0.0, 0.0, 0.0)).xyz
      const my = model.mul(d.vec4f(0.0, 1.0, 0.0, 0.0)).xyz
      const mz = model.mul(d.vec4f(0.0, 0.0, 1.0, 0.0)).xyz
      const mirrored = std.dot(std.cross(mx, my), mz) < 0.0
      const out = std.normalize(normal).mul(std.select(orientation, -orientation, mirrored))
      const right = std.normalize(tangent).mul(orientation)
      return FinishFrame({ right, out })
    }
  }
  const out = std.normalize(model.mul(d.vec4f(0.0, 0.0, 1.0, 0.0)).xyz)
  const right = std.normalize(model.mul(d.vec4f(1.0, 0.0, 0.0, 0.0)).xyz)
  return FinishFrame({ right, out })
})

/**
 * `PLANE_NORMAL_ATTRIBUTE` in world space, for `finishSmoothFrame`. The
 * direction is weighted by its smoothness, so a crease adds nothing to the
 * blend across a triangle.
 */
export const finishWorldNormal = tgpu.fn([d.vec4f, d.mat4x4f], d.vec4f)((normal, model) => {
  'use gpu'
  const mx = model.mul(d.vec4f(1.0, 0.0, 0.0, 0.0)).xyz
  const my = model.mul(d.vec4f(0.0, 1.0, 0.0, 0.0)).xyz
  const mz = model.mul(d.vec4f(0.0, 0.0, 1.0, 0.0)).xyz
  // The cofactor matrix is the inverse transpose times the determinant, so it keeps a normal square to a scaled plane.
  const turned = std.cross(my, mz).mul(normal.x).add(std.cross(mz, mx).mul(normal.y)).add(std.cross(mx, my).mul(normal.z))
  const mirrored = std.dot(std.cross(mx, my), mz) < 0.0
  const scale = std.select(normal.w, -normal.w, mirrored) / std.max(std.length(turned), d.f32(1e-12))
  return d.vec4f(turned.mul(scale), normal.w)
})

/**
 * `finishSurfaceFrame`, with its normal blended across the triangles of a
 * curve. `normal` is `finishWorldNormal` interpolated: what it lacks of full
 * smoothness, the triangle's own direction fills, so a fold stays sharp.
 */
export const finishSmoothFrame = tgpu.fn([d.vec3f, d.vec2f, d.mat4x4f, d.bool, d.vec4f], FinishFrame)((world, uv, model, deformed, normal) => {
  'use gpu'
  const face = finishSurfaceFrame(world, uv, model, deformed)
  if (!deformed) return face
  const blended = normal.xyz.add(face.out.mul(1.0 - normal.w))
  if (std.dot(blended, blended) < 1e-6) return face
  const out = std.normalize(blended)
  const along = face.right.sub(out.mul(std.dot(out, face.right)))
  if (std.dot(along, along) < 1e-6) return face
  return FinishFrame({ right: std.normalize(along), out })
})

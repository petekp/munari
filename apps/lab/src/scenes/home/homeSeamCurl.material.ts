// Seam curl material — lights the part of a Surface that curls up past a
// vertical seam, and leaves the flat part exactly as the capture drew it.
//
// The CPU deform in homeSeamCurlLaw.ts moves the vertices; this shade
// recomputes the same curl angle from uv so the normal is analytic rather
// than faceted per triangle. Both diffuse and specular are taken relative to
// a flat sheet under the same light, so left of the seam the factor is 1 and
// the drawn pixels match the page copy.

import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import tgpu from 'typegpu'
import {
  SurfaceFragmentIn,
  createMaterialUniformLayout,
  defineGpuMaterial,
  surfaceLayout,
} from '@petepetrash/munari-cli/author'

export const SeamCurlUniforms = d.struct({
  // [seamX in local px from the centre, radius px, max angle rad, on 0|1]
  curl: d.vec4f,
  // [x, y, z] world px of the key light, w = specular strength
  light: d.vec4f,
})

const customLayout = createMaterialUniformLayout(SeamCurlUniforms)

const shade = tgpu.fn([SurfaceFragmentIn], d.vec4f)((ctx) => {
  'use gpu'
  const frame = surfaceLayout.$.frame
  const u = customLayout.$.u
  const x = (ctx.uv.x - 0.5) * frame.size.x
  const past = std.max(x - u.curl.x, d.f32(0.0))
  const theta = std.min(past / std.max(u.curl.y, d.f32(1.0)), u.curl.z) * u.curl.w
  const localN = d.vec3f(-std.sin(theta), 0.0, std.cos(theta))
  const n = std.normalize(frame.modelWorld.mul(d.vec4f(localN, 0.0)).xyz)
  const flatN = std.normalize(frame.modelWorld.mul(d.vec4f(0.0, 0.0, 1.0, 0.0)).xyz)

  const L = std.normalize(u.light.xyz.sub(ctx.worldPos))
  const V = std.normalize(d.vec3f(0.0, 0.0, frame.camera.x).sub(ctx.worldPos))
  const H = std.normalize(L.add(V))

  const diffuse = (0.45 + 0.55 * std.max(std.dot(n, L), d.f32(0.0))) /
    std.max(0.45 + 0.55 * std.max(std.dot(flatN, L), d.f32(0.0)), d.f32(1e-3))
  const spec = std.max(
    std.pow(std.max(std.dot(n, H), d.f32(0.0)), d.f32(48.0)) -
      std.pow(std.max(std.dot(flatN, H), d.f32(0.0)), d.f32(48.0)),
    d.f32(0.0),
  ) * u.light.w
  // The underside of the curl faces away from the key; a cool ambient keeps it legible.
  const rgb = ctx.color.mul(std.clamp(diffuse, d.f32(0.55), d.f32(1.15))).add(d.vec3f(spec))
  return d.vec4f(rgb, ctx.alpha)
})

export default defineGpuMaterial({
  name: 'home-seam-curl',
  doubleSided: true,
  depthTest: true,
  depthWrite: true,
  uniforms: {
    schema: SeamCurlUniforms,
    layout: customLayout,
    initial: {
      curl: [0, 90, 1.0, 0],
      light: [-300, 300, 700, 0.6],
    },
    sampleValue: {
      curl: [20, 90, 1.0, 1],
      light: [-200, 240, 600, 0.6],
    },
  },
  shade,
})

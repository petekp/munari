// Suck copy material — pulls a captured DOM block along a twisted, bowed arc
// toward the cursor with radial vertex lag, tangent normal lighting, and
// post-encode premultiplied exit fade.

import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import {
  createMaterialUniformLayout,
  defineManifestMaterial,
  sampleSurfaceLinear,
  srgbOetf,
  surfaceLayout,
  surfaceRadiusMask,
} from '@petepetrash/munari-cli/author'

const CopyUniformsSchema = d.struct({
  cursor: d.vec2f,
  sway: d.vec2f,
  // [t, span, twist, arc]
  paramsA: d.vec4f,
  // [lag, diffuse, specPow, specGain]
  paramsB: d.vec4f,
})

const uniformsLayout = createMaterialUniformLayout(CopyUniformsSchema)

const vertex = tgpu.vertexFn({
  in: {
    position: d.location(0, d.vec3f),
    uv: d.location(1, d.vec2f),
  },
  out: {
    pos: d.builtin.position,
    uv: d.vec2f,
    normal: d.vec3f,
  },
})((input) => {
  'use gpu'
  const frame = surfaceLayout.$.frame
  const u = uniformsLayout.$.u
  const tVal = u.paramsA.x
  const span = std.max(u.paramsA.y, 1e-4)
  const twist = u.paramsA.z
  const arc = u.paramsA.w
  const lag = u.paramsB.x

  const rel0 = input.position.xy.sub(u.cursor)
  const dist = std.length(rel0)
  const reach = dist / span
  const denom = std.max(d.f32(1.0) - lag, 1e-3)
  const tLocal = std.clamp((tVal - lag * reach) / denom, d.f32(0.0), d.f32(1.0))
  const ease = tLocal * tLocal * (d.f32(3.0) - d.f32(2.0) * tLocal)

  const ang = ease * twist * (d.f32(1.0) - std.clamp(reach, d.f32(0.0), d.f32(1.0)))
  const ca = std.cos(ang)
  const sa = std.sin(ang)
  const rel = d.vec2f(rel0.x * ca - rel0.y * sa, rel0.x * sa + rel0.y * ca)

  const easeSlope = (tLocal * (d.f32(1.0) - tLocal) * 6.0 * lag) / (span * denom)
  const bowSlope = std.cos(ease * Math.PI) * Math.PI * easeSlope
  const radialScale = d.f32(1.0) - ease + dist * easeSlope
  const safeDist = std.max(dist, 1e-3)
  const dir = std.select(d.vec2f(0.0), rel.div(safeDist), dist > 1e-3)
  const deformedN = d.vec3f(
    arc * bowSlope * dir.x,
    arc * bowSlope * dir.y,
    radialScale - bowSlope * std.dot(u.sway, dir),
  )
  const lenSq = std.dot(deformedN, deformedN)
  const normal = std.select(d.vec3f(0.0, 0.0, 1.0), std.normalize(deformedN), lenSq > 1e-12)

  const bow = std.sin(ease * Math.PI)
  const xy = u.cursor.add(rel.mul(d.f32(1.0) - ease)).add(u.sway.mul(bow))
  const posWorld = d.vec4f(xy.x, xy.y, bow * arc, 1.0)
  return {
    pos: frame.mvp.mul(posWorld),
    uv: input.uv,
    normal,
  }
})

const fragment = tgpu.fragmentFn({
  in: {
    uv: d.vec2f,
    normal: d.vec3f,
  },
  out: d.vec4f,
})((input) => {
  'use gpu'
  const frame = surfaceLayout.$.frame
  const u = uniformsLayout.$.u
  const c = sampleSurfaceLinear(input.uv)
  const lightDir = std.normalize(d.vec3f(-0.34, 0.52, 0.78))
  const n = std.normalize(input.normal)
  const facing = std.dot(n, lightDir)
  const diffCap = u.paramsB.y
  const specPow = u.paramsB.z
  const specGain = u.paramsB.w
  const lit = std.clamp((facing - lightDir.z) * 0.5, -diffCap, diffCap)
  const spec =
    std.pow(std.max(facing, 1e-4), specPow) - std.pow(std.max(lightDir.z, 1e-4), specPow)
  const straight = c.rgb.add(d.vec3f(lit + std.clamp(spec, d.f32(0.0), d.f32(1.0)) * specGain))

  const mask = surfaceRadiusMask(input.uv, frame.size, frame.radii)
  const baseAlpha = c.a * mask
  const exit = d.f32(1.0) - std.smoothstep(d.f32(0.72), d.f32(1.0), u.paramsA.x)
  const finalAlpha = baseAlpha * exit
  if (finalAlpha < 0.004) std.discard()
  const encoded = srgbOetf(std.clamp(straight, d.vec3f(0.0), d.vec3f(1.0)))
  return d.vec4f(encoded.mul(baseAlpha).mul(exit), finalAlpha)
})

export default defineManifestMaterial({
  name: 'suck-copy',
  sampleViewFormat: 'rgba8unorm',
  doubleSided: true,
  depthTest: true,
  depthWrite: false,
  deformsVertices: true,
  uniforms: {
    schema: CopyUniformsSchema,
    layout: uniformsLayout,
    initial: {
      cursor: [0, 0],
      sway: [0, 0],
      paramsA: [0, 420, 2.6, 90],
      paramsB: [0.42, 0.1, 48, 0.85],
    },
  },
  vertex,
  fragment,
})

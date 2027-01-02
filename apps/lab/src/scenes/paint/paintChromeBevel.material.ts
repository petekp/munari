// Paint chrome bevel material — reifies flat Windows 95 UI panels into real
// point-lit 3D molded plastic, anodized title bars, and glossy enamel swatches
// using a DOM-measured heightfield/normal/AO map (`@group(1)` `bevelTex`).
//
// The law: zero fragment loops (`shader-loops/no-fragment-loop`). Cast
// micro-shadows use two directional taps along `L` toward higher elevations in
// `bevelTex`. Flat `#c0c0c0` faces preserve classic Win95 tone while chamfer
// slopes catch crisp diffuse, GGX specular, and rim highlights from the shared
// `SurfaceLight`.
//
// Ownership: `PaintChromePanel.tsx` feeds `bevelTex` from
// `paintChromeHeightfield.ts` and compiles via `npm run munari -- compile`.

import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import {
  SurfaceFragmentIn,
  defineGpuMaterial,
  surfaceLayout,
} from '@petepetrash/munari-cli/author'

export const ChromeBevelUniformsSchema = d.struct({
  // [roughness, gloss, bevelStrength, depthPx]
  surfaceParams: d.vec4f,
  // [shadowStrength, aoStrength, grainStrength, rimStrength]
  shadingParams: d.vec4f,
  // [attenMix, bevelContrastMult, 0, 0]
  lightParams: d.vec4f,
})

const extraLayout = tgpu
  .bindGroupLayout({
    u: { uniform: ChromeBevelUniformsSchema },
    bevelSamp: { sampler: 'filtering' },
    bevelTex: { texture: d.texture2d(d.f32) },
  })
  .$idx(1)

const hash21 = tgpu.fn([d.vec2f], d.f32)((p) => {
  'use gpu'
  const q = std.fract(p.mul(d.vec2f(123.34, 456.21)))
  const r = q.add(std.dot(q, q.add(d.vec2f(45.32))))
  return std.fract(r.x * r.y)
})

const sampleBevel = tgpu.fn([d.vec2f], d.vec4f)((texUv) => {
  'use gpu'
  return std.textureSampleLevel(
    extraLayout.$.bevelTex,
    extraLayout.$.bevelSamp,
    std.clamp(texUv, d.vec2f(0.0), d.vec2f(1.0)),
    d.f32(0.0),
  )
})

const shade = tgpu.fn([SurfaceFragmentIn], d.vec4f)((ctx) => {
  'use gpu'
  const frame = surfaceLayout.$.frame
  const u = extraLayout.$.u

  const roughness = std.clamp(u.surfaceParams.x, d.f32(0.12), d.f32(0.95))
  const gloss = std.max(u.surfaceParams.y, d.f32(0.0))
  const bevelStrength = u.surfaceParams.z
  const depthPx = u.surfaceParams.w

  const shadowStrength = std.clamp(u.shadingParams.x, d.f32(0.0), d.f32(1.0))
  const aoStrength = std.clamp(u.shadingParams.y, d.f32(0.0), d.f32(1.0))
  const grainStrength = u.shadingParams.z
  const rimStrength = u.shadingParams.w
  const attenMix = std.clamp(u.lightParams.x, d.f32(0.0), d.f32(1.0))
  const bevelContrastMult = std.max(u.lightParams.y, d.f32(0.0))

  const texUv = d.vec2f(ctx.uv.x, 1.0 - ctx.uv.y)
  const hf = sampleBevel(texUv)
  const panelSize = std.max(frame.size, d.vec2f(1.0))

  const rawNx = (hf.x * 2.0 - 1.0) * bevelStrength
  const rawNy = (hf.y * 2.0 - 1.0) * bevelStrength
  const slopeMag = std.clamp(std.length(d.vec2f(rawNx, rawNy)), d.f32(0.0), d.f32(1.0))
  const rawNz = std.sqrt(std.max(1.0 - std.clamp(rawNx * rawNx + rawNy * rawNy, d.f32(0.0), d.f32(0.92)), d.f32(0.08)))

  // Subtle molded Win95 ABS micro-grain damped on dark ink/icons.
  const luma = std.dot(ctx.color, d.vec3f(0.2126, 0.7152, 0.0722))
  const grainMask = std.smoothstep(d.f32(0.06), d.f32(0.28), luma) * (1.0 - slopeMag * 0.65)
  const cell = std.floor(texUv.mul(panelSize))
  const gx = (hash21(cell) - 0.5) * grainStrength * grainMask
  const gy = (hash21(cell.add(d.vec2f(17.0, 29.0))) - 0.5) * grainStrength * grainMask
  const N = std.normalize(d.vec3f(rawNx + gx, rawNy + gy, rawNz))

  const heightRel = (hf.z - 0.5) * 2.0
  const heightPx = heightRel * depthPx
  const cavityAo = std.mix(d.f32(1.0), hf.w, aoStrength)

  // Real 3D point light from shared SurfaceLight handle.
  const shadedPos = d.vec3f(ctx.worldPos.x, ctx.worldPos.y, ctx.worldPos.z + heightPx)
  const toKey = frame.keyPos.xyz.sub(shadedPos)
  const dist = std.max(std.length(toKey), d.f32(1.0))
  const L = toKey.div(dist)
  const V = std.normalize(frame.cameraPos.xyz.sub(shadedPos))
  const H = std.normalize(L.add(V))

  const refDist = std.max(std.abs(frame.keyPos.z), d.f32(200.0))
  const refDist2 = refDist * refDist
  const invSq = refDist2 / std.max(dist * dist, refDist2 * 0.28)
  const atten = std.clamp(std.mix(d.f32(1.0), invSq, attenMix), d.f32(0.42), d.f32(1.42)) * std.max(frame.keyPos.w, d.f32(0.0))

  // Two-tap directional heightfield micro-shadow toward the point light (zero loops).
  const lightStep = d.vec2f(L.x, -L.y)
  const slope = std.clamp(1.0 / std.max(L.z, d.f32(0.38)), d.f32(0.45), d.f32(2.2))
  const uv1 = texUv.add(lightStep.mul(2.2 * slope).div(panelSize))
  const uv2 = texUv.add(lightStep.mul(5.5 * slope).div(panelSize))
  const dh1 = std.max(sampleBevel(uv1).z - hf.z - 0.03, d.f32(0.0))
  const dh2 = std.max(sampleBevel(uv2).z - hf.z - 0.05, d.f32(0.0))
  const occ = std.clamp(dh1 * 3.8 + dh2 * 2.4, d.f32(0.0), d.f32(1.0))
  const shadow = 1.0 - occ * shadowStrength

  const ndotl = std.clamp(std.dot(N, L), d.f32(0.0), d.f32(1.0))
  const ndotlFlat = std.clamp(L.z, d.f32(0.0), d.f32(1.0))
  const bevelContrast = (ndotl - ndotlFlat) * bevelContrastMult
  const ndoth = std.clamp(std.dot(N, H), d.f32(0.0), d.f32(1.0))
  const vdoth = std.clamp(std.dot(V, H), d.f32(0.0), d.f32(1.0))

  // Apply cast shadow only to direct light so negative bevelContrast on shadowed
  // slopes is never brightened when shadow darkens.
  const baseDiffuse = 0.44 + (0.62 * ndotl * shadow + bevelContrast) * atten
  const diffuse = std.clamp(baseDiffuse * cavityAo, d.f32(0.18), d.f32(1.65))

  const keyRaw = frame.keyColor.xyz
  const keyLum = std.max(std.dot(keyRaw, d.vec3f(0.2126, 0.7152, 0.0722)), d.f32(1e-3))
  const keyTint = std.mix(d.vec3f(1.0), keyRaw.div(keyLum), d.f32(0.28))

  // Isotropic GGX specular highlight weighted by bevel edge slope.
  const alpha = roughness * roughness
  const a2 = alpha * alpha
  const denom = ndoth * ndoth * (a2 - 1.0) + 1.0
  const D = a2 / std.max(d.f32(Math.PI) * denom * denom, d.f32(1e-5))
  const fresnel = 0.04 + 0.96 * std.pow(1.0 - vdoth, d.f32(5.0))
  const specWeight = gloss * atten * shadow * cavityAo * (1.0 + 1.35 * slopeMag)
  const inkGuard = std.smoothstep(d.f32(0.015), d.f32(0.12), luma) + slopeMag * 0.65
  const specAmount = std.clamp(D * fresnel * specWeight * std.min(inkGuard, d.f32(1.0)) * 0.16, d.f32(0.0), d.f32(0.65))

  const rimDir = std.normalize(frame.rimDir.xyz)
  const rimAmt = std.clamp(std.dot(N, rimDir), d.f32(0.0), d.f32(1.0)) * rimStrength * slopeMag * cavityAo
  const rimCol = frame.rimColor.xyz.mul(rimAmt * 0.45)

  const lit = ctx.color
    .mul(diffuse)
    .mul(keyTint)
    .add(keyTint.mul(specAmount))
    .add(rimCol)

  return d.vec4f(lit, ctx.alpha)
})

export default defineGpuMaterial({
  name: 'paint-chrome-bevel',
  depthTest: false,
  depthWrite: false,
  uniforms: {
    schema: ChromeBevelUniformsSchema,
    layout: extraLayout,
    initial: {
      surfaceParams: [0.42, 0.36, 1.0, 5.5],
      shadingParams: [0.46, 0.85, 0.016, 0.14],
      lightParams: [0.42, 1.45, 0, 0],
    },
  },
  shade,
})

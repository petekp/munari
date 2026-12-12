// Veil progressive blur material — mip-assisted 25-tap Gaussian blur ramped
// monotonically with row depth (`veilLaw`), encoded sRGB-first and faded
// premultiplied after encode at the sharp scrolling seam.

import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import {
  ALPHA_DISCARD_FLOOR,
  createMaterialUniformLayout,
  defineManifestMaterial,
  srgbOetf,
  surfaceLayout,
  surfaceTextureUv,
} from '@petepetrash/munari-cli/author'

// Defaults mirror VEIL_DEFAULTS in apps/lab/src/scenes/veil/veilLaw.ts
// so the shader preset compiles standalone outside the lab scene.
const VEIL_DEFAULTS = {
  height: 180,
  maxRadius: 24,
  curve: 1.6,
  fade: 56,
} as const

const VeilUniformsSchema = d.struct({
  // [articleW, articleH]
  content: d.vec2f,
  // [slabW, slabH]
  slabSize: d.vec2f,
  // [seamRow, height, maxRadius, curve]
  band: d.vec4f,
  // [windowY, dpr, fade, gate]
  params: d.vec4f,
})

const uniformsLayout = createMaterialUniformLayout(VeilUniformsSchema)

const vertex = tgpu.vertexFn({
  in: {
    position: d.location(0, d.vec3f),
    uv: d.location(1, d.vec2f),
  },
  out: {
    pos: d.builtin.position,
    uv: d.vec2f,
  },
})((input) => {
  'use gpu'
  return {
    pos: d.vec4f(input.uv.x * 2.0 - 1.0, input.uv.y * 2.0 - 1.0, 0.0, 1.0),
    uv: input.uv,
  }
})

const fragment = tgpu.fragmentFn({
  in: {
    uv: d.vec2f,
  },
  out: d.vec4f,
})((input) => {
  'use gpu'
  const u = uniformsLayout.$.u
  const bandY = (1.0 - input.uv.y) * u.slabSize.y
  const s = std.clamp((bandY - u.band.x) / std.max(u.band.y, 1.0), d.f32(0.0), d.f32(1.0))
  const eased = s * s * (3.0 - 2.0 * s)
  const radius = std.select(
    d.f32(0.0),
    u.band.z * std.pow(std.max(eased, 1e-5), u.band.w),
    eased > 1e-5,
  )

  const px = input.uv.x * u.slabSize.x
  const cy = bandY + u.params.x
  const mipLod = std.max(0.0, std.log2(std.max(radius * 0.28 * u.params.y, 1.0)))
  const invW = 1.0 / std.max(u.content.x, 1.0)
  const invH = 1.0 / std.max(u.content.y, 1.0)

  let acc = d.vec4f(0.0, 0.0, 0.0, 0.0)
  let wSum = d.f32(0.0)
  for (let i = 0; i < 25; i++) {
    const rNorm = std.sqrt((d.f32(i) + 0.5) / 25.0)
    const ang = d.f32(i) * 2.3999632
    const offX = std.cos(ang) * rNorm * radius
    const offY = std.sin(ang) * rNorm * radius
    const w = std.exp(-rNorm * rNorm * 2.25)
    const tapUv = d.vec2f(
      std.clamp((px + offX) * invW, 0.0, 1.0),
      1.0 - std.clamp((cy + offY) * invH, 0.0, 1.0),
    )
    const tap = std.textureSampleLevel(surfaceLayout.$.tex, surfaceLayout.$.samp, surfaceTextureUv(tapUv), mipLod)
    acc = acc.add(tap.mul(w))
    wSum += w
  }
  const c = acc.div(std.max(wSum, 1e-4))

  const seamA = std.clamp((bandY - u.band.x) / std.max(u.params.z, 1.0), d.f32(0.0), d.f32(1.0))
  const seam = seamA * seamA * (3.0 - 2.0 * seamA)
  const fade = seam * u.params.w
  const outAlpha = c.a * fade
  if (outAlpha < ALPHA_DISCARD_FLOOR) std.discard()
  const straight = std.select(d.vec3f(0.0), c.rgb.div(std.max(c.a, d.f32(1e-4))), c.a > 0.002)
  const encoded = srgbOetf(std.clamp(straight, d.vec3f(0.0), d.vec3f(1.0)))
  return d.vec4f(encoded.mul(outAlpha), outAlpha)
})

export default defineManifestMaterial({
  name: 'veil-band',
  sampleViewFormat: 'rgba8unorm-srgb',
  doubleSided: false,
  depthTest: false,
  depthWrite: false,
  uniforms: {
    schema: VeilUniformsSchema,
    layout: uniformsLayout,
    initial: {
      content: [1, 1],
      slabSize: [1, 1],
      band: [0, VEIL_DEFAULTS.height, VEIL_DEFAULTS.maxRadius, VEIL_DEFAULTS.curve],
      params: [0, 1, VEIL_DEFAULTS.fade, 1],
    },
  },
  vertex,
  fragment,
})

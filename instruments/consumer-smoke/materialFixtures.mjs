// TypeGPU shader material fixture writers for `instruments/consumer-smoke/`.
//
// Emits custom GPU/manifest/finish-author shaders and deliberate failure
// fixtures to verify `munari compile`, `munari check --deep`, and diagnostics
// in an isolated external consumer project.
//
// Ownership: `instruments/consumer-smoke/` material fixtures.

import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export function writeCustomMaterials(dir) {
  const matDir = path.join(dir, 'src/materials')
  mkdirSync(matDir, { recursive: true })

  writeFileSync(
    path.join(matDir, 'customRim.material.ts'),
    `import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import {
  createMaterialUniformLayout,
  defineGpuMaterial,
  SurfaceFragmentIn,
  surfaceLayout,
} from '@petepetrash/munari-cli/author'

const Uniforms = d.struct({ strength: d.f32, tint: d.vec3f })
const layout = createMaterialUniformLayout(Uniforms)

export default defineGpuMaterial({
  name: 'custom-rim',
  uniforms: { schema: Uniforms, layout, initial: { strength: 0.35, tint: [1, 0.96, 0.92] } },
  shade: tgpu.fn([SurfaceFragmentIn], d.vec4f)((ctx) => {
    'use gpu'
    const f = surfaceLayout.$.frame
    const u = layout.$.u
    const edge = std.max(0.0, 1.0 - std.abs(ctx.uv.x * 2.0 - 1.0))
    const rim = std.max(ctx.worldNormal.z, 0.0) * 0.06 * u.strength + edge * 0.02 + f.camera.z * 0.0
    const lit = ctx.color.mul(u.tint).add(d.vec3f(rim))
    return d.vec4f(lit, ctx.alpha)
  }),
})
`,
    'utf8',
  )

  writeFileSync(
    path.join(matDir, 'customWave.material.ts'),
    `import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import {
  createMaterialUniformLayout,
  defineManifestMaterial,
  sampleSurfaceLinear,
  surfaceLayout,
} from '@petepetrash/munari-cli/author'

const Uniforms = d.struct({ basis: d.mat3x3f, gain: d.f32 })
const layout = createMaterialUniformLayout(Uniforms)

const vertex = tgpu.vertexFn({
  in: {
    position: d.location(0, d.vec3f),
    uv: d.location(1, d.vec2f),
    aShift: d.location(2, d.vec2f),
  },
  out: { pos: d.builtin.position, uv: d.vec2f, shift: d.vec2f },
})((input) => {
  'use gpu'
  const displaced = d.vec3f(input.position.x, input.position.y, input.position.z + input.aShift.x * 4.0)
  return {
    pos: surfaceLayout.$.frame.mvp.mul(d.vec4f(displaced, 1.0)),
    uv: input.uv,
    shift: input.aShift,
  }
})

const fragment = tgpu.fragmentFn({ in: { uv: d.vec2f, shift: d.vec2f }, out: d.vec4f })((input) => {
  'use gpu'
  const u = layout.$.u
  const c = sampleSurfaceLinear(input.uv.add(input.shift.mul(0.01)))
  const rgb = std.abs(u.basis.mul(c.rgb)).mul(u.gain)
  return d.vec4f(rgb, c.a)
})

export default defineManifestMaterial({
  name: 'custom-wave',
  deformsVertices: true,
  uniforms: {
    schema: Uniforms,
    layout,
    initial: { basis: [1, 0, 0, 0, 1, 0, 0, 0, 1], gain: 1 },
  },
  vertex,
  fragment,
})
`,
    'utf8',
  )

  writeFileSync(
    path.join(matDir, 'customCoat.material.ts'),
    `import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import { defineManifestMaterial, sampleSurfaceLinear, surfaceLayout } from '@petepetrash/munari-cli/author'
import { finishFilteredRoughness, finishNeutralToneMap } from '@petepetrash/munari-cli/finish-author'

const vertex = tgpu.vertexFn({
  in: { position: d.location(0, d.vec3f), uv: d.location(1, d.vec2f) },
  out: { pos: d.builtin.position, uv: d.vec2f },
})((input) => {
  'use gpu'
  return { pos: surfaceLayout.$.frame.mvp.mul(d.vec4f(input.position, 1.0)), uv: input.uv }
})

const fragment = tgpu.fragmentFn({ in: { uv: d.vec2f }, out: d.vec4f })((input) => {
  'use gpu'
  const r = finishFilteredRoughness(0.3, d.vec3f(0, 0, 1))
  const tone = finishNeutralToneMap(d.vec3f(r, r * 0.5, 0.2))
  const c = sampleSurfaceLinear(input.uv)
  return d.vec4f(c.rgb.add(tone.mul(0.02 * c.a)), c.a)
})

export default defineManifestMaterial({ name: 'custom-coat', vertex, fragment })
`,
    'utf8',
  )
}

export function writeNegativeMaterials(dir) {
  const negDir = path.join(dir, 'neg-fixtures')
  mkdirSync(negDir, { recursive: true })
  writeFileSync(
    path.join(negDir, 'implicit.material.ts'),
    `import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import { defineManifestMaterial, sampleSurface, surfaceLayout } from '@petepetrash/munari-cli/author'
const vertex = tgpu.vertexFn({
  in: { position: d.location(0, d.vec3f), uv: d.location(1, d.vec2f) },
  out: { pos: d.builtin.position, uv: d.vec2f },
})((i) => {
  'use gpu'
  return { pos: surfaceLayout.$.frame.mvp.mul(d.vec4f(i.position, 1.0)), uv: i.uv }
})
const fragment = tgpu.fragmentFn({ in: { uv: d.vec2f }, out: d.vec4f })((i) => {
  'use gpu'
  let acc = 0
  acc += 0.25
  const c = sampleSurface(i.uv)
  return d.vec4f(c.rgb.mul(d.f32(acc)), c.a)
})
export default defineManifestMaterial({ name: 'implicit', vertex, fragment })
`,
    'utf8',
  )
  writeFileSync(
    path.join(negDir, 'badStatic.material.ts'),
    `import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import { LTC_STATIC_TEXTURES, SurfaceFragmentIn, defineGpuMaterial } from '@petepetrash/munari-cli/author'
const shade = tgpu.fn([SurfaceFragmentIn], d.vec4f)((ctx) => {
  'use gpu'
  return d.vec4f(ctx.color, ctx.alpha)
})
export default defineGpuMaterial({ name: 'bad-static', staticTextures: LTC_STATIC_TEXTURES, shade })
`,
    'utf8',
  )
  writeFileSync(
    path.join(negDir, 'doubleEotf.material.ts'),
    `import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import { defineManifestMaterial, encodeSurfaceOutput, sampleSurfaceLinear, surfaceLayout } from '@petepetrash/munari-cli/author'
const vertex = tgpu.vertexFn({
  in: { position: d.location(0, d.vec3f), uv: d.location(1, d.vec2f) },
  out: { pos: d.builtin.position, uv: d.vec2f },
})((input) => {
  'use gpu'
  return { pos: surfaceLayout.$.frame.mvp.mul(d.vec4f(input.position, 1.0)), uv: input.uv }
})
const fragment = tgpu.fragmentFn({ in: { uv: d.vec2f }, out: d.vec4f })((input) => {
  'use gpu'
  const c = sampleSurfaceLinear(input.uv)
  return encodeSurfaceOutput(c.rgb, c.a, input.uv)
})
export default defineManifestMaterial({ name: 'double-eotf', sampleViewFormat: 'rgba8unorm-srgb', vertex, fragment })
`,
    'utf8',
  )
  return negDir
}

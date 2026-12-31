// TypeGPU authoring helpers for *.material.ts files compiled AOT by `munari compile`.
//
// Standard surface contract:
// - Vertex inputs: `@location(0)` position (`d.vec3f`), `@location(1)` uv (`d.vec2f`).
//   Extra per-vertex attributes declared with `@location(2+)` in `vertex` (e.g.
//   `aSlope: d.location(2, d.f32)`) are automatically inferred by `munari compile`
//   and exposed at runtime via `onFrame({ setExtraAttribute(slot, data) })` where `slot`
//   is `location - 2`.
// - `@group(0)` (`surfaceLayout`): `{ frame: SurfaceFrameUniforms, samp, tex }`.
//   `SurfaceFrameUniforms` exposes `mvp`, `modelWorld`, `size`, `viewport`,
//   `radii`, `camera` (`[cameraZ, dpr, timeSec, dtSec]`), `keyPos`, `keySize`, `rimDir`,
//   `uvRect`, `_r1` (x: deformed, y: the capture carries its rounded corners, zw: the box's
//   share of the texture), `paintOrigin` (xy: where the box starts in the texture, past the
//   pad that holds the root's outline and shadow), `keyColor` and `rimColor` (the lights'
//   linear rgb), `panel` (the panel finishes reflect) and `cameraPos` (where the camera
//   stands). `sampleSurface` applies the share and origin.
// - `@group(1)` (`createMaterialUniformLayout(schema)` or `createLtcMaterialLayout(schema)`):
//   optional custom uniforms + static LUT textures (`ltc1`, `ltc2`).
// - `@group(2)` (`backdropLayout`): bound when `needsBackdrop: true` for transmissive passes.
// - `defineGpuMaterial`: linear-color builder — author `shade` takes/returns straight linear
//   RGB + alpha while Munari owns `sampleSurfaceLinear`, `surfaceCornerMask`,
//   `applyCornerMask`, `srgbOetf`, premultiplication, and discard.

import tgpu, {
  type TgpuBindGroupLayout,
  type TgpuFn,
  type TgpuFragmentFn,
  type TgpuVertexFn,
} from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import { ALPHA_DISCARD_FLOOR as CORE_ALPHA_DISCARD_FLOOR } from '@munari/core'
import { applyCornerMask, cornerRadiusAt, surfaceRadiusMask } from './cornerMaskAuthor'
import { SurfacePanelUniforms } from './reflectedPanelAuthor'

export { applyCornerMask, surfaceRadiusMask }
export { defineEffectMaterial, EffectFragmentIn, type EffectMaterialDefinition, type EffectShadeFn } from './effectAuthor'

/**
 * The alpha below which a Surface fragment is discarded: half an 8-bit level,
 * which the canvas stores as zero (decisions.md #119). Typed here so the
 * published declarations name no private package.
 */
export const ALPHA_DISCARD_FLOOR: number = CORE_ALPHA_DISCARD_FLOOR

export {
  ltcClippedSphereFormFactor,
  ltcEdgeVectorFormFactor,
  ltcEvaluate,
  ltcMatrixFromSample,
  ltcUv,
} from './ltcAuthor'

export const SurfaceFrameUniforms = d.struct({
  mvp: d.mat4x4f,
  modelWorld: d.mat4x4f,
  size: d.vec2f,
  viewport: d.vec2f,
  radii: d.vec4f,
  camera: d.vec4f,
  keyPos: d.vec4f,
  keySize: d.vec4f,
  rimDir: d.vec4f,
  uvRect: d.vec4f,
  /**
   * x: 1 while the geometry is deformed. y: 1 where the capture carries its rounded corners in alpha.
   * zw: the box's share of the texture on each axis, 1 while the paint fills the box.
   */
  _r1: d.vec4f,
  /** xy: the texture coordinate where the box starts, past the pad around it; 0 while the store holds the box alone. */
  paintOrigin: d.vec4f,
  /** xyz: the key light's color, linear. */
  keyColor: d.vec4f,
  /** xyz: the rim light's color, linear. */
  rimColor: d.vec4f,
  panel: SurfacePanelUniforms,
  /**
   * xyz: where the camera stands, scene px, in the space of `worldPos`. It moves as a page longer
   * than the window scrolls, so a direction to the viewer starts here and never at x 0, y 0.
   */
  cameraPos: d.vec4f,
})

/** Group 0 bindings supplied by `@petepetrash/munari/gpu` for every surface draw. */
export const surfaceLayout = tgpu
  .bindGroupLayout({
    frame: { uniform: SurfaceFrameUniforms },
    samp: { sampler: 'filtering' },
    tex: { texture: d.texture2d(d.f32) },
  })
  .$idx(0)

/** Group 2 backdrop snapshot bindings active when `needsBackdrop: true`. */
export const backdropLayout = tgpu
  .bindGroupLayout({
    samp: { sampler: 'filtering' },
    tex: { texture: d.texture2d(d.f32) },
  })
  .$idx(2)

export const srgbOetf = tgpu.fn([d.vec3f], d.vec3f)((c) => {
  'use gpu'
  const lo = c.mul(12.92)
  const hi = std.pow(std.max(c, d.vec3f(0.0)), d.vec3f(1.0 / 2.4)).mul(1.055).sub(0.055)
  return std.select(hi, lo, std.le(c, d.vec3f(0.0031308)))
})

export const srgbEotf = tgpu.fn([d.vec3f], d.vec3f)((c) => {
  'use gpu'
  const lo = c.div(12.92)
  const hi = std.pow(std.max(c, d.vec3f(0.0)).add(0.055).div(1.055), d.vec3f(2.4))
  return std.select(hi, lo, std.le(c, d.vec3f(0.04045)))
})

/**
 * Where surface UV `(0..1, 0..1)` lies in the DOM capture texture, with WebGPU Y-flip. A paint
 * that lags a resize shows at its own size, through the frame's `_r1.zw`, and the box sits inside
 * the pad at `paintOrigin.xy`. Every read of `tex` goes through it.
 */
export const surfaceTextureUv = tgpu.fn([d.vec2f], d.vec2f)((uv) => {
  'use gpu'
  const frame = surfaceLayout.$.frame
  return frame.paintOrigin.xy.add(d.vec2f(uv.x, 1.0 - uv.y).mul(frame._r1.zw))
})

const solidFrameOverride = tgpu['~unstable'].declare('override solidFrame: bool = false;')
const solidFrame = tgpu['~unstable'].rawCodeSnippet('solidFrame', d.bool, 'constant', false)

/**
 * Whether the frame's four samples per pixel cut the card's straight edges, so
 * the shader does not fade them. The runtime sets `solidFrame` in the
 * pipelines of a frame that draws four samples. A card that paints in a margin
 * around its box has no edge there, and its `uvRect` starts outside the box.
 */
const samplesCutEdges = tgpu.fn([], d.bool)(() => {
  'use gpu'
  // TypeGPU writes a declaration into the shader where a function names it.
  // eslint-disable-next-line no-unused-expressions
  solidFrameOverride.$
  const apron = surfaceLayout.$.frame.uvRect.xy
  return solidFrame.$ && apron.x === 0.0 && apron.y === 0.0
})

/**
 * Sample the DOM capture texture at surface UV `(0..1, 0..1)`; transparent outside the box. Where the
 * samples cut the card's edges, a pixel whose centre lies just past an edge reads the edge: an empty
 * read there would show as a dash along a fold.
 */
export const sampleSurface = tgpu.fn([d.vec2f], d.vec4f)((uv) => {
  'use gpu'
  const cut = samplesCutEdges()
  const reach = std.select(d.vec2f(0.0), std.fwidth(uv), cut)
  // The edge texel's centre at the mip level read, since past it the sampler mixes in the ink beside the box.
  const texel = d.vec2f(0.5).div(d.vec2f(std.textureDimensions(surfaceLayout.$.tex)).mul(surfaceLayout.$.frame._r1.zw))
  const inset = std.min(std.max(texel, reach.mul(0.5)), d.vec2f(0.5))
  const at = std.select(uv, std.clamp(uv, inset, d.vec2f(1.0).sub(inset)), cut)
  const c = std.textureSample(surfaceLayout.$.tex, surfaceLayout.$.samp, surfaceTextureUv(at))
  const inside = uv.x >= -reach.x && uv.x <= 1.0 + reach.x && uv.y >= -reach.y && uv.y <= 1.0 + reach.y
  return std.select(d.vec4f(0.0), c, inside)
})

/** Sample the DOM texture and decode premultiplied sRGB into straight linear RGB + alpha. */
export const sampleSurfaceLinear = tgpu.fn([d.vec2f], d.vec4f)((uv) => {
  'use gpu'
  const pm = sampleSurface(uv)
  const straight = std.select(d.vec3f(0.0), pm.rgb.div(std.max(pm.a, 1e-4)), pm.a > 0.002)
  return d.vec4f(srgbEotf(straight), pm.a)
})

/** Sample the `@group(2)` canvas backdrop at screen UV `(0..1, 0..1)` and explicit mip `lod` as straight linear RGB + alpha. */
export const sampleBackdropLinearLod = tgpu.fn([d.vec2f, d.f32], d.vec4f)((screenUv, lod) => {
  'use gpu'
  // The copy holds premultiplied linear light (backdropBlur.ts).
  const pm = std.textureSampleLevel(
    backdropLayout.$.tex,
    backdropLayout.$.samp,
    std.clamp(screenUv, d.vec2f(0.0), d.vec2f(1.0)),
    lod,
  )
  return d.vec4f(std.select(d.vec3f(0.0), pm.rgb.div(std.max(pm.a, 1e-4)), pm.a > 0.002), pm.a)
})

/** Sample the `@group(2)` canvas backdrop at screen UV `(0..1, 0..1)` and explicit mip `lod` as premultiplied sRGB. */
export const sampleBackdropLod = tgpu.fn([d.vec2f, d.f32], d.vec4f)((screenUv, lod) => {
  'use gpu'
  const c = sampleBackdropLinearLod(screenUv, lod)
  return d.vec4f(srgbOetf(c.rgb).mul(c.a), c.a)
})

/** Sample the `@group(2)` canvas backdrop at screen UV `(0..1, 0..1)` as premultiplied sRGB. */
export const sampleBackdrop = tgpu.fn([d.vec2f], d.vec4f)((screenUv) => {
  'use gpu'
  return sampleBackdropLod(screenUv, 0.0)
})

/** Sample the `@group(2)` canvas backdrop at screen UV `(0..1, 0..1)` as straight linear RGB + alpha. */
export const sampleBackdropLinear = tgpu.fn([d.vec2f], d.vec4f)((screenUv) => {
  'use gpu'
  return sampleBackdropLinearLod(screenUv, 0.0)
})

/** `surfaceRadiusMask` of this Surface, only in its rounded corners where the samples cut its straight edges. */
export const surfaceEdgeMask = tgpu.fn([d.vec2f], d.f32)((uv) => {
  'use gpu'
  const frame = surfaceLayout.$.frame
  const mask = surfaceRadiusMask(uv, frame.size, frame.radii)
  const point = uv.sub(0.5).mul(frame.size)
  const intoCorner = std.abs(point).sub(frame.size.mul(0.5)).add(d.vec2f(cornerRadiusAt(point, frame.radii)))
  const inCorner = intoCorner.x > 0.0 && intoCorner.y > 0.0
  return std.select(mask, d.f32(1.0), samplesCutEdges() && !inCorner)
})

/**
 * The surface's corner coverage at `uv`: the analytic mask, or the capture's
 * own alpha where it is larger and the capture carries its rounded corners
 * (the frame's `_r1.y`). Apply it with `applyCornerMask`.
 */
export const surfaceCornerMask = tgpu.fn([d.vec2f], d.f32)((uv) => {
  'use gpu'
  const frame = surfaceLayout.$.frame
  return std.max(surfaceEdgeMask(uv), frame._r1.y * sampleSurface(uv).w)
})

/** Rounded-corner mask, linear-to-sRGB OETF, premultiply, and alpha discard. */
export const encodeSurfaceOutput = tgpu.fn([d.vec3f, d.f32, d.vec2f], d.vec4f)((linearRgb, alpha, uv) => {
  'use gpu'
  const mask = surfaceCornerMask(uv)
  const encoded = srgbOetf(std.clamp(linearRgb, d.vec3f(0.0), d.vec3f(1.0)))
  const covered = applyCornerMask(d.vec4f(encoded.mul(alpha), alpha), mask)
  if (covered.w < ALPHA_DISCARD_FLOOR) std.discard()
  return covered
})

export const SurfaceVertexIn = d.struct({
  position: d.vec3f,
  uv: d.vec2f,
})

export const SurfaceVertexOut = d.struct({
  position: d.vec3f,
  localNormal: d.vec3f,
})

export const SurfaceFragmentIn = d.struct({
  uv: d.vec2f,
  worldPos: d.vec3f,
  worldNormal: d.vec3f,
  localNormal: d.vec3f,
  screenPos: d.vec4f,
  color: d.vec3f,
  alpha: d.f32,
})

export type SurfaceDisplaceFn = TgpuFn<(input: typeof SurfaceVertexIn) => typeof SurfaceVertexOut>
export type SurfaceShadeFn = TgpuFn<(ctx: typeof SurfaceFragmentIn) => d.Vec4f>

/** Compose multiple straight-linear `SurfaceShadeFn` hooks cleanly left-to-right. */
export function composeShades(...shades: readonly SurfaceShadeFn[]): SurfaceShadeFn {
  if (shades.length === 0) throw new Error('composeShades requires at least one shade function')
  let acc = shades[0]!
  for (let i = 1; i < shades.length; i++) {
    const first = acc
    const second = shades[i]!
    acc = tgpu.fn([SurfaceFragmentIn], d.vec4f)((ctx) => {
      'use gpu'
      const out1 = first(ctx)
      return second(
        SurfaceFragmentIn({
          uv: ctx.uv,
          worldPos: ctx.worldPos,
          worldNormal: ctx.worldNormal,
          localNormal: ctx.localNormal,
          screenPos: ctx.screenPos,
          color: out1.rgb,
          alpha: out1.a,
        }),
      )
    })
  }
  return acc
}

export interface SurfaceStaticTextureSpec {
  readonly name: string
  readonly cacheKey: string
  readonly loader: 'ltc-1' | 'ltc-2'
  readonly textureBinding: number
  readonly samplerBinding?: number
  readonly filter?: 'linear' | 'nearest'
  readonly addressMode?: 'clamp-to-edge' | 'repeat' | 'mirror-repeat'
}

export const LTC_STATIC_TEXTURES: readonly SurfaceStaticTextureSpec[] = [
  {
    name: 'ltc1',
    cacheKey: 'munari:ltc-1',
    loader: 'ltc-1',
    samplerBinding: 1,
    textureBinding: 2,
    filter: 'linear',
    addressMode: 'clamp-to-edge',
  },
  {
    name: 'ltc2',
    cacheKey: 'munari:ltc-2',
    loader: 'ltc-2',
    textureBinding: 3,
    filter: 'linear',
    addressMode: 'clamp-to-edge',
  },
]

export type SurfaceUniformLayout<TSchema extends d.AnyWgslStruct> = TgpuBindGroupLayout<{
  readonly u: { readonly uniform: TSchema }
}>

export type LtcMaterialLayout<TSchema extends d.AnyWgslStruct> = TgpuBindGroupLayout<{
  readonly u: { readonly uniform: TSchema }
  readonly ltcSamp: { readonly sampler: 'filtering' }
  readonly ltc1: { readonly texture: d.WgslTexture2d<d.F32> }
  readonly ltc2: { readonly texture: d.WgslTexture2d<d.F32> }
}>

/** Create a `@group(1)` custom uniform bind group layout for `schema`. */
export function createMaterialUniformLayout<TSchema extends d.AnyWgslStruct>(
  schema: TSchema,
): SurfaceUniformLayout<TSchema> {
  return tgpu.bindGroupLayout({ u: { uniform: schema } }).$idx(1)
}

/** Create `@group(1)` bindings for custom uniforms plus Heitz `ltc1`/`ltc2` half-float tables. */
export function createLtcMaterialLayout<TSchema extends d.AnyWgslStruct>(
  schema: TSchema,
): LtcMaterialLayout<TSchema> {
  return tgpu
    .bindGroupLayout({
      u: { uniform: schema },
      ltcSamp: { sampler: 'filtering' },
      ltc1: { texture: d.texture2d(d.f32) },
      ltc2: { texture: d.texture2d(d.f32) },
    })
    .$idx(1)
}

export interface ExtraAttributeDef {
  readonly name: string
  readonly location: number
  readonly format: 'float32' | 'float32x2' | 'float32x3' | 'float32x4'
  readonly stride: number
  readonly layout: ReturnType<typeof tgpu.vertexLayout>
}

/** Optional explicit vertex attribute helper (locations 2+ in `vertex` are auto-inferred by `munari compile`). */
export function defineScalarAttribute(name: string, location: number): ExtraAttributeDef {
  return {
    name,
    location,
    format: 'float32',
    stride: 4,
    layout: tgpu.vertexLayout((n) => d.arrayOf(d.f32, n)),
  }
}

export interface MaterialUniformDefinition<TSchema extends d.AnyWgslStruct> {
  readonly schema: TSchema
  readonly layout: SurfaceUniformLayout<TSchema> | LtcMaterialLayout<TSchema>
  readonly initial: d.InferInput<TSchema>
  readonly sampleValue?: d.InferInput<TSchema>
}

export interface MaterialDefinition<TSchema extends d.AnyWgslStruct = d.AnyWgslStruct> {
  readonly name: string
  readonly sampleViewFormat?: 'rgba8unorm' | 'rgba8unorm-srgb'
  readonly doubleSided?: boolean
  readonly depthTest?: boolean
  readonly depthWrite?: boolean
  readonly needsBackdrop?: boolean
  readonly animated?: boolean
  /** Set true when a custom vertex shader displaces vertices so cast shadows re-project every frame. */
  readonly deformsVertices?: boolean
  readonly staticTextures?: readonly SurfaceStaticTextureSpec[]
  readonly extraAttributes?: readonly ExtraAttributeDef[]
  readonly uniforms?: MaterialUniformDefinition<TSchema>
  readonly vertex: TgpuVertexFn
  readonly fragment: TgpuFragmentFn
}

export interface GpuMaterialDefinition<TSchema extends d.AnyWgslStruct = d.AnyWgslStruct> {
  readonly name: string
  readonly doubleSided?: boolean
  readonly depthTest?: boolean
  readonly depthWrite?: boolean
  readonly needsBackdrop?: boolean
  readonly animated?: boolean
  /** Set true when a custom vertex shader displaces vertices so cast shadows re-project every frame. */
  readonly deformsVertices?: boolean
  readonly staticTextures?: readonly SurfaceStaticTextureSpec[]
  readonly uniforms?: MaterialUniformDefinition<TSchema>
  readonly displace?: SurfaceDisplaceFn
  readonly shade?: SurfaceShadeFn
  readonly shades?: readonly SurfaceShadeFn[]
}

/** Declare a TypeGPU material to compile into a zero-dependency `*.material.gen.ts` manifest. */
export function defineManifestMaterial<TSchema extends d.AnyWgslStruct>(
  def: MaterialDefinition<TSchema>,
): MaterialDefinition<TSchema> {
  return def
}

/**
 * Linear-color material builder: `shade` hooks receive and return straight linear RGB + alpha
 * while Munari owns `sampleSurfaceLinear`, `surfaceCornerMask`, `srgbOetf`, premultiply, and discard.
 */
export function defineGpuMaterial<TSchema extends d.AnyWgslStruct>(
  def: GpuMaterialDefinition<TSchema>,
): MaterialDefinition<TSchema> {
  const resolvedShade = def.shades?.length ? composeShades(...def.shades) : def.shade
  if (!resolvedShade) throw new Error(`${def.name}: defineGpuMaterial requires \`shade\` or \`shades\``)
  const displaceFn = def.displace

  const vertex = displaceFn
    ? tgpu.vertexFn({
        in: { position: d.location(0, d.vec3f), uv: d.location(1, d.vec2f) },
        out: {
          pos: d.builtin.position,
          uv: d.vec2f,
          worldPos: d.vec3f,
          worldNormal: d.vec3f,
          localNormal: d.vec3f,
        },
      })((input) => {
        'use gpu'
        const frame = surfaceLayout.$.frame
        const disp = displaceFn(SurfaceVertexIn({ position: input.position, uv: input.uv }))
        const wp = frame.modelWorld.mul(d.vec4f(disp.position, 1.0))
        const wn = std.normalize(frame.modelWorld.mul(d.vec4f(disp.localNormal, 0.0)).xyz)
        return {
          pos: frame.mvp.mul(d.vec4f(disp.position, 1.0)),
          uv: input.uv,
          worldPos: wp.xyz,
          worldNormal: wn,
          localNormal: disp.localNormal,
        }
      })
    : tgpu.vertexFn({
        in: { position: d.location(0, d.vec3f), uv: d.location(1, d.vec2f) },
        out: {
          pos: d.builtin.position,
          uv: d.vec2f,
          worldPos: d.vec3f,
          worldNormal: d.vec3f,
          localNormal: d.vec3f,
        },
      })((input) => {
        'use gpu'
        const frame = surfaceLayout.$.frame
        const wp = frame.modelWorld.mul(d.vec4f(input.position, 1.0))
        const wn = std.normalize(frame.modelWorld.mul(d.vec4f(0.0, 0.0, 1.0, 0.0)).xyz)
        return {
          pos: frame.mvp.mul(d.vec4f(input.position, 1.0)),
          uv: input.uv,
          worldPos: wp.xyz,
          worldNormal: wn,
          localNormal: d.vec3f(0.0, 0.0, 1.0),
        }
      })

  const fragment = tgpu.fragmentFn({
    in: {
      pos: d.builtin.position,
      uv: d.vec2f,
      worldPos: d.vec3f,
      worldNormal: d.vec3f,
      localNormal: d.vec3f,
    },
    out: d.vec4f,
  })((input) => {
    'use gpu'
    const cap = sampleSurfaceLinear(input.uv)
    const out = resolvedShade(
      SurfaceFragmentIn({
        uv: input.uv,
        worldPos: input.worldPos,
        worldNormal: std.normalize(input.worldNormal),
        localNormal: std.normalize(input.localNormal),
        screenPos: input.pos,
        color: cap.rgb,
        alpha: cap.a,
      }),
    )
    return encodeSurfaceOutput(out.rgb, out.a, input.uv)
  })

  return {
    name: def.name,
    sampleViewFormat: 'rgba8unorm',
    doubleSided: def.doubleSided,
    depthTest: def.depthTest,
    depthWrite: def.depthWrite,
    needsBackdrop: def.needsBackdrop,
    animated: def.animated,
    deformsVertices: def.deformsVertices ?? Boolean(def.displace),
    staticTextures: def.staticTextures,
    uniforms: def.uniforms,
    vertex,
    fragment,
  }
}

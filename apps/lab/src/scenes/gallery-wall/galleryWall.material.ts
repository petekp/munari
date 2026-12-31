// Gallery wall material — black steel letters that stand off a white wall, raked by
// one lamp on a rail.
//
// The law: how dark the ink is says how far it stands off the wall. The shader
// walks from each point toward the lamp through the captured HTML and asks
// whether some ink is in the way, so every letter casts a shadow of its own
// shape. Light only adds to the wall, so black text never reads worse lit than
// unlit.
//
// Ownership: galleryWall.css picks the inks. GalleryWall.tsx places the
// rail and the lamp. The rail, the lamp and their glow are drawn here.

import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import {
  createMaterialUniformLayout,
  defineManifestMaterial,
  encodeSurfaceOutput,
  srgbEotf,
  surfaceLayout,
  surfaceTextureUv,
} from '@petepetrash/munari-cli/author'

/** Points tested between a point on the wall and the lamp. */
const STEPS = 14
/** Heights off the wall, in design px: pure black ink, and the lightest ink that still stands off. */
const TALLEST = 15
const LOWEST = 4
/** How far above its own ink a point's walk starts, so that ink does not shade itself. */
const RAY_START = 0.6
/** The height of the small labels' ink. They stay black, because a lit edge on thin letters costs their contrast. */
const SMALL_TEXT = 5.2
/** The sRGB value of the lightest standing ink. */
const LOWEST_INK = 0.15
/** The wall's paint, and how much of it an unlit room shows. The page's wall has the same color. */
const WALL = 0.85
const UNLIT = 0.33

const GalleryWallUniforms = d.struct({
  // [x, y, height, radius] in CSS px from the panel's top left
  lamp: d.vec4f,
  // linear [r, g, b], strength 0 to 1
  light: d.vec4f,
  // [left, right, y, focus ring 0 to 1]
  rail: d.vec4f,
  // [CSS px per design px, 0, 0, 0]
  scale: d.vec4f,
})

const uniformsLayout = createMaterialUniformLayout(GalleryWallUniforms)

const vertex = tgpu.vertexFn({
  in: { position: d.location(0, d.vec3f), uv: d.location(1, d.vec2f) },
  out: { pos: d.builtin.position, uv: d.vec2f },
})((input) => {
  'use gpu'
  return { pos: surfaceLayout.$.frame.mvp.mul(d.vec4f(input.position, 1.0)), uv: input.uv }
})

const hash = tgpu.fn([d.vec2f], d.f32)((at) => {
  'use gpu'
  let p = std.fract(d.vec3f(at.x, at.y, at.x).mul(0.1031))
  p = p.add(std.dot(p, p.yzx.add(33.33)))
  return std.fract((p.x + p.y) * p.z)
})

/** Smooth noise around 0, with its slope. */
const bumps = tgpu.fn([d.vec2f], d.vec2f)((at) => {
  'use gpu'
  const cell = std.floor(at)
  const f = at.sub(cell)
  const s = f.mul(f).mul(d.vec2f(3.0).sub(f.mul(2.0)))
  const ds = f.mul(d.vec2f(1.0).sub(f)).mul(6.0)
  const a = hash(cell)
  const b = hash(cell.add(d.vec2f(1.0, 0.0)))
  const c = hash(cell.add(d.vec2f(0.0, 1.0)))
  const e = hash(cell.add(d.vec2f(1.0, 1.0)))
  const twist = a - b - c + e
  return d.vec2f(ds.x * (b - a + twist * s.y), ds.y * (c - a + twist * s.x))
})

/** The panel's HTML at a point in CSS px from its top left, blurred by `lod`. */
const pictureAt = tgpu.fn([d.vec2f, d.f32], d.vec3f)((point, lod) => {
  'use gpu'
  const size = surfaceLayout.$.frame.size
  const uv = d.vec2f(point.x / size.x, 1.0 - point.y / size.y)
  return std.textureSampleLevel(surfaceLayout.$.tex, surfaceLayout.$.samp, surfaceTextureUv(uv), lod).rgb
})

/** Leaves the unlit picture alone and rolls bright light off toward white. */
const tone = tgpu.fn([d.vec3f], d.vec3f)((x) => {
  'use gpu'
  const knee = 0.3
  const rolled = d.vec3f(1.0).sub(std.exp(x.sub(knee).div(knee - 1.0))).mul(1.0 - knee).add(knee)
  return std.select(rolled, x, std.le(x, d.vec3f(knee)))
})

const inkHeight = tgpu.fn([d.vec3f], d.f32)((ink) => {
  'use gpu'
  const value = std.max(ink.x, std.max(ink.y, ink.z))
  const dark = 1.0 - value / LOWEST_INK
  const standing = LOWEST + dark * dark * (TALLEST - LOWEST)
  const edge = LOWEST * (1.0 - (value - LOWEST_INK) / 0.3)
  return std.max(std.select(edge, standing, value < LOWEST_INK), 0.0)
})

const fragment = tgpu.fragmentFn({
  in: { uv: d.vec2f, position: d.builtin.position },
  out: d.vec4f,
})((input) => {
  'use gpu'
  const u = uniformsLayout.$.u
  const scale = u.scale.x
  const dpr = surfaceLayout.$.frame.camera.y
  // Everything below is in design px.
  const point = d.vec2f(input.uv.x, 1.0 - input.uv.y).mul(surfaceLayout.$.frame.size).div(scale)
  const lamp = u.lamp.div(scale)
  const rail = u.rail.xyz.div(scale)
  const color = u.light.rgb
  const strength = u.light.w

  const ink = pictureAt(point.mul(scale), 0.0)
  const height = inkHeight(ink)
  const wall = 1.0 - std.smoothstep(0.0, LOWEST, height)
  const toLamp = lamp.xy.sub(point)
  const span = std.length(toLamp)
  const toward = toLamp.div(std.max(span, 1e-3))
  const texels = std.log2(dpr * scale)

  let shade = d.f32(0.0)
  const reach = (TALLEST - height) / (lamp.z - height)
  const jitter = std.fract(52.9829189 * std.fract(std.dot(std.floor(input.position.xy), d.vec2f(0.06711056, 0.00583715))))
  // A point this close to the tallest ink has nothing above it.
  const canBeShaded = height < TALLEST - RAY_START
  if (strength > 0.002 && canBeShaded) {
    for (let i = 0; i < STEPS; i++) {
      const along = (d.f32(i) + jitter) / STEPS
      const t = reach * along * std.sqrt(along)
      const blur = std.log2(1.0 + t * span * 0.16) + texels - 0.5
      const blocker = inkHeight(pictureAt(point.add(toLamp.mul(t)).mul(scale), std.max(blur, 0.0)))
      const ray = height + RAY_START + (lamp.z - height) * t
      shade = std.max(shade, std.clamp((blocker - ray) / (0.7 + 0.3 * ray), 0.0, 1.0))
      if (shade >= 1.0) {
        break
      }
    }
  }

  const plaster = bumps(point.mul(0.09)).mul(0.028).add(bumps(point.mul(0.7)).mul(0.028))
  const relief = std.clamp(1.0 + (std.dot(plaster, toLamp) / lamp.z) * wall, 0.35, 1.8)
  const range = 120.0 + 200.0 * strength
  const nearness = 1.0 / (1.0 + (span * span) / (range * range))
  const direct = std.pow(strength, 0.8) * 3.6 * nearness * nearness * (1.0 - shade) * relief

  // The lit part of the rail is a thin tube.
  const above = std.max(std.abs(point.y - rail.z), 2.0) + 5.0
  const fromLeft = rail.x - point.x
  const fromLamp = lamp.x - point.x
  const tube = strength * 9.0 * (fromLamp / std.sqrt(above * above + fromLamp * fromLamp) - fromLeft / std.sqrt(above * above + fromLeft * fromLeft)) / above
  const flood = strength * 0.08

  // Steel edges that face the lamp catch it.
  const beside = inkHeight(pictureAt(point.add(toward.mul(1.4)).mul(scale), texels - 0.6))
  const edge = std.clamp((height - beside) / 5.0, 0.0, 1.0) * (1.0 - wall) * std.smoothstep(SMALL_TEXT, TALLEST, height)
  const received = color.mul(direct + tube * 0.6 + flood)
  const painted = srgbEotf(ink)
  const onWall = d.vec3f(WALL).mul(received.add(UNLIT)).mul(std.select(d.vec3f(1.0), painted.div(WALL * UNLIT), std.length(painted) > 0.02))
  const onSteel = painted.add(color.mul(direct * (edge * 0.85 + 0.012 * std.smoothstep(SMALL_TEXT, TALLEST, height))))
  let lit = std.mix(onSteel, onWall, wall)

  // The rail, the tube and the lamp.
  const railGap = d.vec2f(point.x - std.clamp(point.x, rail.x, rail.y), point.y - rail.z)
  const onRail = 1.0 - std.smoothstep(1.0, 2.0, std.length(railGap))
  lit = std.mix(lit, d.vec3f(0.012), onRail)
  const tubeHousing = std.length(d.vec2f(point.x - std.clamp(point.x, rail.x, lamp.x), point.y - rail.z))
  lit = std.mix(lit, d.vec3f(0.012), (1.0 - std.smoothstep(3.8, 4.8, tubeHousing)) * std.step(0.001, strength))
  const onTube = 1.0 - std.smoothstep(1.8, 2.8, tubeHousing)
  const glass = std.mix(d.vec3f(0.5), color.mul(1.2).add(0.45 * strength), std.smoothstep(0.0, 0.08, strength))
  lit = std.mix(lit, glass, onTube * std.step(0.001, strength))
  const onLamp = 1.0 - std.smoothstep(lamp.w - 0.6, lamp.w + 0.4, span)
  const core = 1.0 - std.smoothstep(0.0, lamp.w, span)
  const bulb = std.mix(d.vec3f(0.62 + 0.2 * core), color.mul(1.5).add(1.6 * core * strength + 0.25), std.smoothstep(0.0, 0.1, strength))
  lit = std.mix(lit, bulb, onLamp)
  const collar = std.smoothstep(lamp.w - 0.4, lamp.w + 0.4, span) * (1.0 - std.smoothstep(lamp.w + 2.4, lamp.w + 3.2, span))
  lit = std.mix(lit, d.vec3f(0.01), collar)
  const ring = std.smoothstep(lamp.w + 6.0, lamp.w + 6.8, span) * (1.0 - std.smoothstep(lamp.w + 9.0, lamp.w + 9.8, span))
  lit = std.mix(lit, d.vec3f(0.01), ring * u.rail.w)

  const toned = tone(lit)
  const grain = (jitter - 0.5) / 255.0
  return encodeSurfaceOutput(toned.add(std.sqrt(std.max(toned, d.vec3f(0.0))).mul(grain * 2.0)), 1.0, input.uv)
})

export default defineManifestMaterial({
  name: 'gallery-wall',
  sampleViewFormat: 'rgba8unorm',
  doubleSided: false,
  depthTest: true,
  depthWrite: false,
  uniforms: {
    schema: GalleryWallUniforms,
    layout: uniformsLayout,
    initial: { lamp: [0, 0, 46, 14], light: [1, 1, 1, 0], rail: [0, 0, 0, 0], scale: [1, 0, 0, 0] },
  },
  vertex,
  fragment,
})

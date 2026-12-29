// Shadow material — shadows from thin glyphs and selected type under one
// finite light source.
//
// The law: the pass only darkens. It writes a multiplier the page is
// composited through (mix-blend-mode: multiply on the host), so a lit pixel
// of 1.0 means "leave the page alone" and the brightest thing on screen is
// still the page's own wash. The glow around the light is the fixture's
// job, not this pass's.
//
// Solid shadow casters made the page look extruded (Pete, 2026-09-07).
// Thin surfaces retain the printed appearance; their separation from each
// receiver sets shadow displacement and softness. Decision #50 pins the pixels.
//
// Ownership: this module owns the light and shadow math and the material.
// lightInkMask.ts owns the glyph distance field. lightLaw.ts owns the
// default light height and the glyph standoff. LightLamp.tsx owns the
// renderer, the light's position, and when the mask is rebuilt.

import * as THREE from 'three'
import type { Node, TextureNode, UniformArrayNode, UniformNode } from 'three/webgpu'
import {
  Break,
  Fn,
  If,
  Loop,
  abs,
  bool,
  clamp,
  dot,
  exp,
  float,
  length,
  max,
  min,
  mix,
  normalize,
  smoothstep,
  sqrt,
  uniform,
  uniformArray,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { passMaterial } from '@petepetrash/munari/advanced'
import { GLYPH_STANDOFF, LIGHT_HEIGHT, SELECTION_SLOTS } from './lightLaw'
import type { Mask } from './lightInkMask'
import { SHADOW_DISTANCE_RANGE } from './lightShadowField'
import { LIGHT_TAPS, bulbBasis, bulbCosine, sampleBulbRay } from './lightBulbRays'
import { fillSlot, freeSlotsOnDispose, textureSlot } from './lightPlaceholder'

type Float = Node<'float'>
type Vec2 = Node<'vec2'>
type Vec3 = Node<'vec3'>
type Vec4 = Node<'vec4'>

// Keep the lit receiver inside opaque ink. The native text edge and the
// CSS-resolution lighting filter otherwise expose a bright cutout fringe (#50).
const GLYPH_RECEIVER_INSET = 1.5

const GLYPH_HEIGHT = GLYPH_STANDOFF
const FIELD_RANGE = SHADOW_DISTANCE_RANGE
const LIGHT_POWER = LIGHT_HEIGHT * LIGHT_HEIGHT

/** Every value the light reads, written in place by LightLamp. */
export interface LightShadowValues {
  readonly resolution: UniformNode<'vec2', THREE.Vector2>
  readonly light: UniformNode<'vec2', THREE.Vector2>
  readonly lightHeight: UniformNode<'float', number>
  readonly lightRadius: UniformNode<'float', number>
  readonly inkRect: UniformNode<'vec4', THREE.Vector4>
  readonly ink: TextureNode
  readonly inkReady: UniformNode<'float', number>
  readonly glyphScale: UniformNode<'float', number>
  /** Selected-type rects (x, y, width, height) for `selectionNode`. */
  readonly selection: readonly THREE.Vector4[]
  readonly selectionNode: UniformArrayNode<'vec4'>
  readonly selectionCount: UniformNode<'int', number>
  readonly selectionLift: UniformNode<'float', number>
  /** The shadow canvas's place in the viewport, which the headline's light adds to `light`. */
  readonly frameOrigin: UniformNode<'vec2', THREE.Vector2>
}

function createLightShadowValues(): LightShadowValues {
  const selection = Array.from({ length: SELECTION_SLOTS }, () => new THREE.Vector4())
  return {
    resolution: uniform(new THREE.Vector2(1, 1)),
    light: uniform(new THREE.Vector2(0, 0)),
    lightHeight: uniform(LIGHT_HEIGHT),
    // A broad source softens separated shadows without blurring contact (#50).
    lightRadius: uniform(30),
    inkRect: uniform(new THREE.Vector4(0, 0, 1, 1)),
    ink: textureSlot(),
    inkReady: uniform(0),
    glyphScale: uniform(1),
    frameOrigin: uniform(new THREE.Vector2()),
    selection,
    selectionNode: uniformArray<'vec4'>(selection, 'vec4').setName('selection'),
    selectionCount: uniform(0, 'int'),
    selectionLift: uniform(0),
  }
}

// ── glyphs and fields ───────────────────────────────────────────────────

// Native outlines and selected height supply shadow casters and receivers (#50).
function unpackDistance(bytes: Vec2): Float {
  return dot(bytes, vec2(65280, 255)).div(65535).sub(.5).mul(2 * FIELD_RANGE)
}
function outsideRect(p: Vec2, rect: Vec4): Float {
  return length(max(abs(p.sub(rect.xy).sub(rect.zw.mul(.5))).sub(rect.zw.mul(.5)), 0))
}
function inkDistance(v: LightShadowValues, p: Vec2): Float {
  const at = clamp(p.sub(v.inkRect.xy).div(v.inkRect.zw), 0, 1).toVar()
  // SAFETY: a texture sample is a vec4; Three's types return a bare Node.
  const sample = v.ink.sample(vec2(at.x, float(1).sub(at.y))) as Vec4
  return unpackDistance(sample.rg).add(outsideRect(p, v.inkRect))
}
function selectionDistance(v: LightShadowValues, p: Vec2): Float {
  const distance = float(FIELD_RANGE).toVar()
  Loop(SELECTION_SLOTS, ({ i }) => {
    If(i.greaterThanEqual(v.selectionCount), () => { Break() })
    const rect = v.selectionNode.element(i).toVar()
    const d = abs(p.sub(rect.xy).sub(rect.zw.mul(.5))).sub(rect.zw.mul(.5)).toVar()
    distance.assign(min(distance, min(max(d.x, d.y), 0).add(length(max(d, 0)))))
  })
  return distance
}
function glyphHeight(v: LightShadowValues, p: Vec2): Float {
  const height = float(GLYPH_HEIGHT).mul(v.glyphScale).toVar()
  If(selectionDistance(v, p).lessThan(0), () => { height.addAssign(v.selectionLift) })
  return height
}

// Each native silhouette occupies one horizontal plane. Selected ink moves
// to its own plane rather than leaving a second caster underneath it.
function sheetOutline(v: LightShadowValues, p: Vec2, layer: number): Float {
  const outline = inkDistance(v, p).toVar()
  If(v.selectionLift.greaterThan(.01), () => {
    const selected = selectionDistance(v, p)
    outline.assign(max(outline, layer === 0 ? selected.negate() : selected))
  })
  return outline
}

// ── visibility ──────────────────────────────────────────────────────────

function lightVisibility(v: LightShadowValues, receiver: Vec3, light: Vec3): Float {
  const result = float(1).toVar()
  const delta = light.sub(receiver).toVar()
  const lightGap = delta.z
  If(lightGap.greaterThan(0), () => {
    const basis = bulbBasis(delta)
    const cosineLimit = bulbCosine(delta, v.lightRadius).toVar()
    const radiusSquared = v.lightRadius.mul(v.lightRadius).toVar()
    const projection = max(.001, lightGap.mul(lightGap).sub(radiusSquared)).toVar()
    // Each footprint stores its height above the receiver and pixel coverage.
    // The spherical emitter projects to an ellipse, longer at grazing angles.
    const footprint: Node<'vec2'>[] = []
    const partial: Node<'bool'>[] = []
    const anyPartial = bool(false).toVar()
    const blocked = bool(false).toVar()
    for (let layer = 0; layer < 2; layer++) {
      const layerPartial = bool(false).toVar()
      const layerFootprint = vec2(0).toVar()
      partial.push(layerPartial)
      footprint.push(layerFootprint)
      let enabled = v.inkReady.greaterThan(.5)
      if (layer === 1) enabled = enabled.and(v.selectionLift.greaterThan(.01))
      let elevation: Float = float(GLYPH_HEIGHT).mul(v.glyphScale)
      if (layer === 1) elevation = elevation.add(v.selectionLift)
      const gap = elevation.sub(receiver.z).toVar()
      If(blocked.not().and(enabled).and(gap.greaterThan(.01)).and(gap.lessThan(lightGap)), () => {
        const t = gap.div(lightGap)
        const point = receiver.xy.add(delta.xy.mul(gap.mul(lightGap).div(projection))).toVar()
        const radius = gap.mul(v.lightRadius).mul(sqrt(max(.001, dot(delta, delta).sub(radiusSquared)))).div(projection).toVar()
        const aa = max(.05, float(.5).mul(float(1).sub(t))).toVar()
        const outline = sheetOutline(v, point, layer).toVar()
        If(outline.lessThan(radius.negate().sub(aa)), () => { blocked.assign(true) }).Else(() => {
          layerPartial.assign(outline.lessThan(radius.add(aa)))
          anyPartial.assign(anyPartial.or(layerPartial))
          layerFootprint.assign(vec2(gap, aa))
        })
      })
    }
    If(blocked, () => { result.assign(0) }).Else(() => {
      If(anyPartial, () => {
        const visible = float(0).toVar()
        // Each sampled bulb ray tests every caster once. Elevation and the light's
        // angle both widen the footprint, without double-darkening overlaps (#50).
        Loop(64, ({ i }) => {
          const ray = sampleBulbRay(basis, cosineLimit, LIGHT_TAPS.element(i)).toVar()
          const rayVisibility = float(1).toVar()
          for (let layer = 0; layer < 2; layer++) {
            If(partial[layer]!, () => {
              const f = footprint[layer]!
              const point = receiver.xy.add(ray.xy.mul(f.x.div(max(ray.z, .0001))))
              const outline = sheetOutline(v, point, layer)
              rayVisibility.assign(min(rayVisibility, smoothstep(f.y.negate(), f.y, outline)))
            })
          }
          visible.addAssign(rayVisibility)
        })
        result.assign(visible.div(64))
      })
    })
  })
  return result
}

// ── the receiver ────────────────────────────────────────────────────────

// The multiplier, before any canvas output step: raw values, alpha 1.
function lightMultiplier(v: LightShadowValues): Vec4 {
  return Fn(() => {
    const p = vec2(uv().x, float(1).sub(uv().y)).mul(v.resolution).toVar()
    const ink = v.inkReady.greaterThan(.5).select(inkDistance(v, p), float(FIELD_RANGE)).toVar()
    const height = float(0).toVar()
    If(ink.lessThan(-GLYPH_RECEIVER_INSET), () => { height.assign(glyphHeight(v, p)) })
    const receiver = vec3(p, height).toVar()
    const light = vec3(v.light, v.lightHeight).toVar()
    const visibility = lightVisibility(v, receiver, light)
    const direction = normalize(light.sub(receiver)).toVar()
    const facing = clamp(direction.z.div(max(direction.z, .12)), 0, 1.15)
    // Normalize unoccluded horizontal surfaces to the page wash.
    // The ambient/direct ratio still reduces shadow contrast far from the bulb.
    const toLight = light.sub(receiver)
    const direct = float(LIGHT_POWER).div(max(dot(toLight, toLight), 1)).toVar()
    const shade = float(.75).add(direct.mul(visibility).mul(facing)).div(float(.75).add(direct)).toVar()
    // The page keeps a readable ambient floor while the lamp's pool moves.
    // Cool blocked light stays subtle on the chartreuse wash (decision #50).
    const away = p.sub(light.xy).toVar()
    const pool = float(.88).add(float(.12).mul(exp(dot(away, away).negate().div(float(4).mul(v.lightHeight).mul(v.lightHeight)))))
    const tint = mix(vec3(.96, .985, 1), vec3(1), visibility)
    return vec4(clamp(vec3(shade.mul(pool)).mul(tint), 0, 1), 1)
  })()
}

export interface MaskFrame {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** The page pass. It draws into a render target sampled later (passMaterial). */
export function createLightShadowMaterial() {
  const values = createLightShadowValues()
  const material = passMaterial({ name: 'light-handle', depthTest: false, depthWrite: false })
  // A render-target pass: no canvas conversion follows, so the raw multiplier lands.
  material.outputNode = lightMultiplier(values)
  freeSlotsOnDispose(material, [values.ink])
  return Object.assign(material, { values })
}

export type LightShadowMaterial = ReturnType<typeof createLightShadowMaterial>

export function setLightFrame(material: LightShadowMaterial, width: number, height: number, lightX: number, lightY: number, lightHeight = LIGHT_HEIGHT) {
  material.values.lightHeight.value = lightHeight
  material.values.resolution.value.set(width, height)
  material.values.light.value.set(lightX, lightY)
}

export function setLightInkMask(material: LightShadowMaterial, texture: THREE.Texture | null, frame: MaskFrame | null, scale = 1) {
  material.values.glyphScale.value = scale
  fillSlot(material.values.ink, texture)
  material.values.inkReady.value = texture && frame ? 1 : 0
  if (!frame) return
  material.values.inkRect.value.set(frame.x, frame.y, frame.width, frame.height)
}

/** Uploads a mask's packed bytes as-is; no colour space, no premultiplying. */
export function maskTexture(mask: Mask): THREE.DataTexture {
  const texture = new THREE.DataTexture(mask.data, mask.width, mask.height, THREE.RGBAFormat, THREE.UnsignedByteType)
  texture.flipY = true
  texture.colorSpace = THREE.NoColorSpace
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.wrapS = THREE.ClampToEdgeWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  texture.needsUpdate = true
  return texture
}
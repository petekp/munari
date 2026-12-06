// The analyzed-block candidate's node material — a sheet of glass whose
// curvature splits the colour.
//
// Shading obeys the rules in candidateShadingNodes.ts (premultiplied alpha,
// no pow() base at 0.0, output through premultipliedOutput).
//
// Ownership: this module owns the shading and the uniform nodes it reads.
// CandidateAnalyze.tsx owns the geometry, the clocks and every write to those
// nodes.

import * as THREE from 'three'
import { type Node, type UniformNode } from 'three/webgpu'
import {
  Fn,
  clamp,
  cos,
  cross,
  dot,
  exp,
  length,
  max,
  mix,
  normalize,
  pow,
  positionLocal,
  sin,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { applyCornerMask, encodeSurfaceColor, encodedOutput, type SurfaceNodes } from '@petepetrash/munari'
import { analyzeTuning } from './candidateTuning'
import { LIGHT_DIR, candidateMaterial, sampleAt } from './candidateShadingNodes'

// ── 5. the analyzed block ────────────────────────────────────────────────
//
// A thin sheet of glass laid over one block for as long as something is
// reading it. The dispersion is driven by the sheet's own curvature, so the
// colour appears where the glass bends and nowhere else — a flat pass over
// the whole block would be a filter, and a filter says nothing about which
// part is being read.
//
// TWO COLOURS, NOT SIX. The first version cycled a full spectrum along the
// block's width, which is the shape every "AI is thinking" widget on the
// web already has and reads as a loading bar rather than as glass. What
// replaced it is a duotone: the sheet leans one way and the glyph edges go
// cool, leans the other and they go warm, with the split driven by the
// same normal that drives the refraction. It also only happens under the
// read head, so the colour says WHERE the reader is rather than THAT
// something is running.

export interface PrismValues {
  readonly texel: UniformNode<'vec2', THREE.Vector2>
  readonly time: UniformNode<'float', number>
  readonly on: UniformNode<'float', number>
  readonly lift: UniformNode<'float', number>
  readonly wave: UniformNode<'float', number>
  readonly scan: UniformNode<'float', number>
  readonly scanWidth: UniformNode<'float', number>
  readonly disperse: UniformNode<'float', number>
  readonly prism: UniformNode<'float', number>
  readonly glow: UniformNode<'float', number>
  readonly edgeGain: UniformNode<'float', number>
  readonly backGain: UniformNode<'float', number>
}

// The two ends of the split. A cold blue and a soft amber, both well
// off saturation — a duotone at full chroma is a rainbow with two
// colours in it.
const COOL = uniform(new THREE.Color('#5fa8e8'))
const WARM = uniform(new THREE.Color('#e8a55f'))
// Warm, and about a fifth the strength of the specular. This is the
// "something is lit behind the page" term; past ~0.2 it stops being
// backlight and starts being a highlighter.
const BACKLIGHT = uniform(new THREE.Color('#ffcf8a'))

const luminance = (c: Node<'vec3'>) => dot(c, vec3(0.299, 0.587, 0.114))

export function createPrismMaterial(surface: SurfaceNodes) {
  const values: PrismValues = {
    texel: uniform(new THREE.Vector2(1 / 512, 1 / 512)),
    time: uniform(0),
    on: uniform(0),
    // 6px of lift. Enough that the shadowless sheet still reads as being
    // off the page through parallax alone when the reader scrolls.
    lift: uniform(analyzeTuning.lift),
    // 1.6px of ripple. The dispersion below is proportional to the
    // sheet's slope, so this number sets the rainbow's strength as much
    // as `prism` does — they are one knob wearing two names, and the
    // wave is the one to reach for first because it is also the shape.
    wave: uniform(analyzeTuning.wave),
    scan: uniform(1),
    scanWidth: uniform(analyzeTuning.scanWidth),
    disperse: uniform(analyzeTuning.disperse),
    // Raised, because the colour is now gated by the scan band and only
    // reaches full strength on the few glyph rows under it.
    prism: uniform(analyzeTuning.prism),
    glow: uniform(analyzeTuning.glow),
    edgeGain: uniform(analyzeTuning.edgeGain),
    backGain: uniform(analyzeTuning.backGain),
  }
  const material = candidateMaterial()
  const at = uv()

  const a = at.x.mul(6.2).add(values.time.mul(1.35)).toVar()
  const b = at.y.mul(4.1).sub(values.time.mul(1.05)).toVar()
  const w = sin(a).mul(cos(b))
  material.positionNode = positionLocal.add(vec3(0, 0, values.lift.add(values.wave.mul(w)).mul(values.on)))
  // Analytic normal of the same surface, in content px.
  const dx = vec3(1, 0, values.wave.mul(cos(a)).mul(cos(b)).mul(6.2).mul(values.on))
  const dy = vec3(0, 1, values.wave.mul(sin(a).negate()).mul(sin(b)).mul(4.1).mul(values.on))
  const normal = varying(normalize(cross(dx, dy)))

  material.outputNode = Fn(() => {
    const n = normalize(normal).toVar()
    const disp = n.xy.mul(values.disperse).mul(values.on)

    const c = sampleAt(surface.map, at).toVar()
    const red = sampleAt(surface.map, at.add(disp)).r
    const blue = sampleAt(surface.map, at.sub(disp)).b
    const split = vec3(mix(c.r, red, values.on), c.g, mix(c.b, blue, values.on))

    // Where the glyphs are, in gradient terms. The block's background is
    // opaque, so alpha says nothing here and luminance has to.
    const stepX = vec2(values.texel.x, 0)
    const stepY = vec2(0, values.texel.y)
    const gx = luminance(sampleAt(surface.map, at.add(stepX)).rgb).sub(
      luminance(sampleAt(surface.map, at.sub(stepX)).rgb),
    )
    const gy = luminance(sampleAt(surface.map, at.add(stepY)).rgb).sub(
      luminance(sampleAt(surface.map, at.sub(stepY)).rgb),
    )
    const edge = clamp(length(vec2(gx, gy)).mul(values.edgeGain), 0, 1)

    // The read head: a band that walks the block top to bottom.
    const band = at.y.sub(values.scan).div(values.scanWidth)
    const scan = exp(band.mul(band).negate()).toVar()

    // Which way the sheet is leaning decides which of the two colours the
    // glyph edge picks up. Multiplied by the scan so the colour is only
    // ever where the reader is.
    const duo = mix(COOL, WARM, clamp(n.x.mul(26).add(0.5), 0, 1))
    const prism = edge.mul(duo).mul(values.prism).mul(values.on).mul(scan).mul(c.a)

    // The backlight: warm, broad, and behind the read head rather than on
    // it. The 0.55 power is what spreads it past the band's own width —
    // a glow the same width as the scan looks like a scanner, and a glow
    // wider than it looks like something behind the page is lit.
    const backlight = BACKLIGHT.mul(pow(max(scan, 1e-4), 0.55))
      .mul(values.backGain)
      .add(scan.mul(values.glow))
      .mul(values.on)
      .mul(c.a)

    const spec = pow(max(dot(n, LIGHT_DIR), 1e-4), 30)
    const sheen = spec.mul(0.22).mul(values.on).mul(c.a)

    return encodedOutput(
      applyCornerMask(encodeSurfaceColor(vec4(split.add(prism).add(backlight).add(sheen), c.a)), surface.radiusMask()),
    )
  })()
  return { material, values }
}

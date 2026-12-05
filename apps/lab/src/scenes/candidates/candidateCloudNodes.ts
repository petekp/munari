// The pixel-cloud candidate's node material — one flying quad per texel-block
// of the capture.
//
// Shading obeys the rules in candidateShadingNodes.ts, and a fade is applied
// after the sRGB encode (fadedAfterEncode).
//
// Ownership: this module owns the shading and the uniform nodes it reads.
// CandidateDissolve.tsx owns the geometry, the clocks and every write to
// those nodes.

import * as THREE from 'three'
import { type UniformNode } from 'three/webgpu'
import {
  Discard,
  Fn,
  attribute,
  cameraProjectionMatrix,
  clamp,
  cos,
  float,
  floor,
  length,
  mix,
  modelViewMatrix,
  positionGeometry,
  sin,
  smoothstep,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { type SurfaceNodes } from '@petepetrash/munari'
import { dissolveTuning } from './candidateTuning'
import { PI, candidateMaterial, sampleAt, texelCount, fadedAfterEncode } from './candidateShadingNodes'

// ── 4. the pixel cloud ───────────────────────────────────────────────────
//
// One quad per texel-block of the capture, flown along a bowed path with a
// per-particle phase offset. Two clouds run at once — one leaving the tile
// it came from, one arriving at the tile it becomes — because a material
// can only reach the texture of the Surface it belongs to, so the crossing
// is staged as two presenters overlapping in the middle rather than one
// cloud that changes its mind.
//
// THE GRAIN RESOLVES. At rest a grain is not a block of one colour: its
// quad interpolates uv across its own footprint, so the field of grains
// reconstructs the capture exactly, texel for texel. In flight the spread
// collapses to a point sample and the grain is a chunky mote. Easing that
// spread back in as a grain lands is what dissolves "pixels" into the
// full-resolution element with no step anywhere — the pop this replaces
// was the landed cloud being a 1.7px mosaic that then swapped for the
// real thing.

export interface CloudValues {
  readonly t: UniformNode<'float', number>
  readonly travel: UniformNode<'vec3', THREE.Vector3>
  readonly swirl: UniformNode<'float', number>
  readonly bulge: UniformNode<'float', number>
  readonly twist: UniformNode<'float', number>
  readonly stagger: UniformNode<'float', number>
  readonly reverse: UniformNode<'float', number>
  readonly fade: UniformNode<'float', number>
  readonly spark: UniformNode<'float', number>
  readonly flare: UniformNode<'color', THREE.Color>
  readonly flareGain: UniformNode<'float', number>
}

/**
 * @param grain One texel-block in px: the grains are square at rest, so at
 *   this size they tile the capture with no gap.
 * @param pitchUv The grain's footprint in uv, for the landing resolve.
 */
export function createCloudMaterial(surface: SurfaceNodes, grain: number, pitchUv: THREE.Vector2) {
  const values: CloudValues = {
    t: uniform(0),
    travel: uniform(new THREE.Vector3()),
    // Lateral wander. At 34px the cloud is visibly a cloud without any
    // grain travelling far enough to be read as a separate object.
    swirl: uniform(dissolveTuning.swirl),
    bulge: uniform(dissolveTuning.bulge),
    twist: uniform(dissolveTuning.twist),
    // Fraction of the flight spent handing out start times. Without the
    // stagger every grain arrives on the same frame and the landing is a
    // shutter rather than a settling.
    stagger: uniform(dissolveTuning.stagger),
    reverse: uniform(0),
    fade: uniform(1),
    // Near zero. The figures are mostly pale field, and at the old 0.22
    // the two overlapping clouds saturated to a white blob mid-crossing
    // (2026-08-20) — the flare colour, not added light, carries the
    // flight now.
    spark: uniform(dissolveTuning.spark),
    flare: uniform(new THREE.Color()),
    // How far toward the other figure's colour a grain gets at the top of
    // its arc. High on purpose: the tiles carry almost no ink, so the
    // flare hue is the only thing that keeps the mid-crossing cloud from
    // reading as white. The outline still survives — 0.85 leaves 15% of
    // the grain's own colour, and the stroke is 3px against a pale field.
    flareGain: uniform(dissolveTuning.flareGain),
  }
  const material = candidateMaterial({ side: THREE.DoubleSide })
  const corner = attribute<'vec2'>('aCorner', 'vec2')
  const seed = attribute<'vec3'>('aSeed', 'vec3')
  const grainUv = varying(attribute<'vec2'>('aUv', 'vec2'))
  const quad = varying(corner)

  const s = clamp(values.t.sub(seed.z.mul(values.stagger)).div(float(1).sub(values.stagger)), 0, 1)
  const e = s.mul(s).mul(float(3).sub(s.mul(2)))
  // Arriving clouds run the same path backwards, so both halves of the
  // crossing share one arc and meet travelling the same way.
  const phase = mix(e, float(1).sub(e), values.reverse).toVar()
  const arc = sin(phase.mul(PI)).toVar()
  const flown = mix(positionGeometry, positionGeometry.add(values.travel), phase)
  const ang = seed.x.mul(2 * PI).add(phase.mul(values.twist))
  const r = values.swirl.mul(arc).mul(seed.y.add(0.35))
  const p = flown.add(vec3(cos(ang).mul(r), sin(ang).mul(r), arc.mul(values.bulge).mul(seed.y.add(0.3))))

  // Billboarded in view space. Grains swell in the middle of the flight
  // so the cloud reads as a cloud rather than as a grid in transit, and
  // shrink back to exactly one texel-block at both ends.
  const mv = modelViewMatrix.mul(vec4(p, 1)).toVar()
  const swell = corner.mul(grain).mul(arc.mul(1.35).add(1))
  material.vertexNode = cameraProjectionMatrix.mul(vec4(mv.xy.add(swell), mv.z, mv.w))
  const reach = varying(arc)

  material.outputNode = Fn(() => {
    // The resolve, staged by how far this grain is from rest. In the air a
    // grain shows one sample of a COARSE mosaic cell — up to seven grains
    // share each cell, so what settles first is a field of big soft
    // pixels. As the arc falls the cell pitch shrinks to one grain, and only
    // at rest does the sharp term spread the sample across its own texel
    // footprint, at which point the field IS the capture and the DOM swap
    // at t = 1 has nothing left to reveal. 2026-08-20: the pitch was
    // missing from the material and silently zero, so no grain ever
    // resolved past one texel and the swap arrived as a pop.
    const pitch = vec2(pitchUv.x, pitchUv.y)
    const fullUv = grainUv.add(quad.mul(pitch))
    // The coarse pass is a BUMP, not a ramp: cells swell only while a
    // grain is just off rest, so the pixelation reads as an image-space
    // mosaic on the assembling figure. Mid-flight the bump is over and a
    // grain is back to its own texel — a ramp held the whole flight at
    // 7-grain cells, whose centres mostly miss the 3px stroke, and the
    // cloud stopped carrying the figure at all.
    const cells = smoothstep(0.015, 0.06, reach)
      .mul(5)
      .mul(float(1).sub(smoothstep(0.12, 0.38, reach)))
      .add(1)
    const cell = pitch.mul(cells)
    const mosaic = floor(fullUv.div(cell)).add(0.5).mul(cell)
    const clamped = clamp(mosaic, pitch.mul(0.5), vec2(1).sub(pitch.mul(0.5)))
    const sharp = float(1).sub(smoothstep(0, 0.03, reach))
    // At rest the store matches the device grid, so the texel under this
    // fragment is the one to show. The interpolated uv lands a hair off the
    // texel centre, and the filter mixed in a neighbour: the landed stroke
    // differed from its page copy by one level on 2 px (gate:handoff-fidelity,
    // 2026-12-05).
    const texels = texelCount(surface.map)
    const texelUv = floor(fullUv.mul(texels)).add(0.5).div(texels)
    const c = sampleAt(surface.map, mix(clamped, texelUv, sharp)).toVar()
    Discard(c.a.lessThan(0.02))

    // Each cloud carries its colour toward the OTHER tile's as it crosses,
    // so where the two clouds hand over they are the same colour and the
    // seam has nothing to show. Premultiplied: the target colour is scaled
    // by the grain's own alpha.
    const carried = mix(c.rgb, values.flare.mul(c.a), reach.mul(values.flareGain))
    const rgb = carried.add(values.spark.mul(reach).mul(c.a))

    // Square while it is part of the element, round while it is a particle in
    // the air.
    const disc = float(1).sub(smoothstep(0.34, 0.5, length(quad)))
    const m = mix(1, disc, smoothstep(0, 0.18, reach))
    // The disc edge and the crossfade scale AFTER the encode — the
    // transfer curve lifts premultiplied rgb at fractional alpha, and with
    // the whole flight spent below full fade the lift stacked across
    // overlapping grains into a white-hot core (2026-08-20).
    return fadedAfterEncode(vec4(rgb, c.a), m.mul(values.fade))
  })()
  return { material, values }
}

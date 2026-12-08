// The ripple candidate's node materials — the press-pinned sticker that flaps
// outward from the finger, and its drop shadow.
//
// Shading obeys the rules in candidateShadingNodes.ts (premultiplied alpha,
// the control's own silhouette, no pow() base at 0.0, outputs through
// premultipliedOutput).
//
// Ownership: this module owns the wave field, the shading and the uniform
// nodes it reads. CandidateRipple.tsx owns the geometry, the clocks and every
// write to those nodes.

import * as THREE from 'three'
import { type Node, type UniformArrayNode, type UniformNode } from 'three/webgpu'
import {
  Fn,
  If,
  clamp,
  cos,
  distance,
  dot,
  exp,
  float,
  length,
  max,
  min,
  mix,
  normalize,
  pow,
  positionLocal,
  sin,
  smoothstep,
  uniform,
  uniformArray,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { applyCornerMask, encodeSurfaceColor, encodedOutput, premultipliedOutput, type SurfaceNodes } from '@petepetrash/munari'
import { rippleTuning } from './candidateTuning'
import { LIGHT_DIR, PI, candidateMaterial, sampleAt } from './candidateShadingNodes'

// ── 1. ripple ────────────────────────────────────────────────────────────
//
// The control is a sticker pinned under the finger. The press holds the
// point of contact to the page; everything AWAY from the finger lifts and
// flaps like a flag, waves radiating outward from the press, then settles
// flat. Three consequences carry the whole read:
//
//   THE SILHOUETTE MOVES. The wave is real displacement, big enough to
//   bend the control's own edge. The first version kept the outline still
//   and shaded an interior ring, which is the CSS ripple with extra steps.
//
//   THE RISE IS REAL DEPTH. One world unit is one CSS pixel, so the far
//   corners lifting `rippleTuning.lift` px off the page gain honest
//   perspective — the control grows and leans, which no transform: scale()
//   reproduces.
//
//   THE LIGHT IS BALANCED. Shading is the surface normal against the
//   shared light, MINUS the flat surface's own response, so a flat region
//   shades to exactly zero. The first version summed slope magnitudes,
//   which biased negative and darkened the whole control to its clamp.
//
//   PRESSES ADD. Each press is its own wave with its own clock, and the
//   field is their sum — a second click mid-flight raises a second ring
//   through the first instead of restarting it. Every wave ends through
//   the settle window: past `settle` its envelope tapers to zero height
//   AND zero velocity, so the sheet is flat and still before the DOM
//   takes the pixels back. The first version landed at sin's full exit
//   slope, and the swap read as a stop rather than a settle.

/** Concurrent press waves a ripple field carries; excess presses recycle
 *  the oldest slot. */
export const RIPPLE_MAX_WAVES = 6

/**
 * The wave field's inputs. The control and its shadow each own one, and the
 * frame loop writes both, so the two stay in step only as long as it does.
 */
export interface RippleField {
  readonly size: UniformNode<'vec2', THREE.Vector2>
  /** The wave slots, written in place; the field reads the first `count`. */
  readonly origins: THREE.Vector2[]
  readonly times: number[]
  readonly originNode: UniformArrayNode<'vec2'>
  readonly timeNode: UniformArrayNode<'float'>
  readonly count: UniformNode<'float', number>
  readonly lift: UniformNode<'float', number>
  readonly bend: UniformNode<'float', number>
  readonly waveLen: UniformNode<'float', number>
  readonly flap: UniformNode<'float', number>
  readonly settle: UniformNode<'float', number>
  readonly tail: UniformNode<'float', number>
}

function createRippleField(): RippleField {
  const origins = Array.from({ length: RIPPLE_MAX_WAVES }, () => new THREE.Vector2())
  const times = new Array<number>(RIPPLE_MAX_WAVES).fill(1)
  return {
    size: uniform(new THREE.Vector2(1, 1)),
    origins,
    times,
    originNode: uniformArray<'vec2'>(origins, 'vec2').setName('rippleOrigins'),
    timeNode: uniformArray<'float'>(times, 'float').setName('rippleTimes'),
    count: uniform(0),
    lift: uniform(rippleTuning.lift),
    bend: uniform(rippleTuning.bend),
    waveLen: uniform(60),
    flap: uniform(rippleTuning.flapCycles * 2 * PI),
    settle: uniform(rippleTuning.settle),
    tail: uniform(rippleTuning.tail),
  }
}

// The wave field, shared verbatim by the control's vertex stage and the
// shadow's — the shadow is believable exactly as long as the two agree on
// where the surface is. Returns (height, in-plane slope gradient) of the
// summed field at content point p (content y runs down).
function rippleField(p: Node<'vec2'>, field: RippleField): Node<'vec3'> {
  return Fn(() => {
    const z = float(0).toVar()
    const grad = vec2(0).toVar()
    const span = max(length(field.size).mul(0.5), 1).toVar()
    for (let i = 0; i < RIPPLE_MAX_WAVES; i++) {
      If(field.count.greaterThan(i), () => {
        const origin = field.originNode.element(i)
        const time = field.timeNode.element(i)
        const t = clamp(time, 1e-4, 1).toVar()
        const d = distance(p, origin).toVar()
        const far = clamp(d.div(span), 0, 1).toVar()

        // Up fast — the 0.7 power puts the peak around a third of the run,
        // where a finger's own press peaks — then out through the settle
        // window, value and velocity both zero at t = 1. Zero at t = 0 too:
        // the clamped t left the sheet lifted by a fraction of a pixel in the
        // scene's first frame, 1,118 px off the page at DPR 1
        // (gate:handoff-fidelity, 2026-12-05).
        const rising = sin(pow(t, 0.7).mul(PI)).mul(float(1).sub(smoothstep(field.settle, 1, t)))
        const env = time.greaterThan(0).select(rising, float(0)).toVar()

        // Pinned at the finger: both terms carry the far-field weight, so
        // the pressed point never moves and the free corners do the flapping.
        const rise = field.lift.mul(pow(max(far, 1e-4), 1.4))

        // The wave travels. xi is the retarded phase in cycles — how many
        // wavelengths have swept past this point; negative means the front
        // has not arrived and the sheet is still flat there. Without the
        // front the sinusoid is a standing pattern the whole sheet wears
        // from the first frame (seen 2026-08-20: rings spanning the surface
        // within two frames of the click). The lead-in keeps the front C1
        // so the light shows no crease at the leading ring; the decay calms
        // the train so one ring leads and a couple follow.
        const xi = field.flap.mul(t).div(2 * PI).sub(d.div(field.waveLen)).toVar()
        const lead = smoothstep(0, 0.35, xi).toVar()
        const decay = exp(max(xi, 0).negate().div(field.tail)).toVar()
        const phase = xi.mul(2 * PI).toVar()
        const wave = xi.lessThanEqual(0).select(float(0), sin(phase).mul(decay).mul(lead))
        z.addAssign(env.mul(rise.add(field.bend.mul(wave).mul(far))))

        // dz/dd, analytically (dxi/dd = -1/waveLen). The far-field ramp of
        // the wave term contributes an order less than the wave itself and
        // is dropped.
        const ls = clamp(xi.div(0.35), 0, 1)
        const dLead = ls.mul(float(1).sub(ls)).mul(6).div(0.35)
        const dWave = xi.greaterThan(0).select(
          cos(phase).mul(2 * PI).mul(lead).add(sin(phase).mul(dLead.sub(lead.div(field.tail)))).mul(decay),
          float(0),
        )
        const slope = env.mul(
          field.lift
            .mul(1.4)
            .mul(pow(max(far, 1e-3), 0.4))
            .div(span)
            .sub(field.bend.mul(dWave).mul(far).div(field.waveLen)),
        )
        const dir = d.greaterThan(1e-3).select(p.sub(origin).div(d), vec2(0))
        grad.addAssign(dir.mul(slope))
      })
    }
    return vec3(z, grad.x, grad.y)
  })()
}

// uv.y runs bottom → top; the click arrives in content coordinates, which
// run top → bottom.
function contentPoint(at: Node<'vec2'>, size: Node<'vec2'>): Node<'vec2'> {
  return vec2(at.x.mul(size.x), float(1).sub(at.y).mul(size.y))
}

export interface RippleValues extends RippleField {
  // Gain on the balanced lambert term (rippleTuning.shadeGain): enough to
  // read the wave's tilt without bleaching the label.
  readonly shadeGain: UniformNode<'float', number>
}

export function createRippleMaterial(surface: SurfaceNodes) {
  const values: RippleValues = { ...createRippleField(), shadeGain: uniform(rippleTuning.shadeGain) }
  const material = candidateMaterial()
  const at = uv()
  const field = rippleField(contentPoint(at, values.size), values).toVar()
  material.positionNode = positionLocal.add(vec3(0, 0, field.x))
  // Content y runs down; the world's runs up. Flip so the shared light
  // means the same thing here as everywhere else.
  const normal = varying(vec3(field.y.negate(), field.z, 1).normalize())
  material.outputNode = Fn(() => {
    const c = sampleAt(surface.map, at).toVar()
    const n = normalize(normal)
    // Relative to flat: a face turned toward the light brightens, turned
    // away darkens, and an undisplaced pixel is untouched — which is what
    // keeps the control its own colour for the whole press.
    const facing = dot(n, LIGHT_DIR).toVar()
    const lit = facing.sub(LIGHT_DIR.z).mul(values.shadeGain)
    const spec = pow(max(facing, 1e-4), 34).sub(pow(max(LIGHT_DIR.z, 1e-4), 34))
    const rgb = c.rgb.add(clamp(lit.add(spec.mul(0.5)), -0.35, 0.6).mul(c.a))
    return encodedOutput(applyCornerMask(encodeSurfaceColor(vec4(rgb, c.a)), surface.radiusMask()))
  })()
  return { material, values }
}

export interface RippleShadowValues extends RippleField {
  readonly shadowAlpha: UniformNode<'float', number>
  readonly shadowSoft: UniformNode<'float', number>
}

// The shadow is the same grid, relit as its own projection: each vertex
// slides along the light onto the page plane, so the dark shape IS the
// deformed sheet's outline — it spreads where the sheet lifts, keeps the
// pinned point dark and tight, and vanishes with the settle window because
// its height does. No blur pass: the penumbra is the edge feather widening
// with the caster's height.
export function createRippleShadowMaterial() {
  const values: RippleShadowValues = {
    ...createRippleField(),
    shadowAlpha: uniform(rippleTuning.shadowAlpha),
    shadowSoft: uniform(rippleTuning.shadowSoft),
  }
  const material = candidateMaterial()
  const at = uv()
  const field = rippleField(contentPoint(at, values.size), values).toVar()
  const height = varying(field.x)
  // Project the lifted point along the light onto the page. The grid
  // stretches past the quad where the sheet rises, which is the whole
  // reason this is a mesh and not a repainted rectangle.
  const slide = LIGHT_DIR.xy.div(LIGHT_DIR.z).mul(field.x)
  material.positionNode = vec3(positionLocal.xy.sub(slide), 0)
  material.outputNode = Fn(() => {
    const k = clamp(max(height, 0).div(max(values.lift, 1)), 0, 1).toVar()
    // Distance to the caster's own edge, in content px. Feather widens
    // with height: contact-tight where the sheet is pinned, penumbral
    // where it flies.
    const edge = min(
      min(at.x, float(1).sub(at.x)).mul(values.size.x),
      min(at.y, float(1).sub(at.y)).mul(values.size.y),
    )
    const feather = mix(1, max(values.shadowSoft, 1), k)
    const body = smoothstep(0, feather, edge)
    // Zero at contact — a landed sticker is page again, and pages do not
    // shadow themselves — rising fast, then thinning as the gap grows.
    const occ = clamp(k.mul(3), 0, 1).mul(float(1).sub(k.mul(0.45)))
    return premultipliedOutput(vec4(0, 0, 0, values.shadowAlpha.mul(body).mul(occ)))
  })()
  return { material, values }
}

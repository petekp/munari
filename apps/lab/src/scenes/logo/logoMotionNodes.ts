// The logo letter's motion — the weave, the rings and the stretch, in TSL, as
// one description that both shader stages read.
//
// Ownership: the motion. The letter's material is `logoNodes.ts`.

import { Loop, cos, dot, exp, float, length, max, sin, step, vec2, vec3 } from 'three/tsl'
import type { Node } from 'three/webgpu'
import { RIPPLE } from './logoLaw'
import type { LetterUniforms } from './logoNodes'

/*
 * The letter's MOTION, described once and shared by both stages — the
 * same contract as the height, for the same reason: the gel weave
 * used to live twice (vertex displacement, fragment lighting slope),
 * and two hand-kept copies of one field are drift with a deadline the
 * moment dials land on them. The vertex displaces by motionDisp, the
 * fragment lights motionSlope, and they can only be the same surface.
 *
 * Three motions, each zero at a handoff through its own folded gate:
 *   · the WEAVE — one swell field the whole WORD shares: phases are
 *     continuous in the word's frame (q + waveOrigin), so a crest
 *     marches out of one letter and into the next instead of six
 *     letters churning on private phase salts — that churn read as
 *     erratic shaking, never a wave (2026-08-14). It is a trochoid
 *     ORBIT (Gerstner), not a height field: every point of the sheet
 *     rolls in a small circle, surge in the plane against heave out
 *     of it. That is what a face-on eye can actually see — height
 *     alone reaches it only through lighting, and two thirds of the
 *     deck is too matte to carry lighting, so the sea was invisible
 *     on most of the word. The surge rolls the INK itself, which
 *     every material shows. Steady: excitation never pumps it. jelly
 *     is the orbit radius in px; 0 pins the flat plane.
 *   · the RINGS — a strike (a tap on the letter) drops a wave packet
 *     into the slot buffer: a ring expanding at fixed front speed,
 *     Gaussian along its radius, ringing down on RIPPLE.tau, thinning
 *     as it spreads. The physics arrives in plane px via ripK (the
 *     RIPPLE em constants × font px).
 *   · the STRETCH — travel squashes and stretches the plane along
 *     velDir, area-conserving, soft-saturated JS-side
 *     (stretchAmount); at stretch 0 the remap is identity exactly.
 *
 * Stretch remaps FINAL vertex positions only. Everything else — the
 * height fields, the weave, the rings — reads the undeformed plane
 * point q, which is what the fragment rebuilds from uv. uv is glued to
 * its vertex, so no vertex remap can move it, and the two stages agree
 * under stretch by construction rather than by bookkeeping.
 */

/** The weave's two phases at undeformed plane point q — crossed
 *  waves traveling in opposite senses along the dialed frame,
 *  phased in the WORD's coordinates so the field is continuous
 *  from letter to letter. */
function wavePhases(u: LetterUniforms, q: Node<'vec2'>): Node<'vec2'> {
  const qw = q.add(u.waveOrigin)
  const w = vec2(dot(qw, u.waveDir), dot(qw, vec2(u.waveDir.y.negate(), u.waveDir.x)))
  return vec2(w.x.mul(u.waveK.x).add(u.time.mul(u.waveW.x)), w.y.mul(u.waveK.y).sub(u.time.mul(u.waveW.y)))
}

/** How the two waves share the orbit: the swell dominates hard —
 *  one wave clearly travels, the cross ripple only seasons it. One
 *  constant feeds BOTH motionDisp and motionSlope — the two must
 *  describe the same surface, so the mix may exist only once. */
const WEAVE_MIX = [0.85, 0.15] as const

/** Displacement at q: xy = in-plane drift (the weave's surge and
 *  each ring's radial push), z = height. One slot loop serves both,
 *  so the vertex pays the strike buffer once. Call inside a Fn. */
export function motionDisp(u: LetterUniforms, q: Node<'vec2'>): Node<'vec3'> {
  const a = wavePhases(u, q)
  const t = vec2(u.waveDir.y.negate(), u.waveDir.x)
  // The trochoid orbit, radius orb per wave: surge -orb·sin along
  // the wave's own axis against heave +orb·cos out of the plane.
  // The quarter turn between them IS the circle, and its sense is
  // the physics — a point riding a crest travels WITH the wave, so
  // a passing swell carries the paint rather than shaking it.
  // Crests pinch and troughs broaden, the way water and cloth do.
  const orb = u.jelly.mul(vec2(WEAVE_MIX[0], WEAVE_MIX[1]))
  const d = vec3(
    orb.x.negate().mul(sin(a.x)).mul(u.waveDir).sub(orb.y.mul(sin(a.y)).mul(t)),
    orb.x.mul(cos(a.x)).add(orb.y.mul(cos(a.y))),
  ).toVar()
  Loop(RIPPLE.slots, ({ i }) => {
    const rp = u.ripples.element(i)
    const age = u.time.sub(rp.z)
    const rv = q.sub(rp.xy)
    const r = max(length(rv), 1e-3)
    const behind = r.sub(u.ripK.y.mul(age))
    const ring = u.ripAmp
      .mul(rp.w)
      .mul(step(0, age))
      .mul(exp(age.negate().div(u.ripK.w)))
      .mul(exp(behind.negate().mul(behind).div(u.ripK.z.mul(u.ripK.z))))
      .div(float(1).add(r.div(u.ripK.z.mul(4))))
    d.z.addAssign(ring.mul(sin(u.ripK.x.mul(behind))))
    d.xy.addAssign(rv.div(r).mul(ring).mul(cos(u.ripK.x.mul(behind))).mul(0.35))
  })
  return d
}

/** The height gradient of motionDisp in MATERIAL coordinates — the
 *  q a fragment rebuilds from its uv, which is the same q its vertex
 *  displaced from. All three radial ring factors are differentiated
 *  (carrier, packet, spread): exact is cheaper than the argument
 *  about what to drop.
 *
 *  The surge tilts the true surface by a further 1/(1 - steepness ·
 *  cos), dropped on purpose: it is a few percent of shading at the
 *  shipped steepness (~0.22), it costs a divide that blows up at
 *  the trochoid's cusp, and the surge is already doing its real
 *  work in the paint, where a face-on eye is looking. Call inside a Fn. */
export function motionSlope(u: LetterUniforms, q: Node<'vec2'>): Node<'vec2'> {
  const a = wavePhases(u, q)
  const t = vec2(u.waveDir.y.negate(), u.waveDir.x)
  const orb = u.jelly.mul(vec2(WEAVE_MIX[0], WEAVE_MIX[1]))
  const sl = orb.x
    .negate()
    .mul(u.waveK.x)
    .mul(sin(a.x))
    .mul(u.waveDir)
    .sub(orb.y.mul(u.waveK.y).mul(sin(a.y)).mul(t))
    .toVar()
  // Written out by JavaScript, because this canvas draws four samples per pixel
  // and a shader loop costs Safari more there (platform.md #66).
  for (let i = 0; i < RIPPLE.slots; i++) {
    const rp = u.ripples.element(i)
    const age = u.time.sub(rp.z)
    const rv = q.sub(rp.xy)
    const r = max(length(rv), 1e-3)
    const behind = r.sub(u.ripK.y.mul(age))
    const w2 = u.ripK.z.mul(u.ripK.z)
    const pack = exp(behind.negate().mul(behind).div(w2))
    const spread = float(1).div(float(1).add(r.div(u.ripK.z.mul(4))))
    const base = u.ripAmp.mul(rp.w).mul(step(0, age)).mul(exp(age.negate().div(u.ripK.w)))
    const dz = base
      .mul(pack)
      .mul(spread)
      .mul(
        u.ripK.x
          .mul(cos(u.ripK.x.mul(behind)))
          .sub(behind.mul(2).div(w2).mul(sin(u.ripK.x.mul(behind))))
          .sub(spread.div(u.ripK.z.mul(4)).mul(sin(u.ripK.x.mul(behind)))),
      )
    sl.addAssign(dz.mul(rv.div(r)))
  }
  return sl
}

/** Travel deformation of a FINAL vertex position: area-conserving
 *  squash-and-stretch about the letter's center — long by 1 + s
 *  along the motion, thin by 1 / (1 + s) across it. */
export function motionStretch(u: LetterUniforms, q: Node<'vec2'>): Node<'vec2'> {
  const along = float(1).add(u.stretch)
  const t = vec2(u.velDir.y.negate(), u.velDir.x)
  return u.velDir.mul(dot(q, u.velDir).mul(along)).add(t.mul(dot(q, t).div(along)))
}

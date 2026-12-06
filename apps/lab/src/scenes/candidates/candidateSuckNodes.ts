// The copy candidate's node material — the code block drawn into the cursor.
//
// Shading obeys the rules in candidateShadingNodes.ts, and a fade is applied
// after the sRGB encode (encodedOutput).
//
// Ownership: this module owns the shading and the uniform nodes it reads.
// CandidateCopy.tsx owns the geometry, the clocks and every write to those
// nodes.

import * as THREE from 'three'
import { type UniformNode } from 'three/webgpu'
import {
  Fn,
  clamp,
  cos,
  dot,
  float,
  length,
  max,
  normalize,
  pow,
  positionGeometry,
  sin,
  smoothstep,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { applyCornerMask, encodeSurfaceColor, encodedOutput, type SurfaceNodes } from '@petepetrash/munari'
import { copyTuning } from './candidateTuning'
import { LIGHT_DIR, PI, candidateMaterial, sampleAt } from './candidateShadingNodes'

// ── 6. the copy, drawn into the cursor ───────────────────────────────────
//
// The page keeps its code block: this is a Twin, and the thing that flies
// is a second presentation of the same content. That is the whole reason
// the gesture reads as COPY rather than as move — the original never left,
// and there was no moment when it was not there to be seen.

export interface SuckValues {
  readonly cursor: UniformNode<'vec2', THREE.Vector2>
  readonly t: UniformNode<'float', number>
  readonly span: UniformNode<'float', number>
  readonly twist: UniformNode<'float', number>
  readonly arc: UniformNode<'float', number>
  readonly lag: UniformNode<'float', number>
  readonly sway: UniformNode<'vec2', THREE.Vector2>
  readonly diffuse: UniformNode<'float', number>
  readonly specPow: UniformNode<'float', number>
  readonly specGain: UniformNode<'float', number>
}

export function createSuckMaterial(surface: SurfaceNodes) {
  const values: SuckValues = {
    cursor: uniform(new THREE.Vector2()),
    t: uniform(0),
    span: uniform(1),
    // A little over half a turn. Past ~4 radians the sheet passes edge-on
    // twice and flickers; below ~1.5 it reads as a slide, not a draw-in.
    twist: uniform(copyTuning.twist),
    // Peak height off the page, mid-flight. The sheet has to pass OVER
    // the block it came from, or the copy looks like it is being filed
    // behind the original rather than taken away from it.
    arc: uniform(copyTuning.arc),
    // Fraction of the flight spent handing out per-vertex start times by
    // distance from the cursor. This is the whole gesture: at 0 the block
    // scales toward a point, which is a transform, not a suction.
    lag: uniform(copyTuning.lag),
    sway: uniform(new THREE.Vector2()),
    diffuse: uniform(copyTuning.diffuse),
    specPow: uniform(copyTuning.specPow),
    specGain: uniform(copyTuning.specGain),
  }
  const material = candidateMaterial({ side: THREE.DoubleSide })
  const at = uv()
  const rel0 = positionGeometry.xy.sub(values.cursor)
  const dist = length(rel0).toVar()
  const reach = dist.div(max(values.span, 1e-4)).toVar()
  // The near corner goes first and the far corner trails. Without the
  // lag the block scales toward a point, which is a transform anyone can
  // write; with it the sheet is drawn in like cloth through a ring.
  const t = clamp(values.t.sub(values.lag.mul(reach)).div(float(1).sub(values.lag)), 0, 1).toVar()
  const e = t.mul(t).mul(float(3).sub(t.mul(2))).toVar()

  const ang = e.mul(values.twist).mul(float(1).sub(clamp(reach, 0, 1)))
  const ca = cos(ang)
  const sa = sin(ang)
  const rel = vec2(rel0.x.mul(ca).sub(rel0.y.mul(sa)), rel0.x.mul(sa).add(rel0.y.mul(ca))).toVar()

  // The normal includes radial shrink and sway, not just arc height.
  // Twist's radial derivative is parallel to the angular tangent and
  // cancels from their cross product; dir still needs the rotated basis.
  const easeSlope = t
    .mul(float(1).sub(t))
    .mul(6)
    .mul(values.lag)
    .div(max(values.span, 1e-4).mul(max(float(1).sub(values.lag), 1e-3)))
  const bowSlope = cos(e.mul(PI)).mul(PI).mul(easeSlope)
  const radialScale = float(1).sub(e).add(dist.mul(easeSlope))
  const dir = dist.greaterThan(1e-3).select(rel.div(dist), vec2(0))
  const deformed = vec3(
    values.arc.mul(bowSlope).mul(dir.x),
    values.arc.mul(bowSlope).mul(dir.y),
    radialScale.sub(bowSlope.mul(dot(values.sway, dir))),
  ).toVar()
  // Fully collapsed points have no tangent plane and must not emit NaN.
  const normal = varying(dot(deformed, deformed).greaterThan(1e-12).select(normalize(deformed), vec3(0, 0, 1)))

  // The bow: a per-run sideways drift, zero at both ends of the flight,
  // so the sheet still leaves the block and lands in the cursor — only
  // the road between them changes run to run.
  const bow = sin(e.mul(PI))
  material.positionNode = vec3(
    values.cursor.add(rel.mul(float(1).sub(e))).add(values.sway.mul(bow)),
    bow.mul(values.arc),
  )

  material.outputNode = Fn(() => {
    const c = sampleAt(surface.map, at).toVar()
    // Specular relative to flat, so an untipped pixel is untouched: the
    // sheet glints as it turns without ever changing its own colour. The
    // first version added a flat "heat" term instead, and the whole block
    // washed out on its way in.
    const n = normalize(normal)
    const facing = dot(n, LIGHT_DIR).toVar()
    // Two bounds, not one. The diffuse tip shading is capped at ±diffuse
    // (default 0.1), because the block is near-black and any broad
    // addition is a large relative shift — one shared 0.45 cap turned the
    // whole flying sheet mid-grey (2026-08-20). The glint is tight
    // (specPow, default 48) and strong: a narrow highlight can be bright
    // without changing the sheet's colour.
    const lit = clamp(facing.sub(LIGHT_DIR.z).mul(0.5), values.diffuse.negate(), values.diffuse)
    const spec = pow(max(facing, 1e-4), values.specPow).sub(pow(max(LIGHT_DIR.z, 1e-4), values.specPow))
    const rgb = c.rgb.add(lit.add(clamp(spec, 0, 1).mul(values.specGain)).mul(c.a))
    const exit = float(1).sub(smoothstep(0.72, 1, values.t))
    // The exit fade scales AFTER the encode, or the whole block whitens on
    // its way into the cursor (2026-08-20).
    return encodedOutput(applyCornerMask(encodeSurfaceColor(vec4(rgb, c.a)), surface.radiusMask()).mul(exit))
  })()
  // Browser probes read the live uniform values from the mesh.
  material.userData.suck = values
  return { material, values }
}

// The shatter candidate's node material — a row rebuilt as loose quads that
// break away from the press.
//
// Shading obeys the rules in candidateShadingNodes.ts (premultiplied alpha,
// output through premultipliedOutput).
//
// Ownership: this module owns the shading and the uniform nodes it reads.
// CandidateDelete.tsx owns the geometry, the clocks and every write to those
// nodes.

import * as THREE from 'three'
import { type UniformNode } from 'three/webgpu'
import {
  Fn,
  attribute,
  clamp,
  cos,
  distance,
  float,
  frontFacing,
  max,
  normalize,
  positionGeometry,
  sin,
  smoothstep,
  step,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { premultipliedOutput, type SurfaceNodes } from '@petepetrash/munari'
import { deleteTuning } from './candidateTuning'
import { candidateMaterial, sampleAt } from './candidateShadingNodes'

// ── 7c. shatter ──────────────────────────────────────────────────────────
//
// The row is rebuilt as loose quads before anything moves, each carrying
// its own center and its own seed, so the break is rigid-body rather than a
// warp. Shards near the button that was pressed leave first: the crack
// starts where the hand was, and for the two frames before they scatter
// there is a flash along the break.
//
// Like the melt, this does not fade — the shards fall past the bottom of
// the viewport and the row is gone because it went somewhere.

export interface ShatterValues {
  readonly t: UniformNode<'float', number>
  readonly origin: UniformNode<'vec2', THREE.Vector2>
  readonly span: UniformNode<'float', number>
  readonly spread: UniformNode<'float', number>
  readonly pop: UniformNode<'float', number>
  readonly spin: UniformNode<'float', number>
  readonly gravity: UniformNode<'float', number>
  readonly kick: UniformNode<'float', number>
}

export function createShatterMaterial(surface: SurfaceNodes) {
  const values: ShatterValues = {
    t: uniform(0),
    origin: uniform(new THREE.Vector2()),
    span: uniform(1),
    spread: uniform(deleteTuning.spread),
    // Toward the camera. Without it the break is flat and reads as a
    // sliding puzzle; with it the shards pass over the rows below and
    // the row is unmistakably in front of the list, not part of it.
    pop: uniform(deleteTuning.pop),
    spin: uniform(deleteTuning.spin),
    // Enough to carry the far shards past the bottom edge within the
    // effect's own duration, so nothing has to be faded away. Written
    // every render from the row's exit distance.
    gravity: uniform(0),
    // Radial, away from the press. This is what makes the break have a
    // direction — a row that bursts evenly reads as an explosion effect
    // rather than as something that was struck at a point.
    kick: uniform(deleteTuning.kick),
  }
  const material = candidateMaterial({ side: THREE.DoubleSide })
  const at = uv()
  const center = attribute<'vec3'>('aCenter', 'vec3')
  const seed = attribute<'vec4'>('aSeed', 'vec4')

  const near = clamp(distance(center.xy, values.origin).div(max(values.span, 1e-4)), 0, 1)
  // The crack runs outward from the press at about six row-widths per
  // second; 0.16 of the effect is how long it takes to reach the far end.
  const t = clamp(values.t.sub(near.mul(0.16)).div(0.84), 0, 1).toVar()
  const flash = varying(float(1).sub(smoothstep(0, 0.22, t)).mul(step(0.0001, t)))

  const rel = positionGeometry.sub(center)
  // Tumble about an axis of its own, not about z: a shard that only
  // spins in the page plane reads as a sticker being shuffled.
  const ang = seed.x.sub(0.5).mul(values.spin).mul(t)
  const ca = cos(ang)
  const sa = sin(ang)
  const spunX = rel.x.mul(ca).sub(rel.y.mul(sa))
  const spunY = rel.x.mul(sa).add(rel.y.mul(ca))
  const tilt = seed.z.sub(0.5).mul(values.spin).mul(0.7).mul(t)
  const spun = vec3(spunX, spunY.mul(cos(tilt)), spunY.mul(sin(tilt)))

  // The kick is radial from the press, so the break has a direction and
  // is not an even puff. The random spread is what stops it being a ring.
  const away = normalize(center.xy.sub(values.origin).add(vec2(1e-3)))
  const vel = vec3(
    away.x.mul(values.kick).add(seed.y.sub(0.5).mul(values.spread)),
    away.y
      .mul(values.kick)
      .mul(0.5)
      .add(seed.z.sub(0.5).mul(values.spread).mul(0.5))
      .add(values.kick.mul(0.35)),
    seed.w.mul(values.pop),
  )

  const p = center.add(spun).add(vel.mul(t))
  material.positionNode = vec3(p.x, p.y.sub(values.gravity.mul(t).mul(t)), p.z)

  material.outputNode = Fn(() => {
    const c = sampleAt(surface.map, at).toVar()
    // A shard that has tumbled past edge-on shows its back. Unlit rather
    // than mirrored, for the same reason the roll's underside is.
    const shown = frontFacing.select(c.rgb, c.rgb.mul(0.42))
    // The break itself. Premultiplied add, so it lights the shard and not
    // the transparent gap between shards.
    return premultipliedOutput(vec4(shown.add(flash.mul(0.5).mul(c.a)), c.a))
  })()
  return { material, values }
}

// The melt candidate's node material — a row that goes liquid and runs off
// the bottom of the page.
//
// Shading obeys the rules in candidateShadingNodes.ts, and a fade is applied
// after the sRGB encode (encodedOutput).
//
// Ownership: this module owns the shading and the uniform nodes it reads.
// CandidateDelete.tsx owns the geometry, the clocks and every write to those
// nodes.

import * as THREE from 'three'
import { type Node, type UniformNode } from 'three/webgpu'
import {
  Fn,
  clamp,
  float,
  floor,
  fract,
  min,
  mix,
  positionLocal,
  sin,
  smoothstep,
  uniform,
  uv,
  varying,
  vec3,
  vec4,
} from 'three/tsl'
import { applyCornerMask, encodeSurfaceColor, encodedOutput, type SurfaceNodes } from '@petepetrash/munari'
import { deleteTuning } from './candidateTuning'
import { candidateMaterial, sampleAt } from './candidateShadingNodes'

function hash11(x: Node<'float'>): Node<'float'> {
  const p = fract(x.mul(0.1031))
  const q = p.mul(p.add(33.33))
  return fract(q.mul(q.add(q)))
}

// ── 7a. melt ─────────────────────────────────────────────────────────────
//
// The row goes liquid and runs off the bottom of the page as streams of
// ooze. Three constraints, learned in order:
//
//   BOUNDED SMEAR. The head leads the tail by a fixed slice of the
//   timeline, so the vertical stretch is the speed times that slice — a
//   couple of row heights at its worst — and both edges leave the screen.
//   The first version stretched the head by the whole exit distance and
//   the row became a page-tall blur ("gets way too large").
//
//   NOTHING FADES. The trailing tip of each stream tapers to a rounded
//   point, and everything else keeps its full body until it is past the
//   bottom of the viewport.
//
//   STREAMS SEPARATE, THEN COMBINE. Columns gather into a handful of
//   rivulets as they fall, and further down the rivulets merge pairwise —
//   which is the "separates and combines" a sheet of liquid actually does.

export interface MeltValues {
  readonly t: UniformNode<'float', number>
  readonly size: UniformNode<'vec2', THREE.Vector2>
  readonly exit: UniformNode<'float', number>
  readonly waver: UniformNode<'float', number>
  readonly streams: UniformNode<'float', number>
  readonly gather: UniformNode<'float', number>
}

export function createMeltMaterial(surface: SurfaceNodes) {
  const values: MeltValues = {
    t: uniform(0),
    size: uniform(new THREE.Vector2(1, 1)),
    exit: uniform(0),
    // Sideways travel of a rivulet as it snakes, in px. Above ~14 the
    // streams cross each other and the row reads as being shredded
    // rather than running.
    waver: uniform(deleteTuning.waver),
    // Rivulets across the row. Five over a 430px row puts a stream every
    // ~86px, which is wide enough that the gaps between them open before
    // the row is off the list — the moment the sheet stops being a sheet.
    streams: uniform(deleteTuning.streams),
    // How completely a column gives up its own x for its stream's. Full
    // gathering pulls the row into five hard threads and loses the ink;
    // 0.82 keeps enough spread that the glyphs stay in the liquid.
    gather: uniform(deleteTuning.gather),
  }
  const material = candidateMaterial()
  const at = uv()
  // uv.y = 1 is the content's top edge; the bottom leads the fall.
  const depth = float(1).sub(at.y)

  // The melting front is SMOOTH in x — value noise, ~90px wavelength.
  // The first pass staggered discrete 24px lanes, and adjacent lanes
  // letting go at different times cut the row into stepped plates
  // (2026-08-20, "looks really rough").
  const lx = at.x.mul(values.size.x).div(90).toVar()
  const lane = mix(
    hash11(floor(lx).mul(12.9898)),
    hash11(floor(lx).add(1).mul(12.9898)),
    smoothstep(0, 1, fract(lx)),
  )

  // First-stage stream, and the pair it merges into further down. The
  // index is clamped: the geometry's right-edge column has uv.x exactly
  // 1.0, and floor handed it a stream past the last one, whose centre
  // sat off the row's right edge — the whole edge cell smeared out over
  // the card's margin as it fell (2026-08-20). The pair divisor is
  // (n+1)/2, not n/2, for the same reason at the pair stage.
  const si = min(floor(at.x.mul(values.streams)), values.streams.sub(1)).toVar()
  const sh = hash11(si.mul(37.13).add(4.7))
  const streamX = si.add(0.25).add(sh.mul(0.5)).div(values.streams).mul(values.size.x)
  const pairX = floor(si.div(2)).add(0.5).div(values.streams.add(1).mul(0.5)).mul(values.size.x)

  // The head leads the tail by 0.07 of the timeline and the front's
  // waves add 0.22 more; both are folded into the normalization so the
  // LAST vertex still completes by t = 1 and the row is off screen.
  // The wave share is the larger term on purpose — at 0.1 the whole
  // row let go inside a tenth of the clock and fell as one sheet.
  const t = clamp(values.t.sub(lane.mul(0.22)).sub(float(1).sub(depth).mul(0.07)).div(0.71), 0, 1).toVar()
  // The square is gravity: slow enough to read at the top of the fall,
  // fast enough at the bottom to feel like the row let go.
  const fall = t.mul(t).mul(values.exit.add(values.size.y)).toVar()

  // Necking follows how far the material has RUN, not the clock: liquid
  // still in the list keeps the row's own x, and only the running
  // streams gather and merge. Gathering by time slid the whole row
  // sideways into plates while it was still on the page. One row height
  // of run is full necking — by the second row down, streams, not sheet.
  const neck = smoothstep(0, values.size.y.mul(1.2), fall).toVar()
  const run = neck.mul(values.gather).toVar()
  const merge = smoothstep(0.5, 0.95, t)
  const rowX = at.x.mul(values.size.x)
  const x = mix(rowX, mix(streamX, pairX, merge), run).add(sin(fall.mul(0.028).add(si.mul(7))).mul(values.waver).mul(run))
  material.positionNode = vec3(x.sub(values.size.x.mul(0.5)), positionLocal.y.sub(fall), positionLocal.z)

  // The material that sits across a stream boundary. Gathering alone
  // never separates the streams — the boundary quads just stretch and
  // smear across the gap, and the fall reads as one curtain. These
  // fragments thin away as the liquid necks, which is what opens the
  // daylight between rivulets.
  const f = fract(at.x.mul(values.streams))
  const gap = varying(float(1).sub(smoothstep(0, 0.3, min(f, float(1).sub(f)).mul(2))))
  const necking = varying(neck)
  const run01 = varying(t)

  material.outputNode = Fn(() => {
    const c = sampleAt(surface.map, at).toVar()
    // Only the last tenth of the material — the very top of the row —
    // tapers, so each stream ends in a rounded drip rather than a cut
    // edge. Everything below it keeps its full body all the way down.
    // Written as 1 - smoothstep(0.9, 1, y) because smoothstep with its
    // edges reversed is undefined in WGSL; the value is the same.
    const tip = float(1).sub(smoothstep(0.9, 1, at.y))
    // Liquid darkens as it draws out — enough that cream ooze still
    // reads against the cream card it is crossing.
    const rgb = c.rgb.mul(mix(1, 0.82, clamp(run01.mul(1.4), 0, 1)))
    // Both tapers scale AFTER the encode, or the drip tips whiten as they
    // taper (2026-08-20).
    return encodedOutput(
      applyCornerMask(encodeSurfaceColor(vec4(rgb, c.a)), surface.radiusMask()).mul(
        mix(1, tip, smoothstep(0.15, 0.6, run01)).mul(float(1).sub(gap.mul(necking))),
      ),
    )
  })()
  return { material, values }
}

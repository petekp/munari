// The crystal's solid, in TSL — `sdCrystal` and the march chain around it,
// `crystalLaw.ts` transcribed.
//
// `sdCrystal` and the chain below are `crystalLaw.ts` transcribed. Not
// resembling it — the same arithmetic in the same order, down to the
// central difference's epsilon, the march's tolerance and the order of the
// two rotations (which is why the rotation arrives as a matrix and is not
// rebuilt here). The CPU copy is what a click is corrected by and this copy
// is what the eye sees, so a difference between them is a click landing
// where nobody looked. `gate:crystal-pointer` compares the two in a browser;
// `crystalLaw.test.ts` checks the CPU copy alone.
//
// Ownership: this module owns the shape and its distance field. crystalNodes.ts
// owns the shading that marches it. crystalValues.ts owns the uniforms it reads.

import type { Node } from 'three/webgpu'
import {
  Fn,
  If,
  clamp,
  cos,
  dot,
  float,
  length,
  max,
  min,
  normalize,
  radians,
  sin,
  sqrt,
  tan,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import type { CrystalValues } from './crystalValues'

// ── the shape ──────────────────────────────────────────────────────────

// The arrow, vertex for vertex from ARROW in crystalLaw.ts. No unit test
// compares the two lists. `gate:crystal-pointer` compares them only through
// the key drawn under the tip.
const ARROW: readonly (readonly [number, number])[] = [
  [0, 0],
  [0, 24],
  [5.5, 18.5],
  [9, 26.5],
  [12.5, 25],
  [9, 17],
  [16, 17],
]
export type Vec2 = Node<'vec2'>
export type Vec3 = Node<'vec3'>
export type Vec4 = Node<'vec4'>
type Float = Node<'float'>

const arrow: Vec2[] = ARROW.map(([x, y]) => vec2(x, y))

// Only a pure function carries a WGSL layout (`{ name, type, inputs }`):
// one that reads only its inputs and constants. three 0.186 builds a layout
// function once per renderer backend and reuses that WGSL in every later
// build of the material (`NodeBuilder.buildFunctionNode`). A uniform read
// inside one keeps the name the first build gave it, and a later build
// numbers its uniforms differently. Measured 2026-12-01 on m2: the second
// build read `scalePx` as a vec3, and the scene failed to compile in every
// frame loop mode. Functions that read uniforms or the page are inlined.
export function solidOf(v: CrystalValues) {
  // One edge of the winding test per vertex: nearest-point distance, and the
  // crossing flip. `a` is the previous vertex and `b` the current one, which
  // is the order the TS loop visits them in. The edges unroll at build time,
  // so no edge can be silently skipped.
  const sdArrowPolygon = Fn(([p]: [Vec2]) => {
    const d = dot(p.sub(arrow[0]), p.sub(arrow[0])).toVar()
    const s = float(1).toVar()
    arrow.forEach((b, i) => {
      const a = arrow[(i + arrow.length - 1) % arrow.length]
      const e = a.sub(b)
      const w = p.sub(b)
      const t = clamp(dot(w, e).div(dot(e, e)), 0, 1)
      const q = w.sub(e.mul(t))
      d.assign(min(d, dot(q, q)))
      const c0 = p.y.greaterThanEqual(b.y)
      const c1 = p.y.lessThan(a.y)
      const c2 = e.x.mul(w.y).greaterThan(e.y.mul(w.x))
      If(c0.and(c1).and(c2).or(c0.not().and(c1.not()).and(c2.not())), () => {
        s.assign(s.negate())
      })
    })
    return s.mul(sqrt(d))
  }, { name: 'sdArrowPolygon', type: 'float', inputs: [{ name: 'p', type: 'vec2' }] })

  // The arrow's rest axis, derived from the same seven vertices rather than
  // written down again — a transcribed constant is one more thing that can
  // disagree with crystalLaw.ts, and this cannot.
  const arrowAxis = normalize(arrow.reduce((sum, vertex) => sum.add(vertex)))

  const sdInner2 = Fn(([q]: [Vec2]) => {
    const poly = sdArrowPolygon(q.div(v.scalePx)).mul(v.scalePx)
    // The chamfer: a flat face square across the arrow's axis, so the
    // hotspot at the point sits under a half-plane instead of under a
    // vertex. crystalLaw.ts carries the measurement that made it necessary.
    const cut = v.chamferPx.sub(dot(q, arrowAxis))
    return max(poly, cut).sub(v.roundPx)
  })

  // hotspotDrop in crystalLaw.ts: the shift that puts local z = 0 on the
  // stone's underside at the arrow's own point, which is where the frame
  // anchors the hotspot and where the view ray is built to pass through.
  const hotDrop = max(v.pavilionPx.add(v.chamferPx.sub(v.roundPx).sub(v.girdlePx).mul(tan(radians(v.pavilionDeg)))), 0)

  // sdCrystal in crystalLaw.ts: a brilliant cut swept along the arrow's
  // outline — keel, pavilion, girdle band, crown, table. Every term is a
  // half-space in the (sdInner2, z) plane, each Lipschitz-1, and `max` of
  // Lipschitz-1 under-estimators is one too, so the marches below stay safe
  // across the facet edges without a step-size fudge.
  const sdCrystal = Fn(([q]: [Vec3]) => {
    const d2 = sdInner2(q.xy).sub(v.girdlePx)
    const zg0 = v.pavilionPx.sub(hotDrop)
    const zg1 = zg0.add(v.girdleThickPx)
    const ac = radians(v.crownDeg)
    const ap = radians(v.pavilionDeg)
    const crown = d2.mul(sin(ac)).add(q.z.sub(zg1).mul(cos(ac)))
    const pavilion = d2.mul(sin(ap)).sub(q.z.sub(zg0).mul(cos(ap)))
    const table = q.z.sub(zg1.add(v.crownPx))
    return max(max(d2, hotDrop.negate().sub(q.z)), max(max(crown, pavilion), table))
  })

  // GRAD_EPS in crystalLaw.ts. Analytic would be exact but jumps direction
  // across the medial axis between two edges, and the two copies agreeing
  // matters more here than either one being exact.
  const normalAt = Fn(([q]: [Vec3]) => {
    const e = 0.5
    const n = vec3(
      sdCrystal(q.add(vec3(e, 0, 0))).sub(sdCrystal(q.sub(vec3(e, 0, 0)))),
      sdCrystal(q.add(vec3(0, e, 0))).sub(sdCrystal(q.sub(vec3(0, e, 0)))),
      sdCrystal(q.add(vec3(0, 0, e))).sub(sdCrystal(q.sub(vec3(0, 0, e)))),
    )
    return n.div(max(length(n), 1e-9))
  })

  // `rot` is orthonormal, so `v * m` is the inverse rotation. Spelled this
  // way round in both directions so neither is a transpose written by hand.
  const toLocal = (p: Vec3): Vec3 => p.sub(v.tip).mul(v.rot)
  const toLocalDir = (d: Vec3): Vec3 => d.mul(v.rot)
  const toSheetDir = (d: Vec3): Vec3 => v.rot.mul(d)
  const toSheet = (q: Vec3): Vec3 => v.rot.mul(q).add(v.tip)

  // The height of the girdle, the one plane where the solid's silhouette is
  // exactly `sdInner2 = girdlePx`. The shadow is thrown from here rather
  // than from mid-height: this cut has no straight prism anywhere, and the
  // girdle is both the widest section and the one with a closed form.
  const girdleZ = v.pavilionPx.add(v.girdleThickPx.mul(0.5)).sub(hotDrop)

  const halfZ = v.pavilionPx.add(v.girdleThickPx).add(v.crownPx).mul(0.5)
  const boundsCentre = vec3(v.scalePx.mul(8), v.scalePx.mul(13.25), halfZ.sub(hotDrop))
  const boundsPad = v.roundPx.add(v.girdlePx)
  const boundsRadius = length(vec3(v.scalePx.mul(8).add(boundsPad), v.scalePx.mul(13.25).add(boundsPad), halfZ))

  // Distance to the near intersection with that sphere, or -1 for a miss.
  const sphereEntry = Fn(([o, d, c, r]: [Vec3, Vec3, Vec3, Float]) => {
    const m = o.sub(c)
    const b = dot(m, d)
    const cc = dot(m, m).sub(r.mul(r))
    const h = b.mul(b).sub(cc)
    const s = sqrt(max(h, 0))
    const missed = h.lessThan(0).or(b.negate().add(s).lessThan(0))
    return missed.select(float(-1), max(b.negate().sub(s), 0))
  }, { name: 'sphereEntry', type: 'float', inputs: [{ name: 'o', type: 'vec3' }, { name: 'd', type: 'vec3' }, { name: 'c', type: 'vec3' }, { name: 'r', type: 'float' }] })

  // refract() with its total-internal-reflection case reported rather than
  // returned as a zero vector, which is indistinguishable from a ray that
  // happens to be zero. Same arithmetic as crystalLaw.ts's copy. The result
  // is (direction, 1) or (0, 0, 0, 0) on total internal reflection.
  const refractAt = Fn(([i, n, eta]: [Vec3, Vec3, Float]) => {
    const ndi = dot(i, n)
    const k = float(1).sub(eta.mul(eta).mul(float(1).sub(ndi.mul(ndi))))
    const o = eta.mul(i).sub(eta.mul(ndi).add(sqrt(max(k, 0))).mul(n))
    return k.lessThan(0).select(vec4(0), vec4(o, 1))
  }, { name: 'refractAt', type: 'vec4', inputs: [{ name: 'i', type: 'vec3' }, { name: 'n', type: 'vec3' }, { name: 'eta', type: 'float' }] })

  // The outline's own 2D gradient, unit — which way is downhill out of the
  // stone. Both facet normals are this vector tipped over by their angle.
  const outlineGrad = Fn(([xy]: [Vec2]) => {
    const e = 0.5
    const g = vec2(
      sdInner2(xy.add(vec2(e, 0))).sub(sdInner2(xy.sub(vec2(e, 0)))),
      sdInner2(xy.add(vec2(0, e))).sub(sdInner2(xy.sub(vec2(0, e)))),
    )
    return g.div(max(length(g), 1e-9))
  })

  return {
    sdInner2,
    sdCrystal,
    normalAt,
    toLocal,
    toLocalDir,
    toSheetDir,
    toSheet,
    girdleZ,
    boundsCentre,
    boundsRadius,
    sphereEntry,
    refractAt,
    outlineGrad,
  }
}

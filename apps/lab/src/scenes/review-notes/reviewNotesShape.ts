// Review teapot shape — the spout and handle tubes, and the glaze they hide.
//
// The law: a note on the body lies on glaze no tube covers or hangs in
// front of. The patches are measured from the tubes' own vertices, so a
// change to a curve moves them with it. Until 16 Dec 2026 only the point
// under the pointer was kept off the spout, so a note dropped beside it,
// or stuck from the keyboard with the spout facing the viewer, lay up to
// 14% inside the tube.
//
// Ownership: this module owns the tubes' shape; the teapot builds meshes
// from it and the placement law (reviewNotesLaw.ts) keeps notes off the
// patches.

import * as THREE from 'three'
import { BODY, bodyAt, bodyArcAtHeight, type Footprint } from './reviewNotesLaw'

export const SPOUT_CURVE = new THREE.CatmullRomCurve3([
  new THREE.Vector3(150, 118, 0), new THREE.Vector3(196, 148, 0), new THREE.Vector3(232, 200, 0), new THREE.Vector3(258, 252, 0), new THREE.Vector3(270, 268, 0),
])
export const spoutRadius = (t: number) => 31 - 19 * t + (t > 0.94 ? (t - 0.94) * 60 : 0)

export const HANDLE_CURVE = new THREE.CatmullRomCurve3([
  new THREE.Vector3(-168, 252, 0), new THREE.Vector3(-232, 262, 0), new THREE.Vector3(-268, 214, 0), new THREE.Vector3(-262, 140, 0), new THREE.Vector3(-214, 92, 0), new THREE.Vector3(-186, 84, 0),
])
export const HANDLE_RADIUS = 12.5

/** A tube whose radius tapers along its curve. */
export function taperedTube(curve: THREE.Curve<THREE.Vector3>, radius: (t: number) => number, rings = 48, sides = 32): THREE.BufferGeometry {
  const frames = curve.computeFrenetFrames(rings, false)
  const positions: number[] = []
  const uvs: number[] = []
  const index: number[] = []
  const p = new THREE.Vector3(), n = new THREE.Vector3()
  for (let i = 0; i <= rings; i++) {
    const t = i / rings
    curve.getPointAt(t, p)
    const r = radius(t)
    for (let j = 0; j <= sides; j++) {
      const a = (j / sides) * Math.PI * 2
      n.copy(frames.normals[i]).multiplyScalar(Math.cos(a)).addScaledVector(frames.binormals[i], Math.sin(a))
      positions.push(p.x + n.x * r, p.y + n.y * r, p.z + n.z * r)
      uvs.push(j / sides, t)
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * (sides + 1) + j, b = a + sides + 1
      index.push(a, a + 1, b, b, a + 1, b + 1)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

/** Vertices further apart than this along the profile belong to separate patches. */
const PATCH_GAP = 20

/**
 * The glaze a tube covers or hangs in front of, seen face-on: every vertex
 * level with the body, carried straight in to the body along its radius.
 * One footprint per stretch of profile the tube spans, each the smallest
 * that holds its vertices. A note on the body is always seen face-on at
 * some turn of the wheel, so a note in a patch is buried in the tube or
 * hidden behind it.
 */
export function hiddenGlaze(tube: THREE.BufferGeometry): Footprint[] {
  const position = tube.getAttribute('position')
  const top = BODY.points[BODY.points.length - 1].y, bottom = BODY.points[0].y
  const level: { theta: number; s: number }[] = []
  const v = new THREE.Vector3()
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i)
    if (v.y >= bottom && v.y <= top) level.push({ theta: Math.atan2(v.x, v.z), s: bodyArcAtHeight(v.y) })
  }
  level.sort((a, b) => a.s - b.s)
  const patches: { theta: number; s: number }[][] = []
  for (const point of level) {
    const last = patches.at(-1)
    const previous = last?.at(-1)
    if (last && previous && point.s - previous.s <= PATCH_GAP) last.push(point)
    else patches.push([point])
  }
  return patches.map(patch => {
    const thetas = patch.map(p => p.theta), arcs = patch.map(p => p.s)
    const low = Math.min(...arcs), high = Math.max(...arcs)
    const left = Math.min(...thetas), right = Math.max(...thetas)
    const s = (low + high) / 2
    return { anchor: { theta: (left + right) / 2, s }, w: (right - left) * bodyAt(s).r, h: high - low }
  })
}

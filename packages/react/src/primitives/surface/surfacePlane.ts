// The flat plane this library built — which presented shapes the native route
// may call planar (decisions.md #39).
//
// The law: a geometry is planar only if `registerSurfacePlane` recorded it and
// nothing outside this library has written it since. The fault a wrong claim
// makes is described in surfaceNativeRoute.ts, the only reader of the verdict.
//
// Ownership: this module owns the record of built planes. surfaceDeform.ts owns
// the receipt a bend leaves.

import * as THREE from 'three'
import { deformReceipt } from './surfaceDeform'

interface SurfacePlaneRecord {
  readonly position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute
  readonly positionVersion: number
  readonly uv: THREE.BufferAttribute | THREE.InterleavedBufferAttribute
  readonly uvVersion: number
  readonly index: THREE.BufferAttribute | null
  readonly indexVersion: number | undefined
  readonly start: number
  readonly count: number
}
const planes = new WeakMap<THREE.BufferGeometry, SurfacePlaneRecord>()

function positionVersion(position: SurfacePlaneRecord['position']): number {
  return 'version' in position ? position.version : position.data.version
}

export function registerSurfacePlane(geometry: THREE.BufferGeometry): void {
  const position = geometry.getAttribute('position')
  const uv = geometry.getAttribute('uv')
  if (position && uv) planes.set(geometry, {
    position, positionVersion: positionVersion(position),
    uv, uvVersion: positionVersion(uv),
    index: geometry.index, indexVersion: geometry.index?.version,
    start: geometry.drawRange.start, count: geometry.drawRange.count,
  })
}

/**
 * Is the presented shape one this library can vouch is the flat quad the
 * pose describes?
 *
 * `deformReceipt` is `deformSurfaceGeometry`'s own record, stamped on the
 * geometry instance — so a bend survives a presenter swap and is caught when
 * a scene deforms the default plane through a mesh ref (Slider does). A
 * receipt that the helper laid the plane flat vouches for the version it
 * wrote; any later write is a writer this library cannot vouch for. An
 * authored geometry is one this library cannot vouch for however flat it
 * happens to be, and an authored raycast is a scene's own hit policy, which
 * the browser cannot be told to honor. Every answer is conservative: the
 * cost of a wrong "no" is the relay, which already works.
 */
export function presentsUnitPlane(
  mesh: THREE.Mesh,
  authoredGeometry: boolean,
  authoredRaycast: boolean,
): boolean {
  if (authoredGeometry || authoredRaycast) return false
  const geometry = mesh.geometry
  if (!geometry || !geometry.getAttribute('position')) return false
  const owned = planes.get(geometry)
  const position = geometry.getAttribute('position')
  const uv = geometry.getAttribute('uv')
  const receipt = deformReceipt(geometry)
  const version = positionVersion(position)
  const bent = receipt !== null && !receipt.flat
  const positionsVouched = owned?.positionVersion === version || (receipt?.flat === true && receipt.version === version)
  return owned !== undefined && !bent && positionsVouched && owned.position === position &&
    owned.uv === uv && owned.uvVersion === positionVersion(uv) &&
    owned.index === geometry.index && owned.indexVersion === geometry.index?.version &&
    owned.start === geometry.drawRange.start && owned.count === geometry.drawRange.count
}

/** Does the material take hits from both faces? */
export function materialIsDoubleSided(mesh: THREE.Mesh): boolean {
  const material = mesh.material
  if (Array.isArray(material)) return material.some((one) => one.side !== THREE.FrontSide)
  return material.side !== THREE.FrontSide
}

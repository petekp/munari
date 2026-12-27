// Plane normals — the vertex buffer that tells a finish which way a bent
// plane faces at each vertex (surfaceNormalLaw.ts).
//
// The law: the buffer is an extra attribute like one a scene sets, so the
// draw checks, binds and frees it the same way. The plane fills it for any
// material whose manifest gives an attribute `source: 'plane'`. A flat plane
// writes it once, as zeros the shader does not read, and a bent one again
// only when its positions moved. A plane that may take its time fills over
// several frames (meshWork.ts), and the buffer changes once, when it is whole.
//
// Ownership: this module owns the buffer's contents. It loads with the first
// material that reads them, through planeAttributes.ts.

import { createPlaneNormals, planeColumns, type PlaneNormals } from '../primitives/surface/surfaceNormalLaw'
import { sliceMeshWork, timeMeshWork } from './meshWork'
import type { GpuGeometry } from './surfacePlane'

interface FilledNormals {
  readonly normals: PlaneNormals
  /** The `positionsVersion` the buffer holds, or -1 before the first bend. */
  version: number
  /** The `positionsVersion` that the parts before `nextPart` were worked out for. */
  partsVersion: number
  nextPart: number
}

const filled = new WeakMap<GpuGeometry, FilledNormals>()

function createFilled(geometry: GpuGeometry, slot: number): FilledNormals {
  const columns = planeColumns(geometry.uvs)
  const created: FilledNormals = { normals: createPlaneNormals(columns, geometry.vertexCount / columns), version: -1, partsVersion: -1, nextPart: 0 }
  filled.set(geometry, created)
  geometry.setExtraAttribute(slot, created.normals.values)
  return created
}

/**
 * The directions filled for this mesh, x y z and smoothness per vertex, or null
 * while it is flat or not yet filled. The next bend writes over them.
 */
export function planeNormalsOf(geometry: GpuGeometry): Float32Array<ArrayBuffer> | null {
  const held = filled.get(geometry)
  return held?.version === geometry.positionsVersion ? held.normals.values : null
}

/** Whether the buffer holds the directions of the positions `geometry` has now. A flat plane needs none. */
export function hasPlaneNormals(geometry: GpuGeometry): boolean {
  return !geometry.deformed || filled.get(geometry)?.version === geometry.positionsVersion
}

/** Makes the buffer of extra attribute `slot` if `geometry` has none yet, so a draw can bind it before it is filled. */
export function ensurePlaneNormals(geometry: GpuGeometry, slot: number): FilledNormals {
  return filled.get(geometry) ?? timeMeshWork(() => createFilled(geometry, slot))
}

/**
 * Brings extra attribute `slot` of `geometry` up to date with its positions. `inSlices` stops once the frame's
 * time for slices is spent, after at least one part, and the next call goes on from there.
 */
export function fillPlaneNormals(geometry: GpuGeometry, slot: number, inSlices: boolean): void {
  const held = ensurePlaneNormals(geometry, slot)
  const { normals } = held
  if (hasPlaneNormals(geometry)) return
  if (held.partsVersion !== geometry.positionsVersion) {
    held.partsVersion = geometry.positionsVersion
    held.nextPart = 0
  }
  const step = () => {
    normals.updatePart(held.nextPart++, geometry.positions)
    if (held.nextPart < normals.parts) return false
    held.version = geometry.positionsVersion
    geometry.setExtraAttribute(slot, normals.values)
    return true
  }
  if (inSlices) sliceMeshWork(step)
  else timeMeshWork(() => { while (!step()); })
}

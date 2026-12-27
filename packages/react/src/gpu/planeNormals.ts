// Plane normals — the vertex buffer that tells a finish which way a bent
// plane faces at each vertex (surfaceNormalLaw.ts).
//
// The law: the buffer is an extra attribute like one a scene sets, so the
// draw checks, binds and frees it the same way. The plane fills it for any
// material whose manifest gives an attribute `source: 'plane'`. A flat plane
// writes it once, as zeros the shader does not read, and a bent one again
// only when its positions moved.
//
// Ownership: this module owns the buffer's contents. It loads with the first
// material that reads them, through planeAttributes.ts.

import { createPlaneNormals, planeColumns, type PlaneNormals } from '../primitives/surface/surfaceNormalLaw'
import type { GpuGeometry } from './surfacePlane'

interface FilledNormals {
  readonly normals: PlaneNormals
  /** The `positionsVersion` the buffer holds, or -1 before the first bend. */
  version: number
}

const filled = new WeakMap<GpuGeometry, FilledNormals>()

function createFilled(geometry: GpuGeometry, slot: number): FilledNormals {
  const columns = planeColumns(geometry.uvs)
  const created: FilledNormals = { normals: createPlaneNormals(columns, geometry.vertexCount / columns), version: -1 }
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

/** Brings extra attribute `slot` of `geometry` up to date with its positions. */
export function fillPlaneNormals(geometry: GpuGeometry, slot: number): void {
  const held = filled.get(geometry) ?? createFilled(geometry, slot)
  if (!geometry.deformed || held.version === geometry.positionsVersion) return
  held.normals.update(geometry.positions)
  held.version = geometry.positionsVersion
  geometry.setExtraAttribute(slot, held.normals.values)
}

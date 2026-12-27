// Plane attributes — the vertex attributes a material reads that Munari fills.
//
// The code that finds a plane's directions loads with the first material that
// lists them, so a page without a finish downloads none of it. It stays apart
// from surfacePlane.ts: finishLookup.ts starts the load, and importing the plane
// there put the plane in the first download of a page that uses useSurfaceDriver
// (1.5 kB gzip, measured 2026-12-26).

import type { ExtraAttribute, GpuGeometry } from './surfacePlane'

let planeNormals: typeof import('./planeNormals') | null = null

/** Loads the code that fills attributes with `source: 'plane'`. A material that reads one is ready once this settles. */
export async function loadPlaneNormals(): Promise<void> {
  planeNormals = await import('./planeNormals')
}

/** Makes the buffer of each of `attributes` that the plane supplies, for a draw that comes before they are filled. */
export function ensurePlaneAttributes(geometry: GpuGeometry, attributes: readonly ExtraAttribute[] | undefined): void {
  if (!attributes) return
  for (const { location, source } of attributes) {
    if (source === 'plane') planeNormals?.ensurePlaneNormals(geometry, location - 2)
  }
}

/** Fills each of `attributes` that the plane supplies, as slot `location - 2`, over several frames when `inSlices`. */
export function fillPlaneAttributes(geometry: GpuGeometry, attributes: readonly ExtraAttribute[] | undefined, inSlices: boolean): void {
  if (!attributes) return
  for (const { location, source } of attributes) {
    if (source === 'plane') planeNormals?.fillPlaneNormals(geometry, location - 2, inSlices)
  }
}

/** Whether every one of `attributes` that the plane supplies matches its present shape. */
export function planeAttributesWhole(geometry: GpuGeometry, attributes: readonly ExtraAttribute[] | undefined): boolean {
  const readsPlane = attributes?.some(({ source }) => source === 'plane') ?? false
  return !readsPlane || !planeNormals || planeNormals.hasPlaneNormals(geometry)
}

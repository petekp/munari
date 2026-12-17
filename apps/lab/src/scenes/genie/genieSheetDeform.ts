// Genie sheet deform — bends each flying sheet's plane into the genie pose for
// one frame.
//
// The law: genieWarp speaks the mesh's centred, y-up space and the deform seam
// speaks content px, top-down; this function is the adapter between them. It
// writes each vertex's funnel squeeze into a `squeeze` attribute the sheet
// material reads.
//
// Ownership: Genie.tsx's flight calls this once per frame with the visible
// progress; genieLaw.ts owns the warp.

import * as THREE from 'three'
import { deformSurfaceGeometry } from '@petepetrash/munari'
import { genieMeshSegments, genieWarp, type GenieParams } from './genieLaw'
import type { GenieFlight } from './genieFlight'
import { plainAttribute } from '../../lib/geometry'

export function sheetSegments(f: GenieFlight): [number, number] {
  return genieMeshSegments(f.w, f.h, f.params.loopRadius)
}

export type SheetPlaneArgs = [width: number, height: number, widthSegments: number, heightSegments: number]

/** The plane a flight's sheets are built from, read once at takeoff. A
 *  resize retargets `f.w` and `f.h` mid-flight (genieFlightBox.ts), and
 *  deformSheets places every vertex from its uv, so the takeoff plane
 *  serves the new size. Args that followed `f` would make R3F rebuild the
 *  geometry at the next render, which comes at landing, after the last
 *  deform: the landed sheet would draw without its squeeze attribute. */
export function sheetPlaneArgs(f: GenieFlight): SheetPlaneArgs {
  return [f.w, f.h, ...sheetSegments(f)]
}

export function deformSheets(
  geometries: readonly (THREE.PlaneGeometry | null)[],
  f: GenieFlight,
  params: GenieParams,
  visibleT: number,
  wobble: number,
) {
  for (const geometry of geometries) {
    if (!geometry) continue
    const pos = plainAttribute(geometry, 'position')
    if (!pos) continue
    // Allocated on first use rather than at construction: the geometry
    // is the library's, its vertex count is the LOD tier's to choose,
    // and this is the only code that knows the attribute exists.
    let sq = plainAttribute(geometry, 'squeeze')
    if (!sq || sq.count !== pos.count) {
      sq = new THREE.BufferAttribute(new Float32Array(pos.count), 1)
      geometry.setAttribute('squeeze', sq)
    }
    const squeeze = sq
    // genieWarp speaks the mesh's own centered y-up space; the deform
    // seam speaks content px, top-down — the arithmetic on both sides
    // of the call is that adapter. The wobble weights by v so the
    // landing spring moves the bottom edge while the already-arrived
    // top edge stays put.
    deformSurfaceGeometry(geometry, [f.w, f.h], (x, y, i) => {
      const v = y / f.h
      const p2 = genieWarp(x / f.w, v, visibleT, params)
      squeeze.setX(i, p2.k)
      return { x: p2.x + f.w / 2, y: f.h / 2 - (p2.y + wobble * v) }
    })
    squeeze.needsUpdate = true
  }
}

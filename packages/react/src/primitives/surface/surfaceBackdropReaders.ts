// Backdrop readers — the materials a finish marks as sampling what the canvas drew
// before them.
//
// The three.js landing pass (surfaceMeshLanding.ts, decisions.md #111) holds a Surface
// that reads the backdrop while an overlapping Surface below it has not landed. Three's
// stock physical materials say so through `transmission`; a finish says so here when
// it builds a transmission layer. This module has no runtime imports because the finish
// layer loads behind a dynamic import: when the finish imported the landing module for
// this mark, the root entry's loaded payload grew by 7,546 gzip bytes more than the pass
// alone costs (gate:payload, m2, 2026-12-11).
//
// Ownership: SurfaceFinishMaterial marks; surfaceMeshLanding reads.

import type { Material } from 'three'

const backdropReaders = new WeakSet<Material>()

/** Marks a material whose draw samples what the canvas drew before it. */
export function markReadsBackdrop(material: Material): void {
  backdropReaders.add(material)
}

export function markedReadsBackdrop(material: Material): boolean {
  return backdropReaders.has(material)
}

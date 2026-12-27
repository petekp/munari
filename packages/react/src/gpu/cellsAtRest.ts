// Cells at rest — asks for the code that joins a bent mesh's small cells, for
// the meshes that gain from it (joinedCells.ts).
//
// The law: only a mesh a scene has bent, under a material that reads nothing
// per vertex but the plane's own directions, may leave out vertices. A material
// that moves its vertices, or reads an attribute a scene set, needs them all.
//
// Ownership: this module owns which draws ask. It stays small because every
// page that starts WebGPU loads it.

import { lazyModule } from '@munari/core'
import type { ViewportState } from './host'
import type { Mat4 } from './math'
import type { SurfacePose } from './surfaceDom'
import type { GpuGeometry, GpuMaterial } from './webgpu'

const joinCode = lazyModule(() => import('./joinedCells'), 'the code that joins the cells of bent cards could not load, so they take more GPU time to draw.')
const askNextDraw = () => {}

function readsOnlyThePlane({ deformsVertices, extraAttributes }: GpuMaterial): boolean {
  return !deformsVertices && Boolean(extraAttributes?.length) && extraAttributes?.every(({ source }) => source === 'plane') === true
}

/** The largest scale of `pose` over its smallest. */
function stretchOf({ sx = 1, sy = 1, sz = 1 }: SurfacePose): number {
  const scales = [Math.abs(sx), Math.abs(sy), Math.abs(sz)]
  return Math.max(...scales) / Math.max(Math.min(...scales), 1e-6)
}

/** Lets a mesh whose bend rests draw fewer cells, and one whose bend changes draw them all. Runs each time `geometry` is drawn. */
export function joinCellsAtRest(geometry: GpuGeometry, material: GpuMaterial, pose: SurfacePose, mvp: Mat4, viewport: ViewportState, nowMs: number): void {
  const wasBent = geometry.positionsVersion > 0
  if (!wasBent) return
  const mayJoin = readsOnlyThePlane(material)
  // A list exists only once the code has run, so a mesh that may not join never starts the load.
  const code = mayJoin ? joinCode(askNextDraw) : joinCode.state()
  if (!code || code === 'unavailable') return
  code.updateJoinedCells(geometry, mayJoin, { scale: code.screenScale(geometry.bounds, mvp, viewport), stretch: stretchOf(pose) }, nowMs)
}

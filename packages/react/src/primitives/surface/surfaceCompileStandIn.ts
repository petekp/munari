// Pipeline stand-ins — only compiler clones are marked, even when a draw
// uses a material previously built on one of those clones.

import type { Object3D } from 'three'

const pipelineStandIns = new WeakSet<Object3D>()

export function markPipelineStandIn(object: Object3D): void {
  pipelineStandIns.add(object)
}

export function isPipelineStandIn(object: Object3D | null): boolean {
  return object !== null && pipelineStandIns.has(object)
}

// Capture demand — a lift needs an upload from a fresh DOM read.
// A pending capture can publish a new generation with pixels read before
// the request (decision #65). Recovery uses the same test for each part.

import type { SurfacePartId } from '@munari/core'
import type { SurfacePartPublication } from './surfaceSourceRuntime'

export function createCaptureDemand(partMap: ReadonlyMap<SurfacePartId, SurfacePartPublication>) {
  const contentFloor = new Map<SurfacePartId, number>()
  const demandPart = (id: SurfacePartId) => {
    const runtime = partMap.get(id)?.runtime
    if (!runtime) return
    contentFloor.set(id, runtime.nextRead())
    // The content is frozen, so pacing this capture only delays the lift.
    runtime.repaint({ immediate: true })
  }

  // Is every part showing content the lift would accept? Read off the
  // UPLOADED generation, not the painted one — a paint the texture has not
  // taken yet is not something a draw can show.
  const uploadPending = (id: SurfacePartId): boolean => {
    const read = contentFloor.get(id)
    const runtime = partMap.get(id)?.runtime
    return read !== undefined && !!runtime && runtime.uploadedRead() < read
  }
  const uploadsCurrent = (): boolean => {
    for (const id of contentFloor.keys()) if (uploadPending(id)) return false
    return true
  }
  return { contentFloor, demandPart, uploadPending, uploadsCurrent }
}

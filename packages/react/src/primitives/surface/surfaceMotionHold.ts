// The part motion hold — the animations a crossing has paused, kept per part
// of one Surface.
//
// The law: a held part pauses BOTH incarnations of its content, because they
// animate independently of each other. The capture root is what the texture
// is taken from; the page root is what the viewer sees until the page lets
// go. Holding only the capture root freezes the picture and leaves the viewer
// watching the content walk away from it.
//
// A `live` part is held from the lift until the canvas first presents it,
// and when the page takes it back its animations rewind to the read of the
// capture the scene last uploaded. Measured 2026-12-05 by
// gate:handoff-fidelity in Genie at DPR 2, with a fault that ignored three of
// every four calls to present a held Surface: unheld, the lift differed by 11,846 px against
// 9,680 held; unrewound, the landing differed by 12,288 px against 8,591
// (decisions.md #66).
//
// The store decides when content is held and which parts hold; this module
// owns the animations each part paused.

import { holdMotion, releaseMotion, rewindMotion, type SurfacePartId } from '@munari/core'
import type { SurfacePartPublication } from './surfaceSourceRuntime'

interface HeldPart {
  readonly captureRoot: HTMLElement | null
  readonly pageRoot: HTMLElement | null
  readonly animations: Animation[]
}

export function createPartMotionHold() {
  const held = new Map<SurfacePartId, HeldPart>()
  const release = (id: SurfacePartId) => {
    const part = held.get(id)
    if (part) releaseMotion(part.animations)
    held.delete(id)
  }
  return {
    /** Pause the part's animations, or release them. A part held over the same roots keeps its pause. */
    set(publication: SurfacePartPublication, holds: boolean): void {
      const previous = held.get(publication.id)
      if (previous && holds && previous.captureRoot === publication.captureRoot && previous.pageRoot === publication.pageRoot) return
      release(publication.id)
      if (!holds) return
      const animations: Animation[] = []
      for (const root of [publication.captureRoot, publication.pageRoot]) if (root) animations.push(...holdMotion(root))
      held.set(publication.id, { captureRoot: publication.captureRoot, pageRoot: publication.pageRoot, animations })
    },
    release,
    releaseAll(): void {
      for (const id of [...held.keys()]) release(id)
    },
    holding: (): boolean => held.size > 0,
  }
}

/** Rewind each `live` part's running animations to the read of the capture its scene last uploaded. */
export function rewindLiveParts(parts: Iterable<SurfacePartPublication>): void {
  for (const publication of parts) {
    const readAt = publication.live ? publication.runtime?.uploadedReadAt() ?? null : null
    if (readAt === null) continue
    for (const root of [publication.captureRoot, publication.pageRoot]) if (root) rewindMotion(root, readAt)
  }
}

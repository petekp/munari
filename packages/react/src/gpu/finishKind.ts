// Finish manifest kind — which compiled finish manifest a finish needs, and whether that
// manifest draws over the backdrop.
//
// The law: a finish ranks in the draw order where it will draw before its manifest, or the
// module that loads the manifests, exists, so the landing law (decisions/landing.md #111)
// orders it right while it loads. The kind is decided here, outside the lazy finishLookup
// chunk, because the stand-in for a finish whose module has not loaded needs it.
//
// Ownership: finishLookup.ts compiles the kinds; surfaceMaterialSlot.ts stands a finish in
// for its module while it loads.

import type { FinishValues } from '../primitives/surface/surfaceFinish'

export type FinishManifestKind = 'opaque' | 'layered' | 'transmissive'

/**
 * Whether each manifest kind draws over the backdrop, known before its chunk
 * loads so a pending finish ranks where it will draw (decisions.md #102).
 * `finishLookup.test.ts` checks it against each manifest's `needsBackdrop`.
 */
export const FINISH_KIND_READS_BACKDROP = {
  opaque: false,
  layered: false,
  transmissive: true,
} as const satisfies Record<FinishManifestKind, boolean>

/** Resolves which compiled manifest kind a finish needs. */
export function selectFinishManifestKind(resolved: FinishValues): FinishManifestKind {
  if (resolved.transmission && resolved.transmission.amount > 0) return 'transmissive'
  if (
    resolved.film ||
    resolved.crackle ||
    resolved.detail?.kind === 'crumple' ||
    resolved.detail?.kind === 'fiber'
  ) {
    return 'layered'
  }
  return 'opaque'
}

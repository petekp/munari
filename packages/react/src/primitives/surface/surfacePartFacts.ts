// Part facts — what a presenter reads off its part's publication: the live
// runtime, its texture, size and chrome, the finish a mesh wears when it
// brings no material, and the light round its outline.

import type { SurfaceEdgeLight } from './edgeLightLaw'
import type { SurfaceFinish } from './surfaceFinish'
import type { SurfacePartPublication } from './surfaceSourceRuntime'

/**
 * Everything a presenter reads off its part's live runtime. A null runtime is
 * the ordinary pre-registration state, not an error — the stand-ins let a
 * presenter's hooks stay unconditional either way.
 */
export function readRuntimeFacts(part: SurfacePartPublication | null) {
  const runtime = part?.runtime ?? null
  const [width, height] = part?.size ?? [1, 1]
  return {
    runtime,
    texture: runtime?.texture() ?? null,
    width,
    height,
    sourceEl: runtime?.element ?? null,
    chrome: part?.chrome,
  }
}

/** The finish every mesh of this part wears when it brings no material. */
export function finishOf(part: SurfacePartPublication | null): SurfaceFinish | null {
  return part?.finish ?? null
}

/** The light round the outline of every mesh of this part, whatever it wears. */
export function edgeLightOf(part: SurfacePartPublication | null): SurfaceEdgeLight | null {
  return part?.edgeLight ?? null
}

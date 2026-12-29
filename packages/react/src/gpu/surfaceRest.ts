// Surface rest — what a Surface does while it is awake past the residency band.
//
// The law: it keeps its picture and its GPU resources and does no work. It runs
// no `onFrame`, draws nothing, and its slot is not watched. The first frame that
// finds its page box inside the band ends the rest. It lifts before it rests,
// and one whose reveal section still counts on its draw does not rest.
//
// Ownership: `residentAhead.ts` decides which Surfaces are awake there.
// `surfaceTick.ts` asks here on each frame. `drawnPlaces.ts` asks for the frame
// in which a Surface comes back.

import { isPastResidencyBand } from './overscan'
import { endScenePlacement } from './scenePlacement'
import type { SurfaceRuntime } from './surfaceRuntimeTypes'

/** Starts or ends the rest for this frame's page box, and says whether the Surface rests. */
export function restPastBand<T>(surface: SurfaceRuntime<T>, pageRect: DOMRect | null | undefined, overscan: number): boolean {
  const { sleepsFarAway, member } = surface.props
  const mayRest = sleepsFarAway && surface.crossing.phase === 'gl' && member?.deciding() === undefined
  const rests = mayRest && Boolean(pageRect && isPastResidencyBand(pageRect, overscan))
  if (rests === surface.resting) return rests
  surface.resting = rests
  if (rests) {
    surface.landingWait.clear()
    surface.setFrameClaim(false)
    endScenePlacement(surface.hold)
  } else surface.syncDomHold()
  surface.publishStatus()
  return rests
}

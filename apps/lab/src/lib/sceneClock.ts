// Scene clock — whether a scene's own motion may advance yet.
//
// A scene's effect starts from the page's pixels: its clock stays at zero
// until the scene presents, so the first scene frame is the page. A clock
// started at the press ran through the capture and the first draw, and the
// first scene frame was already mid-effect: about 8,000 to 56,000 pixels off
// the page in candidates and 102,000 in gallery (gate:handoff-fidelity,
// 2026-12-05). A
// Surface that cannot present releases the clock at once, so an effect still
// finishes and hands control back.
//
// The library reports presentation; each scene owns its clock.
import { useSurfaceStatus, type SurfaceHandle } from '@petepetrash/munari'

/** True once the Surface presents in the scene, or once it cannot. */
export function useSceneClockRuns(surface?: SurfaceHandle): boolean {
  const status = useSurfaceStatus(surface)
  return status.presentation === 'scene' || !status.supported
}

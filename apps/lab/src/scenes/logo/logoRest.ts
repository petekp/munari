// Logo rest clock — the clock the letters' float, hop, bob, weave and
// conductor run on, resting five seconds after the last input or knob change.
//
// The law: the letters breathe and re-pose forever, so at rest the page ran
// the carried motion's animation-frame loop and drew every frame under
// frameloop "always": 60 fps, 239 animation-frame callbacks/s, 153 main ms/s
// and 42 GPU ms/s on the logo page (probe:idle-render cost mode, m2, Chrome
// 159, 2026-12-13). After the clock rests: 0 fps, 0 callbacks/s, 1-2 main ms/s
// and 0 GPU ms/s (probe:idle-render cost mode, m2, Chrome 159, two rounds,
// 2026-12-13) (decisions.md #88). The letters hold the pose they had when it
// came to rest.
//
// Ownership: useCarriedMotion runs the float and the hop on this clock, the
// conductor schedules beats only while it is active, the scene's shader and
// drive read its time, and the canvas follows it with useRestClock. A knob
// change wakes it, because a probe sets knobs without input events.

import { createRestClock, useRestClock } from '@petepetrash/munari'

export const logoRestClock = createRestClock()

// The letters float, bob and dodge while the clock is active, so the canvas
// draws every frame then and on demand once it rests.
export function FollowLogoRestClock(): null {
  useRestClock(logoRestClock)
  return null
}

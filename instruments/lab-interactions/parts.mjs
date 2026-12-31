// Lab interaction parts — the two halves of gate:lab-interactions that CI
// runs on separate runners, `LAB_PART=flight` and `LAB_PART=rest`.
//
// Every case besides `page errors`, which every run reports, belongs to
// exactly one part. Before launch run.mjs asks `partOf` for every label in
// `labCases`, and `runCase` asks again for each case it runs. `partOf` throws
// on a case in no part or in both, so a new case cannot drop out of CI
// unnoticed. On 2026-12-16 the whole gate took 249 s of its 300 s deadline on
// gpu-gates, and a branch that added about 20 s of Flight cases hit the
// deadline on a slower runner. Each part now has the deadline to itself.

import { flightCases } from './flight.mjs'
import { knobsCases } from './knobs-pointer.mjs'
import { GENIE_BURST_DRAGS, GENIE_SETTLE_FOCUS } from './genie-flick.mjs'
import { GENIE_READIED_PRESS } from './genie-press.mjs'

export const OTHER_SCENES = 'other scenes'
export const TOUCH_TARGETS = 'touch targets'
export const BAR_WORDMARK = 'bar wordmark'
export const TWEAK_PANEL = 'tweak panel'

/** Every case label the gate reports besides `page errors`. */
export const labCases = [...flightCases, ...knobsCases, OTHER_SCENES, GENIE_BURST_DRAGS, GENIE_SETTLE_FOCUS, GENIE_READIED_PRESS, TOUCH_TARGETS, BAR_WORDMARK, TWEAK_PANEL]

export const labParts = {
  flight: flightCases,
  rest: [OTHER_SCENES, GENIE_BURST_DRAGS, GENIE_SETTLE_FOCUS, GENIE_READIED_PRESS, ...knobsCases, TOUCH_TARGETS, BAR_WORDMARK, TWEAK_PANEL],
}

/** Names the one part of `parts` that runs `label`, throwing when no part lists it or it is listed more than once. */
export function partOf(parts, label) {
  const owners = Object.keys(parts).flatMap((name) => parts[name].filter((entry) => entry === label).map(() => name))
  if (owners.length !== 1) {
    throw new Error(`lab-interactions: case "${label}" is ${owners.length ? `listed ${owners.length} times, in ${owners.join(', ')}` : 'in no part'}; each case belongs to exactly one (parts.mjs)`)
  }
  return owners[0]
}

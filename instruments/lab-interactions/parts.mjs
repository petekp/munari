// Lab interaction parts — the two halves of gate:lab-interactions that CI
// runs on separate runners, `LAB_PART=flight` and `LAB_PART=rest`.
//
// Every case belongs to exactly one part. run.mjs asks `partOf` for each case
// it reaches, and `partOf` throws on a case in no part or in both, so a new
// case cannot drop out of CI unnoticed. On 2026-12-16 the
// whole gate took 249 s of its 300 s deadline on gpu-gates, and a branch that
// added about 20 s of Flight cases hit the deadline on a slower runner. Flight
// then ran about 130 s of cases and the rest about 110 s, so each part has
// the deadline to itself with room to grow.

import { flightCases } from './flight.mjs'
import { knobsCases } from './knobs-pointer.mjs'

export const labParts = {
  flight: flightCases,
  rest: ['other scenes', ...knobsCases, 'touch targets'],
}

/** Names the one part of `parts` that runs `label`, throwing when none or several do. */
export function partOf(parts, label) {
  const owners = Object.keys(parts).filter((name) => parts[name].includes(label))
  if (owners.length !== 1) {
    throw new Error(`lab-interactions: case "${label}" is in ${owners.length ? `parts ${owners.join(' and ')}` : 'no part'}; each case belongs to exactly one (parts.mjs)`)
  }
  return owners[0]
}

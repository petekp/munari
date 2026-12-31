// Added three.js effects — one whose shader throws, and two that each cover the
// card. `below` arrives after `above`, so the order of the list and the order
// of the downloads differ.

import { Fn, vec4 } from 'three/tsl'
import { defineSurfaceEffect } from '@petepetrash/munari'

let aboveArrived = () => {}
const above = new Promise<void>((resolve) => { aboveArrived = resolve })
// Long enough for `above` to have been put on the card.
const FRAMES_BETWEEN = 6

async function afterAbove() {
  await above
  // fixed-wait: the library does not say when an effect has its mesh.
  for (let frame = 0; frame < FRAMES_BETWEEN; frame++) await new Promise(requestAnimationFrame)
}

const cover = (name: string, level: number, arrive: () => Promise<void> | void) => defineSurfaceEffect({
  name,
  stage: 'front',
  async nodes() {
    await arrive()
    return () => ({ color: vec4(level, level, level, 1) })
  },
})

export const THREE_ADDED = {
  broken: defineSurfaceEffect({
    name: 'broken',
    stage: 'front',
    nodes: async () => () => ({ color: Fn(() => {
      if (location.search.includes('broken')) throw new Error('no such node')
      return vec4(1, 0, 0, 1)
    })() }),
  })(),
  below: cover('below', 0, afterAbove)(),
  above: cover('above', 1, () => aboveArrived())(),
}

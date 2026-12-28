// Table lamp — the light over the samples. It follows a mouse or a pen, and
// glides to a finger for as long as the finger holds a sample.
//
// The law: the lamp never jumps for a finger. A swipe that scrolls the table
// starts as a touch on a sample, and a jump would flash every gloss in view.
//
// Ownership: `createSurfaceLight` follows the mouse and the pen. A sample's tilt
// says where the finger is and when it let go.

import { createSurfaceLight } from '@petepetrash/munari/gpu'

export interface LampPoint {
  readonly x: number
  readonly y: number
}

// As long as a sample takes to turn, so the light arrives with it. By eye.
const GLIDE_MS = 110
const ARRIVED_PX = 0.5

// High enough over the table that a shadow stays about as long as its sample
// is thick. By eye.
//
// A pure white key. The studio's own is warm, which turned the matte sheen brown
// and the titanium khaki.
export const TABLE_LAMP = createSurfaceLight({ follow: 'pointer', z: 560, size: [220, 110], color: '#ffffff' })

let place: LampPoint | null = null
let rest: LampPoint | null = null
let finger: LampPoint | null = null
let frame = 0

function glide(last: number) {
  frame = requestAnimationFrame((now) => {
    frame = 0
    const to = finger ?? rest
    if (!place || !to) return
    // A frame's time can lie just before the event that asked for it.
    const share = 1 - Math.exp(-Math.max(0, now - last) / GLIDE_MS)
    place = { x: place.x + (to.x - place.x) * share, y: place.y + (to.y - place.y) * share }
    if (Math.hypot(to.x - place.x, to.y - place.y) > ARRIVED_PX) {
      TABLE_LAMP.set(place)
      glide(now)
    } else if (finger) {
      place = finger
      TABLE_LAMP.set(place)
    } else {
      place = null
      TABLE_LAMP.set({ x: undefined, y: undefined })
    }
  })
}

/** Glides the lamp to a finger's place in the window, or back to its rest once the finger let go. */
export function moveLamp(to: LampPoint | null) {
  if (!to && !place) return
  if (!place) {
    const { x, y } = TABLE_LAMP.get()
    if (x === null || y === null) return
    place = rest = { x, y }
  }
  finger = to
  if (frame === 0) glide(performance.now())
}

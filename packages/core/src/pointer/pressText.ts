// Press text — hands a relayed press to the code that places its caret.
//
// The law: a page downloads the text code only once a pointer comes over a
// Surface that relays its input, and a press never waits for it. A press made
// before the code arrives still places its caret, unless a key or another press
// has followed: a phone's first tap has no pointer over the Surface before it.
// It waits only while a load runs. A failed load forgets it, so no caret moves
// long after the press, and the next press loads again at once.
//
// Ownership: this module owns the press that waits, and lazyModule.ts the load.
// It is in every page that relays input, so what a press selects is in
// textPlacement.ts.

import { lazyModule } from '../loading/lazyModule'

type PressCall = Parameters<typeof import('./textPlacement').followPress>

const textPlacement = lazyModule(() => import('./textPlacement'), 'the text code could not load, so a press on a Surface places no caret.')
let waiting: PressCall[] = []

const forget = () => { waiting = [] }

const playWaiting = () => {
  const loaded = textPlacement.state()
  if (loaded && loaded !== 'unavailable') for (const call of waiting) loaded.followPress(...call)
  forget()
}

/** Starts loading the text code, for a pointer that is over a Surface. */
export function loadPressText() {
  textPlacement(playWaiting)
}

/** Tells the text code about a press, now or when it has loaded. */
export function tellPressText(kind: PressCall[0], press: PressCall[1] | null, ...rest: PressCall extends [unknown, unknown, ...infer Rest] ? Rest : never) {
  if (!press) return
  const loaded = kind === 'down' ? textPlacement.askNow(playWaiting) : textPlacement(playWaiting)
  if (loaded) {
    loaded.followPress(kind, press, ...rest)
    return
  }
  const isPressWaiting = kind === 'down' || waiting.length > 0
  if (!isPressWaiting) return
  // The trusted event this press came from has already passed the window.
  if (kind === 'down') for (const type of ['keydown', 'pointerdown']) window.addEventListener(type, forget, { capture: true, once: true })
  waiting.push([kind, press, ...rest])
}

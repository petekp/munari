// Press code — hands a relayed press to the code that places its caret and to
// the code that moves its slider.
//
// The law: a page downloads that code only when it needs it, and a press never
// waits for it. The text code loads once a pointer comes over a Surface that
// relays its input, and the slider code once one comes over a slider there. A
// press made before the code arrives still takes effect, unless a key or another
// press has followed: a phone's first tap has no pointer over the Surface before
// it. It waits only while a load runs. A failed load forgets it, so nothing moves
// long after the press, and the next press loads again at once.
//
// Ownership: this module owns the press that waits, and lazyModule.ts the load.
// It is in every page that relays input, so what a press selects is in
// textPlacement.ts, and what it does to a slider in sliderPress.ts.

import { lazyModule, type LazyModule } from '../loading/lazyModule'
import type { RelayedPress } from './pointerMirror'

type PressKind = 'down' | 'move' | 'end'

interface PressCode<Rest extends unknown[]> {
  followPress(kind: PressKind, press: RelayedPress, ...rest: Rest): void
}

function followedBy<Rest extends unknown[]>(code: LazyModule<PressCode<Rest>>) {
  let waiting: [PressKind, RelayedPress, ...Rest][] = []
  const forget = () => { waiting = [] }
  const playWaiting = () => {
    const loaded = code.state()
    if (loaded && loaded !== 'unavailable') for (const call of waiting) loaded.followPress(...call)
    forget()
  }
  return {
    /** Starts loading the code, for a pointer that is over what it works on. */
    load() {
      code(playWaiting)
    },
    /** Tells the code about a press, now or when it has loaded. */
    tell(kind: PressKind, press: RelayedPress | null, ...rest: Rest) {
      if (!press) return
      const loaded = kind === 'down' ? code.askNow(playWaiting) : code(playWaiting)
      if (loaded) {
        loaded.followPress(kind, press, ...rest)
        return
      }
      const isPressWaiting = kind === 'down' || waiting.length > 0
      if (!isPressWaiting) return
      // The trusted event this press came from has already passed the window.
      if (kind === 'down') for (const type of ['keydown', 'pointerdown']) window.addEventListener(type, forget, { capture: true, once: true })
      // Only the last place matters, and each move played forces a layout.
      const [lastKind, lastPress] = waiting.at(-1) ?? []
      const replacesLast = kind === 'move' && lastKind === 'move' && lastPress === press
      if (replacesLast) waiting.pop()
      waiting.push([kind, press, ...rest])
    },
  }
}

export const pressText = followedBy(lazyModule(() => import('./textPlacement'), 'the text code could not load, so a press on a Surface places no caret.'))

const slider = followedBy(lazyModule(() => import('./sliderPress'), 'the slider code could not load, so a press on a Surface moves no slider.'))

export const isSlider = (element: Element) => element instanceof HTMLInputElement && element.type === 'range'

/** Starts loading the slider code when `target` is a slider. */
export function loadPressSlider(target: Element) {
  if (isSlider(target)) slider.load()
}

/** Tells the slider code about a press that began on a slider. */
export function tellPressSlider(...[kind, press, ...rest]: Parameters<typeof slider.tell>) {
  if (press && isSlider(press.target)) slider.tell(kind, press, ...rest)
}

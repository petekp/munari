// Press text — hands a relayed press to the code that places its caret.
//
// The law: a page downloads the text code only once a pointer comes over a
// Surface that relays its input, and a press never waits for it. A press made
// before the code arrives still places its caret, unless a key or another press
// has followed: a phone's first tap has no pointer over the Surface before it.
//
// Ownership: this module owns the load and the press that waits for it. It is in
// every page that relays input, so what a press selects is in textPlacement.ts.

type FollowPress = typeof import('./textPlacement').followPress
type PressCall = Parameters<FollowPress>

let followPress: FollowPress | null = null
let isLoading = false
let waiting: PressCall[] = []

const forget = () => { waiting = [] }

/** Starts loading the text code, for a pointer that is over a Surface. */
export function loadPressText() {
  if (isLoading) return
  isLoading = true
  import('./textPlacement').then((module) => {
    ({ followPress } = module)
    for (const call of waiting) followPress(...call)
    forget()
  }, (cause) => {
    // The next press tries again. Tried on every move, a missing file was reported at each one.
    window.addEventListener('pointerdown', () => { isLoading = false }, { capture: true, once: true })
    forget()
    globalThis.reportError(cause)
  })
}

/** Tells the text code about a press, now or when it has loaded. */
export function tellPressText(kind: PressCall[0], press: PressCall[1] | null, ...rest: PressCall extends [unknown, unknown, ...infer Rest] ? Rest : never) {
  if (!press) return
  if (followPress) {
    followPress(kind, press, ...rest)
    return
  }
  // The trusted event this press came from has already passed the window.
  if (kind === 'down') for (const type of ['keydown', 'pointerdown']) window.addEventListener(type, forget, { capture: true, once: true })
  waiting.push([kind, press, ...rest])
}

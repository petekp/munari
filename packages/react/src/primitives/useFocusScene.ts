// Focus hooks — context access, event subscriptions, and camera policies.
//
// Each one is a no-op outside a FocusScene rather than a throw. A control
// that wants to nudge a camera it may or may not have is a normal thing to
// write, and a scene assembled without a focus manager is a legitimate scene
// — most scenes are. Refusing to render in that case would make
// every one of these hooks a coupling the library doesn't need.
//
// useFocusScene returns the context. The other three hooks retain callback
// functions through useLatest and register stable subscriptions, so an inline
// callback does not replace its registration on every render.

import { use, useEffect } from 'react'
import { useLatest } from './useLatest'
import {
  FocusSceneContext,
  type FocusSceneEvent,
  type NavPolicy,
  type ReframeFulfiller,
} from './focusContext'

/**
 * Moves focus from your own code, and moves the invisible sliders after the
 * camera or a dial stops (`syncProxyRects()`). Null outside a `FocusScene`.
 */
export function useFocusScene(): {
  focusUnit(groupId: string): boolean
  syncProxyRects(): void
} | null {
  return use(FocusSceneContext)
}

/**
 * Calls you when focus changes in the scene, and on Escape at the scene, which
 * moves no focus: a camera can go home on it. Does nothing outside a
 * `FocusScene`.
 */
export function useFocusSceneEvents(handler: (e: FocusSceneEvent) => void) {
  const scene = use(FocusSceneContext)
  const ref = useLatest(handler)
  useEffect(() => scene?.subscribe((e) => ref.current(e)), [scene, ref])
}

/**
 * Your camera brings a focused object into view, in place of the built-in
 * camera move. You may ignore a request. Does nothing outside a `FocusScene`
 * (docs/focus.md "Reframe bridge").
 */
export function useFocusReframe(fulfiller: ReframeFulfiller) {
  const scene = use(FocusSceneContext)
  const ref = useLatest(fulfiller)
  useEffect(() => scene?.registerReframeFulfiller((req) => ref.current(req)), [scene, ref])
}

/**
 * Moves the view when an arrow key finds no group that way: `canMove` says
 * whether it can, and `nudge` moves it one step. Does nothing outside a
 * `FocusScene` (docs/focus.md "No-candidate ladder").
 */
export function useFocusNavPolicy(policy: NavPolicy) {
  const scene = use(FocusSceneContext)
  const ref = useLatest(policy)
  useEffect(
    () =>
      scene?.registerNavPolicy({
        canMove: (dir) => ref.current.canMove(dir),
        nudge: (req) => ref.current.nudge(req),
      }),
    [scene, ref],
  )
}

// Genie window focus — where the keyboard's focus goes when a window takes
// off for the dock or the desk, and where it lands when the flight settles.
//
// The law: focus on a window or its dock tile follows the window. A takeoff
// hands it to the side the window is flying to; the settle moves it onto a
// real control on the side the window ended on, which can be the side it
// left. Focus elsewhere on the page is never taken. A settle that skipped
// windows ending docked left focus on a hidden window's wrapper in 16 of 16
// flicked-back restores (M2, 2026-12-20, gate:lab-interactions genie settle
// focus).
//
// Ownership: Genie.tsx calls the returned hand-over at every takeoff and
// fold; this module owns the focus moves themselves.

import { useEffect, useRef, type RefObject } from 'react'
import { type Dir, type WinId } from './GenieGestures'

interface WindowFocusInput {
  readonly air: Partial<Record<WinId, { readonly direction: Dir }>>
  readonly docked: readonly WinId[]
  readonly winRefs: RefObject<Partial<Record<WinId, HTMLDivElement | null>>>
  readonly slotRefs: RefObject<Partial<Record<WinId, HTMLButtonElement | null>>>
}

export function useWindowFocus({ air, docked, winRefs, slotRefs }: WindowFocusInput): (id: WinId, to: Dir) => void {
  // Windows that owe the keyboard a place to land. `visibility: hidden`
  // blurs whatever it was covering, so a minimize drops focus on <body>
  // and the next Tab restarts at the top of the dock, on somebody else's
  // bay — a keyboard user loses the window AND their place in one press.
  // The bay inherits the focus its window had and hands it back on the
  // way out, which is only correct when the focus was in there to begin
  // with: otherwise minimizing one window with the mouse would yank the
  // caret out of whatever you were typing in another.
  const wantsFocus = useRef(new Set<WinId>())
  // Every window that took off or folded, until the commit that settles
  // it: the first moment the window's own controls are focusable again.
  const settling = useRef(new Set<WinId>())
  // At the settle, focus on the window or on its tile follows the window:
  // to the tile when it ended docked, to its lamp when it ended on the
  // desk. A flight can end on the side it left. A restore flicked back
  // down or let go with Escape left focus on the put-away window's
  // wrapper, which stays focusable under its hidden contents; a keyboard
  // minimize let go with Escape left it on an empty tile that Tab skips; a
  // mouse restore and then a mouse minimize docked the wrapper's focus too.
  // Each was 16 of 16 runs, on both capture engines (M2, 2026-12-20).
  // Focus the user moved to another window during the flight stays there.
  useEffect(() => {
    for (const id of settling.current) {
      if (air[id]) continue
      settling.current.delete(id)
      const claimed = wantsFocus.current.delete(id)
      const active = document.activeElement
      const tile = slotRefs.current[id]
      const win = winRefs.current[id]
      const onThisWindow = active === tile || (!!active && !!win?.contains(active))
      if (!onThisWindow) continue
      if (docked.includes(id)) tile?.focus({ preventScroll: true })
      else if (claimed || active === tile)
        win?.querySelector<HTMLElement>('.gen-lamp[data-role="minimize"]')?.focus()
    }
  }, [docked, air, winRefs, slotRefs])

  // Hand the keyboard over before the page copy hides, not after: once it
  // is hidden the focus is already on <body> and there is nothing left to
  // read the intent off.
  //
  // :focus-visible is doing the real work here, and "focus is inside this
  // window" on its own is not enough — Chrome focuses a <button> on
  // mousedown, so the click that starts the minimize satisfies that test
  // by itself, and docking one window with the mouse would pull the caret
  // out of whatever you were typing in another. The pseudo-class is the
  // browser's own answer to "was this a keyboard's doing", which is
  // exactly the question, and it is better calibrated than anything this
  // scene could infer.
  const handKeyboardOver = (id: WinId, to: Dir) => {
    const active = document.activeElement
    // Moving focus clears this pseudo-class on the element being left.
    const keyboardFocus = active?.matches(':focus-visible') ?? false
    settling.current.add(id)
    if (to === 'minimizing') {
      if (keyboardFocus && winRefs.current[id]?.contains(active))
        slotRefs.current[id]?.focus()
      return
    }
    // Expanding a window hands it the keyboard NOW, not on landing. The
    // bay it came from is emptying under the focus otherwise, and a window
    // that is visibly on its way to the front should already be the one
    // keys are talking to — the same promise the raise makes to the eye.
    // The wrapper takes it because the window's own controls are inside
    // the hidden subtree for the whole flight; the settle moves it onto a
    // real control.
    winRefs.current[id]?.focus({ preventScroll: true })
    // The keyboard hand-back is claimed only when the keyboard asked. A
    // mouse restore leaves focus on the wrapper, which is where a click on
    // a window puts it anyway — no ring, nothing to read.
    if (keyboardFocus && active === slotRefs.current[id]) wantsFocus.current.add(id)
  }
  return handKeyboardOver
}

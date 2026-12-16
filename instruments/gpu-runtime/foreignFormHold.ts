// Foreign form hold — the gate fixture's hold on the form by an owner other
// than its ElementSurface, as another Surface or an app calling setPageHeld
// takes it. The turned-down case blurs the form's focused input with it while
// the Surface is refused, when the Surface's own hold is off the form.

import { setPageHeld } from '@petepetrash/munari/advanced'

const owner = {}

/** Holds or releases the form for an owner that is not its Surface. */
export function holdFormForeign(held: boolean): void {
  const form = document.getElementById('form')
  if (!form) throw new Error('holdFormForeign() needs the form')
  setPageHeld(form, owner, held)
}

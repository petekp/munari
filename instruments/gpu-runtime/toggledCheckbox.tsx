// Toggled checkbox — a controlled checkbox in the ElementSurface fixture's
// form, whose state comes from outside the form, and a bar that shows it
// through `:has(:checked)`. React toggles it by writing the input's name away
// and back and setting `checked`, a property no attribute shows, so a copy
// follows it only through the control state its observers compare
// (restoredWrites.ts in core). The bar sits before the checkbox in the order
// a copy reads, so a build paused between the two has read the bar unchecked.
// `checkbox=1` shows it; `checked=1` starts it checked.

import { useState } from 'react'
import { flushSync } from 'react-dom'

const params = new URLSearchParams(location.search)
export const checkboxShown = params.get('checkbox') === '1'
const startsChecked = params.get('checked') === '1'

export const checkboxCss = '#agree-look { width: 40px; height: 6px; margin-top: 8px; background: #fff; } #form:has(#agree:checked) #agree-look { background: #2a2; }'

/** Toggles the checkbox from outside the form, committed before it returns. */
export const checkboxProof = { toggle() {} }

export function ToggledCheckbox() {
  const [checked, setChecked] = useState(startsChecked)
  checkboxProof.toggle = () => flushSync(() => setChecked((was) => !was))
  return (
    <>
      <div id="agree-look" />
      <input id="agree" name="agree" type="checkbox" checked={checked} readOnly />
    </>
  )
}

// Plume focus — the writing field's focus ring, and the focus it takes on
// load.
//
// Ownership: Plume.tsx owns the field and wires the returned handlers to
// it; this hook decides how focus arrived and whether that draws the ring.
import { useCallback, useEffect, useRef, useState } from 'react'

export function useKeyboardFocus(field: React.RefObject<HTMLTextAreaElement | null>) {
  // A text field matches :focus-visible on a click as well, so the ring
  // follows how focus arrived: a key press shows it; a press or the load
  // focus below does not. The site shows this page in a frame, and Tab in
  // the page around it reaches the field with no key press this window
  // sees. Focus that comes back to the window with no press in it counts as
  // a key's, so an app switch's return also draws the ring.
  const [keyboardFocus, setKeyboardFocus] = useState(false)
  const lastInput = useRef<'key' | 'pointer'>('key')
  const pressedSinceLeave = useRef(false)
  useEffect(() => {
    // Typing in the field moves no focus, so it says nothing of how focus came.
    const noteKey = (event: KeyboardEvent) => { if (event.target !== field.current) lastInput.current = 'key' }
    // A press in the field it already holds moves no focus, so the ring a
    // key gave it would stay through the press.
    const notePointer = () => {
      pressedSinceLeave.current = true
      lastInput.current = 'pointer'
      setKeyboardFocus(false)
    }
    const noteLeave = () => { pressedSinceLeave.current = false }
    // The window's focus event and the field's can come in either order.
    const noteReturn = () => {
      if (!pressedSinceLeave.current) lastInput.current = 'key'
      if (document.activeElement === field.current) setKeyboardFocus(lastInput.current === 'key')
    }
    window.addEventListener('keydown', noteKey, true)
    window.addEventListener('pointerdown', notePointer, true)
    window.addEventListener('blur', noteLeave)
    window.addEventListener('focus', noteReturn)
    return () => {
      window.removeEventListener('keydown', noteKey, true)
      window.removeEventListener('pointerdown', notePointer, true)
      window.removeEventListener('blur', noteLeave)
      window.removeEventListener('focus', noteReturn)
    }
  }, [field])

  // A visitor with a mouse or trackpad can type at once, after the opening
  // line. A touch visitor is left alone: focus there opens the keyboard over
  // the stage before they have seen it.
  useEffect(() => {
    const input = field.current
    const pointerCanHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches
    if (!input || !pointerCanHover) return
    // Focus taken here is a pointer's, also in the site's frame, where it
    // brings the frame's window its focus event. A window that did not get
    // focus, as in a background tab or behind the address bar, gets it
    // later with no press to tell a click on the tab from a key: that
    // arrival draws the ring, as a return from another app does.
    lastInput.current = 'pointer'
    pressedSinceLeave.current = true
    input.focus({ preventScroll: true })
    pressedSinceLeave.current = document.hasFocus()
    input.setSelectionRange(input.value.length, input.value.length)
  }, [field])
  const noteFocus = useCallback(() => setKeyboardFocus(lastInput.current === 'key'), [])
  const noteBlur = useCallback(() => setKeyboardFocus(false), [])
  return { keyboardFocus, noteFocus, noteBlur }
}

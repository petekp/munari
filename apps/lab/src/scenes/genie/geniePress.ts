// Genie press — which control shows that it is pressed, on the page and in
// a flight, for a mouse and a finger.
//
// The law: a control looks pressed from the pointer's down until a release
// there would no longer act. The look goes when the pointer leaves the
// control, comes back with it, and ends with the press.
//
// The browser's own `:active` cannot carry it. Chrome gives a finger's target
// `:active` only with the click, after the finger has lifted, and a mouse's
// target keeps it after the mouse has slid off (Chrome 159, 2026-12-29). The
// library's [data-active] twin copies it.
//
// Ownership: GenieGestures.tsx decides what a press does; this module only
// marks it, with [data-pressed]. geniePress.css draws the mark.

import { followPress, type FollowedPress } from '@petepetrash/munari'
import { closestFrom } from '../../lib/dom'
import { CLAIM_PX } from './genieTuning'
import './geniePress.css'

const LAMP = '.gen-lamp[data-role="minimize"]'
const TITLEBAR = '.gen-titlebar'
const TILE = '.gen-tile[data-filled="true"]'
const ABANDONED_BY_ESCAPE = [LAMP, TITLEBAR, TILE].join()
const CONTROLS = [ABANDONED_BY_ESCAPE, '.gen-field', '.gen-check', '.tuning-opener'].join()

const LOOKS = ['ink', 'pushed', 'colour']

interface ControlPress {
  control: HTMLElement
  followed: FollowedPress
}

function followControl(start: PointerEvent, control: HTMLElement, onEnd: () => void): FollowedPress {
  const isTouch = start.pointerType !== 'mouse'
  const titlebar = control.matches(LAMP) ? control.closest<HTMLElement>(TITLEBAR) : null
  let marked: HTMLElement[] = []
  const mark = (next: HTMLElement[]) => {
    for (const element of marked) if (!next.includes(element)) element.removeAttribute('data-pressed')
    for (const element of next) if (!marked.includes(element)) element.setAttribute('data-pressed', '')
    marked = next
  }
  // A fingertip covers the lamp, so its titlebar answers with it.
  const pressed = titlebar && isTouch ? [control, titlebar] : [control]
  let isDrag = control.matches(TITLEBAR)
  mark(pressed)

  // Screen coordinates, because a press forwarded into a flight has the content's own client ones.
  const becomesDrag = (event: PointerEvent) => {
    const x = event.screenX - start.screenX
    const y = event.screenY - start.screenY
    if (titlebar) return Math.hypot(x, y) >= CLAIM_PX
    return control.matches(TILE) && -y >= CLAIM_PX
  }
  const listening = new AbortController()
  // In a flight only the forwarded moves say what on the content is under the pointer.
  if (!start.isTrusted) {
    window.addEventListener('pointermove', (event) => {
      if (event.isTrusted || event.pointerId !== start.pointerId || isDrag) return
      mark(event.target instanceof Node && control.contains(event.target) ? pressed : [])
    }, { capture: true, signal: listening.signal })
  }
  return followPress(start, {
    move(event) {
      if (isDrag) return
      if (becomesDrag(event)) {
        isDrag = true
        // A drag from the lamp holds the window, and one from a tile pulls its window out.
        mark(titlebar ? [titlebar] : [])
      } else if (start.isTrusted) {
        mark(control.contains(document.elementFromPoint(event.clientX, event.clientY)) ? pressed : [])
      }
    },
    end() {
      listening.abort()
      mark([])
      onEnd()
    },
  })
}

/** Marks Genie's pressed controls until the returned function runs. `?press=` names the look; without it nothing is marked. */
export function showGeniePresses(): () => void {
  const look = new URLSearchParams(window.location.search).get('press')
  if (!look || !LOOKS.includes(look)) return () => {}
  document.documentElement.dataset.pressLook = look
  const listening = new AbortController()
  const { signal } = listening
  const presses = new Map<number, ControlPress>()
  window.addEventListener('pointerdown', (event) => {
    const control = closestFrom(event.target, CONTROLS)
    if (!control || event.button !== 0) return
    presses.get(event.pointerId)?.followed.cancel()
    presses.set(event.pointerId, { control, followed: followControl(event, control, () => presses.delete(event.pointerId)) })
  }, { capture: true, signal })
  // Escape abandons what GenieGestures.tsx follows. A field, checkbox or button still acts on release.
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    for (const press of [...presses.values()]) if (press.control.matches(ABANDONED_BY_ESCAPE)) press.followed.cancel()
  }, { capture: true, signal })
  return () => {
    listening.abort()
    for (const press of [...presses.values()]) press.followed.cancel()
    delete document.documentElement.dataset.pressLook
  }
}

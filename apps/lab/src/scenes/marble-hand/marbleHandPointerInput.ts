// Marble-hand pointer input — which pointer drives the hand, and whether
// the system cursor may hide over it.
//
// The law: the hand follows one pointer, the mouse, a pen or the first
// finger, and ignores the pointer while it is on the panel or its opener.
// The cursor hides only once a mouse or pen position is known, since before
// that the hand stands at its resting point. The faults, 2026-12-15: a
// second finger overwrote the first finger's position and its lift released
// the first finger's press; a touch left the mouse cursor hidden where the
// hand no longer was; and the opener, outside the panel, pressed the hand.
//
// Ownership: MarbleHandApp owns the drive and the parked state; this hook
// writes the drive from window input and owns the pointer-known flag.

import { useEffect, useState, type RefObject } from 'react'
import { pressOnText } from './marbleHandPose'

export interface PointerDrive {
  x: number
  y: number
  pressed: boolean
  /** True from a press that landed on text until that press releases —
   *  the window in which a selection drag makes the hand pinch. */
  pinching: boolean
  /** performance.now() of the last trusted pointer event. Drives the idle tap. */
  movedAt: number
}

// The panel and its opener are controls above the page: the hand stays
// where it was while the pointer is on them.
const HAND_CONTROLS = '[data-marble-hand-controls], [data-marble-hand-opener]'

interface PointerInput {
  parked: boolean
  drive: RefObject<PointerDrive>
  lastPointer: RefObject<{ x: number, y: number }>
  wakeOverlay: RefObject<() => void>
}

/** Drives the hand from trusted window input; true once a mouse or pen position is known. */
export function useMarbleHandPointer({ parked, drive, lastPointer, wakeOverlay }: PointerInput): boolean {
  const [pointerKnown, setPointerKnown] = useState(false)
  useEffect(() => {
    const move = (event: PointerEvent) => {
      if (!event.isTrusted || !event.isPrimary) return
      lastPointer.current.x = event.clientX
      lastPointer.current.y = event.clientY
      // Un-parking puts the hand at the last pointer, so the position is
      // known even while the hand ignores it.
      setPointerKnown(event.pointerType !== 'touch')
      if (parked || (event.target instanceof Element && event.target.closest(HAND_CONTROLS))) return
      drive.current.x = event.clientX
      drive.current.y = event.clientY
      drive.current.movedAt = event.timeStamp
      wakeOverlay.current()
    }
    const down = (event: PointerEvent) => {
      if (!event.isTrusted || !event.isPrimary) return
      lastPointer.current.x = event.clientX
      lastPointer.current.y = event.clientY
      // Un-parking puts the hand at the last pointer, so the position is
      // known even while the hand ignores it.
      setPointerKnown(event.pointerType !== 'touch')
      if (parked || (event.target instanceof Element && event.target.closest(HAND_CONTROLS))) return
      drive.current.x = event.clientX
      drive.current.y = event.clientY
      drive.current.pressed = true
      drive.current.pinching = pressOnText(event.clientX, event.clientY)
      drive.current.movedAt = event.timeStamp
      wakeOverlay.current()
    }
    const release = (event: Event) => {
      if (event instanceof PointerEvent && !event.isPrimary) return
      drive.current.pressed = false
      drive.current.pinching = false
      drive.current.movedAt = performance.now()
      wakeOverlay.current()
    }
    // A drag that starts beside a headline still selects its words; the
    // moment a real range exists, the fingers close on it.
    const selection = () => {
      if (drive.current.pressed && !(document.getSelection()?.isCollapsed ?? true)) {
        drive.current.pinching = true
        wakeOverlay.current()
      }
    }
    document.addEventListener('selectionchange', selection)
    window.addEventListener('pointermove', move, { capture: true, passive: true })
    window.addEventListener('pointerdown', down, { capture: true, passive: true })
    window.addEventListener('pointerup', release, { capture: true, passive: true })
    window.addEventListener('pointercancel', release, { capture: true, passive: true })
    window.addEventListener('blur', release)
    return () => {
      window.removeEventListener('pointermove', move, { capture: true })
      window.removeEventListener('pointerdown', down, { capture: true })
      window.removeEventListener('pointerup', release, { capture: true })
      window.removeEventListener('pointercancel', release, { capture: true })
      window.removeEventListener('blur', release)
      document.removeEventListener('selectionchange', selection)
    }
  }, [parked, drive, lastPointer, wakeOverlay])
  return pointerKnown
}

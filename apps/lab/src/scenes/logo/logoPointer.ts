// Letter pointer input — where the pointer is for the 3D dodge, and which
// letter a tap strikes, both read from window in CSS viewport px.
//
// The law: a press or hover on a control is not a touch on the letter
// beneath it. The Tweaks panel can sit over the word (on a phone it covers
// it), and the listeners read window, so a press on a slider struck the 3D
// letter under the panel (2026-12-16).
//
// Ownership: LogoScene owns the refs and hands them to the letters, whose
// frame loops read them; nothing here re-renders React.

import { useEffect, useRef, type RefObject } from 'react'
import type { Strike } from './logoLetterEffects'

export interface ClientPoint {
  x: number
  y: number
}

/** A letter's capture box, centred on the letter, in CSS viewport px. */
interface HitBox {
  cx: number
  cy: number
  w: number
  h: number
}

function onControl(e: PointerEvent): boolean {
  return e.target instanceof Element && e.target.closest('.m-panel, button, input, a') !== null
}

/** The mouse's, pen's or first finger's last point, or null once it leaves the window or rests on a control. */
export function useLetterPointer(): RefObject<ClientPoint | null> {
  const pointer = useRef<ClientPoint | null>(null)
  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (!e.isPrimary) return
      pointer.current = onControl(e) ? null : { x: e.clientX, y: e.clientY }
    }
    const gone = (e: PointerEvent) => {
      if (e.isPrimary) pointer.current = null
    }
    window.addEventListener('pointermove', move, { passive: true })
    window.addEventListener('pointerout', gone, { passive: true })
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerout', gone)
    }
  }, [])
  return pointer
}

/**
 * A tap strikes the letter under it. Routed here, where the boxes live, so
 * overlapping capture pads resolve to the nearest heart: one tap, one letter.
 * The letters consume by seq from their frame loops.
 */
export function useLetterStrike(boxes: readonly HitBox[]): RefObject<Strike> {
  const strike = useRef<Strike>({ i: -1, x: 0, y: 0, seq: 0 })
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (onControl(e)) return
      let best = -1
      let bestD = Infinity
      boxes.forEach((b, j) => {
        const dx = e.clientX - b.cx
        const dy = e.clientY - b.cy
        if (Math.abs(dx) > b.w / 2 || Math.abs(dy) > b.h / 2) return
        const dd = dx * dx + dy * dy
        if (dd < bestD) {
          bestD = dd
          best = j
        }
      })
      if (best < 0) return
      const s = strike.current
      s.i = best
      s.x = e.clientX
      s.y = e.clientY
      s.seq++
    }
    window.addEventListener('pointerdown', down, { passive: true })
    return () => window.removeEventListener('pointerdown', down)
  }, [boxes])
  return strike
}

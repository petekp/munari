// Pointer tilt — the lean a finish card takes toward the pointer, shared by
// the material-finishes and finish-demo pages.
//
// The law: the page tracks one pointer position and each card reads it in its
// own frame callback, so a pointer move wakes the demand canvas without a
// React render. Under reduced motion the position stays null and cards rest
// flat.
//
// Ownership: the behaviors folder owns the tilt springs; this module owns the
// tracked pointer and how far each card leans toward it. The card's markup
// belongs to the page that mounts it.

import { useCallback, useEffect, useMemo } from 'react'
import { requestGpuFrame, type SurfaceFrameContext } from '@petepetrash/munari/gpu'
import { useLatest } from '../../lib/useLatest'
import { createPointerTiltBehavior } from '../../behaviors/compose'
import { SPRING_SNAPPY } from '../../behaviors/spring'

// Six degrees moves a 340 px card's edge about 18 px in depth, enough to
// sweep a coat's highlight across it without hiding the far edge's text.
const MAX_TILT_RAD = (6 * Math.PI) / 180
const TILT_REACH_PX = 420
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

interface PagePointer {
  /** Client CSS px, or null while the pointer is off the page. */
  position: { x: number; y: number } | null
}

const pagePointer: PagePointer = { position: null }

/** Track the pointer for tilting cards and wake the demand canvas on move. */
export function usePointerTracker(canvasId: string, active: boolean, { trustedOnly = false } = {}): void {
  useEffect(() => {
    if (!active) {
      pagePointer.position = null
      requestGpuFrame(canvasId)
      return
    }
    const reduced = window.matchMedia?.(REDUCED_MOTION)
    const place = (position: PagePointer['position']) => {
      pagePointer.position = reduced?.matches ? null : position
      requestGpuFrame(canvasId)
    }
    const move = (event: PointerEvent) => {
      if (trustedOnly && !event.isTrusted) return
      place({ x: event.clientX, y: event.clientY })
    }
    const leave = () => place(null)
    window.addEventListener('pointermove', move, { passive: true })
    document.documentElement.addEventListener('pointerleave', leave)
    reduced?.addEventListener('change', leave)
    return () => {
      window.removeEventListener('pointermove', move)
      document.documentElement.removeEventListener('pointerleave', leave)
      reduced?.removeEventListener('change', leave)
      pagePointer.position = null
    }
  }, [canvasId, active, trustedOnly])
}

/** A card's `onFrame`: lean toward the tracked pointer while `tilts`. */
export function usePointerTilt(canvasId: string, tilts: boolean) {
  const tiltBehavior = useMemo(() => createPointerTiltBehavior(MAX_TILT_RAD, SPRING_SNAPPY), [])
  const tiltsRef = useLatest(tilts)

  useEffect(() => {
    if (!tilts) {
      tiltBehavior.reset()
      requestGpuFrame(canvasId)
    }
  }, [tilts, tiltBehavior, canvasId])

  return useCallback(
    (ctx: SurfaceFrameContext) => {
      const ptr = tiltsRef.current ? pagePointer.position : null
      if (ptr && ctx.pageRect) {
        const cx = ctx.pageRect.left + ctx.pageRect.width / 2
        const cy = ctx.pageRect.top + ctx.pageRect.height / 2
        const nx = Math.max(-1, Math.min(1, (ptr.x - cx) / TILT_REACH_PX))
        const ny = Math.max(-1, Math.min(1, (cy - ptr.y) / TILT_REACH_PX))
        tiltBehavior.setPointer(nx, ny)
      } else {
        tiltBehavior.reset()
      }
      return tiltBehavior.behavior(ctx)
    },
    [tiltBehavior, tiltsRef],
  )
}

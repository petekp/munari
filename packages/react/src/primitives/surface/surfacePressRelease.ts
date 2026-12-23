// Surface press release — closes a relayed press whose release the mesh never
// hears.
//
// The law: every relayed press ends with a pointerup or a pointercancel at
// the content. A release can occur after the ray leaves the Surface, and R3F
// then has no intersected mesh to notify, so a document-capture listener
// cancels the matching press in the next task if the mesh handler did not
// already close it. Blur, a hidden page, a change of camera controls and
// unmount cancel an open press too.
//
// A new press closes one that has already ended. Chrome runs input ahead of
// timers, and R3F gives a mesh no pointercancel, so on a busy page the tap
// after a slide found the slide's press still open and was dropped (9 of 80 in
// Chrome 159 on Linux under load, 2026-12-22).
//
// Ownership: SurfaceMesh records the press and closes it on the release it
// hears; this hook closes the rest.

import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { forwardPointer, pointerSampleOf, releasedSample, type ForwardPointerSample } from '@munari/core'
import type { CameraControls } from '../cameraControls'

/** Returns whether a pointer may press the content: one other pointer still down refuses it, and a press that has ended does not. */
export function useSurfacePressRelease(
  pressedRef: RefObject<ForwardPointerSample | null>,
  elementRef: RefObject<HTMLElement | null>,
  endPress: () => void,
  controls: CameraControls | null,
): (pointerId: number) => boolean {
  const closeEndedRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    let pendingEnd = 0
    const cancelActive = (sample?: ForwardPointerSample) => {
      const active = pressedRef.current
      if (!active) return
      const el = elementRef.current
      if (el) {
        forwardPointer(el, 0, 0, 'cancel', releasedSample(sample ?? active))
      }
      endPress()
    }
    const onEnd = (e: PointerEvent) => {
      const active = pressedRef.current
      if (!active || active.pointerId !== e.pointerId) return
      // Chrome runs a microtask checkpoint after document capture and
      // before R3F handles the same event on its connected div
      // (2026-08-16). A microtask therefore cancelled the press before the
      // mesh saw pointerup, so a button rendered on a Surface received down
      // but never click. A timer crosses the event-dispatch boundary.
      // The timer closes only the press this release ended. A mouse keeps
      // pointerId 1 for every press, so a busy main thread let the timer of
      // one click cancel the next press (lab dialDragLeavesSlab, 2 of 6
      // full-gate runs on the M2, 2026-12-16).
      if (pendingEnd) window.clearTimeout(pendingEnd)
      const closeEnded = () => {
        window.clearTimeout(pendingEnd)
        pendingEnd = 0
        closeEndedRef.current = null
        if (pressedRef.current === active) cancelActive(pointerSampleOf(e))
      }
      closeEndedRef.current = closeEnded
      pendingEnd = window.setTimeout(closeEnded, 0)
    }
    const onBlur = () => cancelActive()
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') cancelActive()
    }
    document.addEventListener('pointerup', onEnd, true)
    document.addEventListener('pointercancel', onEnd, true)
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('pointerup', onEnd, true)
      document.removeEventListener('pointercancel', onEnd, true)
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onVisibility)
      if (pendingEnd) window.clearTimeout(pendingEnd)
      closeEndedRef.current = null
      cancelActive()
    }
  }, [pressedRef, elementRef, endPress, controls])
  return useCallback((pointerId: number) => {
    closeEndedRef.current?.()
    const active = pressedRef.current
    return !active || active.pointerId === pointerId
  }, [pressedRef])
}

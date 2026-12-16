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
// Ownership: SurfaceMesh records the press and closes it on the release it
// hears; this hook closes the rest.

import { useEffect, type RefObject } from 'react'
import { forwardPointer, pointerSampleOf, releasedSample, type ForwardPointerSample } from '@munari/core'
import type { CameraControls } from '../cameraControls'

export function useSurfacePressRelease(
  pressedRef: RefObject<ForwardPointerSample | null>,
  elementRef: RefObject<HTMLElement | null>,
  endPress: () => void,
  controls: CameraControls | null,
) {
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
      pendingEnd = window.setTimeout(() => {
        pendingEnd = 0
        if (pressedRef.current === active) cancelActive(pointerSampleOf(e))
      }, 0)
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
      cancelActive()
    }
  }, [pressedRef, elementRef, endPress, controls])
}

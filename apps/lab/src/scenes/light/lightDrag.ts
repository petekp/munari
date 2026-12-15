// Light drag — one captured pointer moves the bulb and preserves native selection.
// Release, cancellation, a hidden tab, a blurred window and unmount all end the
// gesture through one path that restores the page's selection behavior. A drag
// ended only by pointer events left text unselectable after a tab switch
// mid-drag.
// The masthead owns the position and frame; this hook owns the gesture (#50).
import { useEffect, type RefObject } from 'react'
import type { Point } from './lightLaw'
import { clampToViewport, type LampDrift } from './lightLampPosition'

interface Options {
  viewport: RefObject<HTMLElement | null>
  fixture: RefObject<HTMLButtonElement | null>
  dragging: RefObject<boolean>
  anchor: RefObject<Point>
  drift: LampDrift
  reducedMotion: RefObject<boolean>
  currentLight: () => Point
  redraw: () => void
  setDragged: (dragged: boolean) => void
}

export function useLightDrag({ viewport, fixture, dragging, anchor, drift, reducedMotion, currentLight, redraw, setDragged }: Options) {
  useEffect(() => {
    const element = fixture.current
    if (!element) return
    let pointer: number | null = null
    let grip: Point = { x: 0, y: 0 }
    let previousUserSelect = ''
    const move = (event: PointerEvent) => {
      if (event.pointerId!==pointer) return
      const page = viewport.current, box = page?.getBoundingClientRect()
      if (!box) return
      anchor.current = clampToViewport({ x: event.clientX-box.left-grip.x, y: event.clientY-box.top-grip.y }, page)
      if (reducedMotion.current) redraw()
    }
    const down = (event: PointerEvent) => {
      if (event.button!==0 || pointer!==null) return
      event.preventDefault()
      const box = viewport.current?.getBoundingClientRect()
      if (!box) return
      // Capture throws for a pointer that is no longer active; nothing has
      // changed yet, so the press is ignored.
      try { element.setPointerCapture(event.pointerId) } catch { return }
      const light = currentLight()
      grip = { x: event.clientX-box.left-light.x, y: event.clientY-box.top-light.y }
      pointer = event.pointerId
      dragging.current = true
      previousUserSelect = document.body.style.userSelect
      document.body.style.userSelect = 'none'
      element.classList.add('is-dragging')
      setDragged(true)
      move(event)
    }
    const release = () => {
      if (pointer===null) return false
      const released = pointer
      pointer = null
      dragging.current = false
      if (element.hasPointerCapture(released)) element.releasePointerCapture(released)
      element.classList.remove('is-dragging')
      document.body.style.userSelect = previousUserSelect
      return true
    }
    const end = () => {
      if (release()) drift.restart()
    }
    const up = (event: PointerEvent) => { if (event.pointerId===pointer) end() }
    const hidden = () => { if (document.visibilityState==='hidden') end() }
    element.addEventListener('pointerdown',down)
    element.addEventListener('pointermove',move)
    element.addEventListener('pointerup',up)
    element.addEventListener('pointercancel',up)
    element.addEventListener('lostpointercapture',up)
    window.addEventListener('blur',end)
    document.addEventListener('visibilitychange',hidden)
    return () => {
      release()
      window.removeEventListener('blur',end)
      document.removeEventListener('visibilitychange',hidden)
      element.removeEventListener('pointerdown',down)
      element.removeEventListener('pointermove',move)
      element.removeEventListener('pointerup',up)
      element.removeEventListener('pointercancel',up)
      element.removeEventListener('lostpointercapture',up)
    }
  }, [viewport,fixture,dragging,anchor,drift,reducedMotion,currentLight,redraw,setDragged])
}

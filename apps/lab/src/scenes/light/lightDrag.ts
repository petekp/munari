// Light drag — one captured pointer moves the bulb, and the page's text
// selection comes back when the drag ends, however it ends (followPress).
// The masthead owns the position and frame; this hook owns the gesture (#50).
import { useEffect, type RefObject } from 'react'
import { followPress, type FollowedPress } from '@petepetrash/munari'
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
    let press: FollowedPress | null = null
    const down = (event: PointerEvent) => {
      if (event.button!==0 || press) return
      event.preventDefault()
      const box = viewport.current?.getBoundingClientRect()
      if (!box) return
      const light = currentLight()
      const grip = { x: event.clientX-box.left-light.x, y: event.clientY-box.top-light.y }
      const move = (at: PointerEvent) => {
        const page = viewport.current, now = page?.getBoundingClientRect()
        if (!now) return
        anchor.current = clampToViewport({ x: at.clientX-now.left-grip.x, y: at.clientY-now.top-grip.y }, page)
        if (reducedMotion.current) redraw()
      }
      const previousUserSelect = document.body.style.userSelect
      dragging.current = true
      document.body.style.userSelect = 'none'
      element.classList.add('is-dragging')
      setDragged(true)
      move(event)
      press = followPress(event, {
        move,
        end() {
          press = null
          dragging.current = false
          element.classList.remove('is-dragging')
          document.body.style.userSelect = previousUserSelect
          drift.restart()
        },
      })
      press.capture(element)
    }
    element.addEventListener('pointerdown',down)
    return () => {
      press?.cancel()
      element.removeEventListener('pointerdown',down)
    }
  }, [viewport,fixture,dragging,anchor,drift,reducedMotion,currentLight,redraw,setDragged])
}

// Sheet gesture — the hand's hover, grab, drag and release on the top sheet,
// decided from trusted window events in the flat sheet's px.
//
// Law: a press lands on the paper by where the flat sheet would be, never by
// the element under the pointer. Hovering curls the corner away from a pointer
// resting on it, so a press there hits the sheet beneath: on 2026-12-16 every
// press after a 5-frame hover selected text instead of lifting the sheet.
//
// Ownership: this module owns the gesture's pointer events and stops them at
// window capture, so the `/gpu` pointer gate neither relays them into a
// sheet's content nor raycasts for them. `tearPlannerMotion` owns what the
// paper does with the hand; the gate keeps every other pointer event.

import { useEffect, type RefObject } from 'react'
import { requestGpuFrame } from '@petepetrash/munari/gpu'
import { useLatest } from '../../lib/useLatest'
import type { SheetMotion } from './tearPlannerMotion'

function handFromClient(slot: HTMLElement | null, clientX: number, clientY: number) {
  const rect = slot?.getBoundingClientRect()
  return rect ? { x: clientX - rect.left, y: clientY - rect.top } : null
}

/** Is this point over the scroller's content, not its scrollbars or its border? */
function overScrollerContent(scroller: HTMLElement, clientX: number, clientY: number): boolean {
  const rect = scroller.getBoundingClientRect()
  const x = clientX - rect.left - scroller.clientLeft
  const y = clientY - rect.top - scroller.clientTop
  return x >= 0 && y >= 0 && x < scroller.clientWidth && y < scroller.clientHeight
}

export function useSheetGesture({
  motion,
  canvasId,
  scrollerRef,
  slotRef,
  scenePresented,
  canGrab,
}: {
  readonly motion: SheetMotion
  readonly canvasId: string
  readonly scrollerRef: RefObject<HTMLDivElement | null>
  readonly slotRef: RefObject<HTMLDivElement | null>
  /** Whether the sheets are drawn in the canvas; before that, the page's own HTML takes the pointer. */
  readonly scenePresented: boolean
  /** Does a press here, in the flat sheet's px, lift the sheet? */
  readonly canGrab: (x: number, y: number) => boolean
}) {
  const presented = useLatest(scenePresented)
  const grabs = useLatest(canGrab)
  useEffect(() => {
    const sheetPoint = (event: { clientX: number; clientY: number; target?: EventTarget | null }) => {
      const scroller = scrollerRef.current
      const target = event.target === undefined ? document.elementFromPoint(event.clientX, event.clientY) : event.target
      const onStage = target instanceof Node && scroller?.contains(target) === true
      if (!scroller || !onStage || !overScrollerContent(scroller, event.clientX, event.clientY)) return null
      return handFromClient(slotRef.current, event.clientX, event.clientY)
    }
    let grabbing: number | null = null
    // The last free pointer's place, so a scroll under a still pointer moves the hand or the hover with the paper.
    let pointer: { clientX: number; clientY: number; hovers: boolean } | null = null
    const hoverAt = (event: { clientX: number; clientY: number; target?: EventTarget | null }) => {
      const at = presented.current ? sheetPoint(event) : null
      if (motion.hover(at !== null && grabs.current(at.x, at.y))) requestGpuFrame(canvasId)
    }
    const handTo = (clientX: number, clientY: number) => {
      const hand = handFromClient(slotRef.current, clientX, clientY)
      if (hand) motion.moveHand(hand.x, hand.y)
      requestGpuFrame(canvasId)
    }
    const down = (event: PointerEvent) => {
      if (!event.isTrusted || event.button !== 0 || !presented.current || grabbing !== null) return
      const at = sheetPoint(event)
      if (!at || !grabs.current(at.x, at.y)) return
      const mode = motion.state.mode
      if (mode === 'fall' || mode === 'auto') return
      event.preventDefault()
      event.stopImmediatePropagation()
      grabbing = event.pointerId
      scrollerRef.current?.toggleAttribute('data-grabbing', true)
      // A press on the paper takes focus from the sheet's fields, as a press on any unfocusable element would.
      const focused = document.activeElement
      if (focused instanceof HTMLElement && scrollerRef.current?.contains(focused)) focused.blur()
      // Pointer capture keeps the drag when the hand leaves the window or the demo frame.
      scrollerRef.current?.setPointerCapture(event.pointerId)
      motion.grabAt(at.x, at.y)
      requestGpuFrame(canvasId)
    }
    const end = (outcome: 'release' | 'cancel') => {
      grabbing = null
      scrollerRef.current?.toggleAttribute('data-grabbing', false)
      const wasHeld = outcome === 'release' ? motion.release() : motion.cancel()
      if (wasHeld) requestGpuFrame(canvasId)
    }
    const unhover = () => {
      if (motion.hover(false)) requestGpuFrame(canvasId)
    }
    const move = (event: PointerEvent) => {
      if (!event.isTrusted) return
      if (grabbing === null) {
        // A pointer sweeping across with a button held, selecting text or dragging something else, does not lift the corner.
        const hovers = event.buttons === 0 && event.pointerType !== 'touch'
        pointer = { clientX: event.clientX, clientY: event.clientY, hovers }
        if (hovers) hoverAt(event)
        else unhover()
        return
      }
      if (event.pointerId !== grabbing) return
      event.stopImmediatePropagation()
      // A pointerup delivered to another window never reaches this one.
      const primaryButtonDown = (event.buttons & 1) === 1
      if (!primaryButtonDown) {
        end('cancel')
        return
      }
      pointer = { clientX: event.clientX, clientY: event.clientY, hovers: false }
      handTo(event.clientX, event.clientY)
    }
    const scrolled = () => {
      if (!pointer) return
      if (grabbing !== null) handTo(pointer.clientX, pointer.clientY)
      else if (pointer.hovers) hoverAt(pointer)
    }
    const keepSelection = (event: Event) => {
      if (grabbing !== null) event.preventDefault()
    }
    const page = document.documentElement
    const up = (event: PointerEvent) => {
      if (!event.isTrusted || event.pointerId !== grabbing) return
      event.stopImmediatePropagation()
      // The last stretch of a flick can arrive with the pointerup itself.
      handTo(event.clientX, event.clientY)
      end('release')
    }
    const interrupted = (event: PointerEvent) => {
      if (!event.isTrusted || event.pointerId !== grabbing) return
      event.stopImmediatePropagation()
      end('cancel')
    }
    const lostFocus = () => {
      if (grabbing !== null) end('cancel')
      unhover()
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', interrupted, true)
    window.addEventListener('blur', lostFocus)
    window.addEventListener('selectstart', keepSelection, true)
    const left = () => {
      pointer = null
      unhover()
    }
    page.addEventListener('pointerleave', left)
    const scroller = scrollerRef.current
    scroller?.addEventListener('scroll', scrolled, { passive: true })
    return () => {
      scroller?.removeEventListener('scroll', scrolled)
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', interrupted, true)
      window.removeEventListener('blur', lostFocus)
      window.removeEventListener('selectstart', keepSelection, true)
      page.removeEventListener('pointerleave', left)
    }
  }, [motion, canvasId, scrollerRef, slotRef, presented, grabs])
}

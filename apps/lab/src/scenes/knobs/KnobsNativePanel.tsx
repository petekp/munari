// Knobs native panel — the desk controls when the scene has no renderer.

import { useLayoutEffect, useRef, type RefObject } from 'react'
import { KnobsPanel } from './KnobsPanel'
import { artBox, openingWidth, pageExtent, panelDock, panelPlacement, standsUnderArt } from './knobsDock'
import { endPanelDrag, endPanelResize, panelCommands, panelDrag, panelResize } from './knobsGestures'
import { resizeWidth } from './knobsResize'
import './knobsNativePanel.css'

/**
 * The other end of the panel's gesture seam, for a page with no renderer.
 *
 * The carry handle and the corner grip only ARM their gestures: they set
 * `panelDrag` / `panelResize` and leave the geometry to whoever is reading
 * the real screen pointer. The keyboard paths call out through
 * `panelCommands`. That split exists because a forwarded coordinate lives
 * on the panel that is about to move, but it is also what makes the panel
 * renderer-agnostic. What was missing was the consumer: with no scene
 * mounted, `panelCommands.*` stayed null and nothing listened to the armed
 * flags, so the handle and the grip did nothing at all (2026-08-22).
 *
 * The arithmetic is shared rather than copied: `resizeWidth` is the same
 * call the scene makes. Only the destination differs — the scene spends
 * these numbers on a spring and a world position, this spends them on
 * `transform` and `--knb-w` — and where the origin comes from, which is
 * `onDown` below.
 *
 * No `isTrusted` gate, unlike the scene's consumer. That one is there to
 * reject the relay's forwarded copies, which carry capture coordinates,
 * and here there is no relay.
 *
 * The panel opens at the scene's opening width (knobsDock) and stands where
 * the scene stands it, and it moves with the window as the scene's does.
 *
 * No clamp to the viewport either. Carrying the panel off the edge is
 * recoverable — Home, Enter or Space on the handle calls `restore` — and a
 * clamp here would be a second law competing with the scene's, which
 * scrolls the page instead of stopping the panel.
 */
function useDegradedPanelGestures(host: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const el = host.current
    const scroller = el?.parentElement
    const panel = el?.querySelector('.knb-panel')
    if (!el || !scroller || !panel) return
    const page = el.closest<HTMLElement>('.knb-page')
    let dock = panelDock(scroller.clientWidth, scroller.clientHeight)
    let width = 0
    let widthByHand = false
    let carryX = 0
    let carryY = 0
    // Where the hand was when the carry began, and the offset it began
    // from. Null until the press seeds it in `onDown`, for the same reason
    // `panelResize.startX` starts NaN: the handler that armed the carry
    // runs before this listener has the press.
    let carry: { fromX: number; fromY: number; atX: number; atY: number } | null = null
    let frame = 0

    const paint = () => {
      frame = 0
      const el = host.current
      if (!el) return
      el.style.setProperty('--knb-w', `${width}px`)
      el.style.transform = `translate(${carryX}px, ${carryY}px)`
      el.querySelector('.knb-resize')?.setAttribute('aria-valuenow', String(width))
    }
    // Pointer hardware reports moves faster than the compositor draws them.
    // The scene's consumer coalesces to one rAF for the same reason.
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(paint)
    }

    const moveBy = (dx: number, dy: number) => {
      carryX += dx
      // The handle speaks in world Y, which points up. CSS translate
      // points down.
      carryY -= dy
      schedule()
    }
    const restore = () => {
      carryX = 0
      carryY = 0
      carry = null
      schedule()
    }
    const setWidth = (next: number) => {
      width = next
      widthByHand = true
      schedule()
    }
    const resizeTo = (requested: number) => setWidth(resizeWidth(requested, 0))
    const layOut = () => {
      const { clientWidth, clientHeight } = scroller
      const next = panelDock(clientWidth, clientHeight)
      if (next !== dock) {
        dock = next
        widthByHand = false
        restore()
      }
      el.dataset.dock = dock
      if (!widthByHand) {
        width = openingWidth(clientWidth, clientHeight, (candidate) => {
          el.style.setProperty('--knb-w', `${candidate}px`)
          return panel.getBoundingClientRect().height
        })
        el.style.setProperty('--knb-w', `${width}px`)
      }
      const windowBox = { width: clientWidth, height: clientHeight }
      const panelBox = { width, height: panel.getBoundingClientRect().height }
      const art = artBox(windowBox, panelBox)
      page?.style.setProperty('--knb-art-w', `${art.width}px`)
      page?.style.setProperty('--knb-art-h', `${art.height}px`)
      const belowArt = standsUnderArt(dock) && pageExtent(windowBox, panelBox).height > clientHeight
      el.style.paddingTop = belowArt
        ? `${panelPlacement({ scrollerWidth: clientWidth, scrollerHeight: clientHeight, panelWidth: width, panelHeight: panelBox.height, overflowX: false, overflowY: true }).top}px`
        : ''
    }
    layOut()
    paint()
    const followBoxes = new ResizeObserver(layOut)
    followBoxes.observe(panel)
    followBoxes.observe(scroller)
    panelCommands.moveBy = moveBy
    panelCommands.restore = restore
    panelCommands.resizeTo = resizeTo

    const endCarry = () => {
      endPanelDrag()
      carry = null
    }

    const onMove = (event: PointerEvent) => {
      if (panelDrag.active && panelDrag.pointerId === event.pointerId) {
        // A button released outside the window never delivers its
        // pointerup, and the next move is the first chance to notice.
        if ((event.buttons & 1) === 0) endCarry()
        else {
          carry ??= { fromX: event.clientX, fromY: event.clientY, atX: carryX, atY: carryY }
          carryX = carry.atX + (event.clientX - carry.fromX)
          carryY = carry.atY + (event.clientY - carry.fromY)
          schedule()
        }
      }
      if (panelResize.active && panelResize.pointerId === event.pointerId) {
        if ((event.buttons & 1) === 0) endPanelResize()
        else {
          if (Number.isNaN(panelResize.startX)) panelResize.startX = event.clientX
          setWidth(resizeWidth(panelResize.startW, event.clientX - panelResize.startX))
        }
      }
    }
    // The handle and the grip arm their gestures without an origin. Here the
    // pointerdown that armed it is itself real, and this listener bubbles to
    // the window after React's root has already run the arming handler — so
    // the origin is the press, and no part of the gesture is spent finding
    // it. The scene seeds from its trusted press for the same reason. Seeding from
    // the first move instead loses that move: the panel came up 20px short
    // of the hand on a 20px step, on both gestures (2026-08-22).
    const onDown = (event: PointerEvent) => {
      if (panelDrag.active && panelDrag.pointerId === event.pointerId) {
        carry = { fromX: event.clientX, fromY: event.clientY, atX: carryX, atY: carryY }
      }
      if (panelResize.active && panelResize.pointerId === event.pointerId) {
        panelResize.startX = event.clientX
      }
    }
    const onUp = (event: PointerEvent) => {
      if (panelDrag.pointerId === event.pointerId) endCarry()
      if (panelResize.pointerId === event.pointerId) endPanelResize()
    }
    const onBlur = () => {
      endCarry()
      endPanelResize()
    }

    window.addEventListener('pointerdown', onDown)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    window.addEventListener('blur', onBlur)
    return () => {
      followBoxes.disconnect()
      page?.style.removeProperty('--knb-art-w')
      page?.style.removeProperty('--knb-art-h')
      if (frame) cancelAnimationFrame(frame)
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('blur', onBlur)
      if (panelCommands.moveBy === moveBy) panelCommands.moveBy = null
      if (panelCommands.restore === restore) panelCommands.restore = null
      if (panelCommands.resizeTo === resizeTo) panelCommands.resizeTo = null
      endCarry()
      endPanelResize()
    }
  }, [host])
}

/**
 * The panel with no renderer under it.
 *
 * SceneSurface gives the panel no native page fallback. Without a separate
 * fallback, a browser without the
 * trial got an empty room: 0 characters of reader-visible text and 0
 * focusable elements, measured 2026-08-22 against flight/genie/logo/
 * selection, which are identical either way.
 *
 * No control's handler is duplicated here. Every dial, switch and lamp
 * writes into `knobsValues` from inside `KnobsPanel`, and the two
 * whole-panel gestures arm the same `panelDrag` / `panelResize` seam
 * either way — `useDegradedPanelGestures` is standing in for the scene as
 * the consumer. What this loses is the hardware standing on the face,
 * which is geometry below and needs a renderer.
 *
 * No `knb-scroll-extent`: that is scroll room for a FIXED overlay, and
 * this panel is in ordinary flow where `.knb-page`'s own `overflow: auto`
 * already scrolls it. Leaving it in pushed the panel a full viewport down,
 * below the fold (2026-08-22).
 */
export function KnobsNativePanel() {
  const host = useRef<HTMLDivElement | null>(null)
  useDegradedPanelGestures(host)
  return (
    <div className="knb-page-degraded" ref={host}>
      <KnobsPanel />
    </div>
  )
}

// The surface drag — which pointers pressed on a Surface, the departure a
// Surface announces when the pointer leaves it, and the departures a live
// drag defers until its release.
//
// The law: while any surface drag is live, a departure waits for the
// release, the order a real pointer capture ends in. clearPointerState says
// what the departure would otherwise break.
//
// Ownership: forwardEvents.ts starts and ends drags from relayed presses and
// records each relayed point; trackDrag ends them from trusted releases and
// arbitrates trusted drag moves.

import { hoverRoots, mirrors, refCounted, releasedSample } from './pointerMirror'
import { clearActive, crossBoundary, pointerInit, relayPair } from './hoverMirror'
import { HOVER_ATTR, swapChainAttr } from './twins'

// A drag begun off every Surface belongs to the page or camera. Only IDs
// whose presses reached a Surface may enter the parked-coordinate stream.
const surfaceDragPointerIds = new Set<number>()

// Departures announced while the drag was live, waiting for the release.
// (See clearPointerState — capture semantics defer them, not drop them:
// whatever hover state those surfaces were holding still has to unwind, or
// it leaks past the gesture.)
const pendingClears = new Set<HTMLElement>()

/** Starts a surface drag for a pointer whose press reached a Surface. */
export function beginSurfaceDrag(pointerId: number) {
  surfaceDragPointerIds.add(pointerId)
}

/** Whether a press of this pointer reached a Surface and has not ended. */
export function inSurfaceDrag(pointerId: number): boolean {
  return surfaceDragPointerIds.has(pointerId)
}

/** Ends a surface drag; true when one was live. */
export function endSurfaceDrag(pointerId: number): boolean {
  return surfaceDragPointerIds.delete(pointerId)
}

/** Runs the departures deferred while a surface drag was live. */
export function flushPendingClears() {
  const pending = [...pendingClears]
  pendingClears.clear()
  for (const root of pending) clearPointerState(root)
}

/**
 * Arbitrate trusted DRAG moves at document capture — the third seat in the
 * wheel/hover family, and it exists for the same reason: the canvas is how
 * the pointer travelled, not what it is dragging.
 *
 * react-resizable-panels listens for pointermove at document BUBBLE and
 * computes drag deltas from `clientX/Y` against the point where the drag
 * began — which was a FORWARDED down, in parked coordinates. The trusted
 * move (target CANVAS, screen coordinates) reaching that same listener
 * interleaves a second coordinate system into the delta stream: the
 * two-narrator problem again, this time with a button held.
 *
 * The remedy is `preventDefault`, not stopPropagation: the panel library's
 * own front door is `if (event.defaultPrevented) return`, and propagation
 * must survive because r3f delivers mesh events from the canvas wrapper's
 * bubble — the forwarding pipeline itself rides the path a stop would cut.
 * Suppressing a drag-move's compat `mousemove` is the only side effect, and
 * only while a surface drag is live.
 */
export const trackDrag: () => () => void = refCounted(() => {
  const onMove = (e: PointerEvent) => {
    if (!e.isTrusted || !surfaceDragPointerIds.has(e.pointerId)) return
    if (e.buttons === 0) {
      surfaceDragPointerIds.delete(e.pointerId)
      queueMicrotask(flushPendingClears)
      return
    }
    if (!(e.target instanceof HTMLCanvasElement)) return
    e.preventDefault()
  }
  // A release anywhere ends the gesture — including over the floor or off
  // the window, where no Surface handler will ever hear it to forward one.
  const onEnd = (e: PointerEvent) => {
    if (e.isTrusted && surfaceDragPointerIds.has(e.pointerId)) {
      surfaceDragPointerIds.delete(e.pointerId)
      queueMicrotask(flushPendingClears)
    }
  }
  const onLostAll = () => {
    if (surfaceDragPointerIds.size === 0) return
    surfaceDragPointerIds.clear()
    queueMicrotask(flushPendingClears)
  }
  document.addEventListener('pointermove', onMove, { capture: true, passive: false })
  document.addEventListener('pointerup', onEnd, true)
  document.addEventListener('pointercancel', onEnd, true)
  document.addEventListener('dragstart', onLostAll, true)
  window.addEventListener('blur', onLostAll)
  return () => {
    document.removeEventListener('pointermove', onMove, { capture: true })
    document.removeEventListener('pointerup', onEnd, true)
    document.removeEventListener('pointercancel', onEnd, true)
    document.removeEventListener('dragstart', onLostAll, true)
    window.removeEventListener('blur', onLostAll)
    surfaceDragPointerIds.clear()
    flushPendingClears()
  }
})

/**
 * Parked capture content must never hold the real pointer. A consumer that calls
 * `setPointerCapture` from a parked subtree (react-resizable-panels does,
 * per forwarded move, on its separator) captures the REAL mouse — synthetic
 * events share pointerId 1 with it — and every trusted event thereafter
 * retargets to the parked element: the canvas goes silent, r3f stops
 * raycasting, and the forwarding pipeline starves itself mid-gesture.
 * Release it the moment it is granted; the consumer's `hasPointerCapture`
 * check simply re-asks next move and is refused again.
 */
export function guardPointerCapture(host: HTMLElement): () => void {
  const onGot = (e: PointerEvent) => {
    if (e.target instanceof Element) e.target.releasePointerCapture?.(e.pointerId)
  }
  host.addEventListener('gotpointercapture', onGot, true)
  return () => host.removeEventListener('gotpointercapture', onGot, true)
}

/**
 * How far outside the source's own rect to park the pointer on exit.
 *
 * Any positive margin is provably enough for Radix's grace area: it pads its
 * exit points *inward* (`getPaddedExitPoints`, padding 5, always toward the
 * element), so the hull it hands to the tracker never escapes the trigger ∪
 * content bounding box — which is inside the source root. A point outside the
 * root is therefore outside the hull, for any tooltip, at any position.
 * 16px is simply comfortable clearance for fractional rects.
 */
const AWAY_MARGIN_PX = 16

/**
 * How many frames of departure to send. Three is enough slack for a consumer
 * that reacts to the leave through a React state update — render and passive
 * effects are separate scheduler tasks, and either may land after a given
 * frame — while staying far too short to be felt.
 */
const AWAY_FRAMES = 3

/**
 * Where the pointer is, across every surface at once.
 *
 * No single surface can answer this: each one only knows the ray arrived or
 * left. But a departure needs to say where the pointer *went*, and when it
 * went to a neighbouring surface, "off-page" is a lie with consequences —
 * Radix spans its grace polygon across trigger ∪ content precisely so the
 * pointer may cross from one to the other, and a tooltip you reach for
 * dismisses itself if we report that crossing as an exit to nowhere.
 *
 * The coordinates need no conversion. Every parked source of one engine
 * rests at the same place, so a point forwarded to any surface is already a
 * page point in the same document Radix measured its hull in.
 *
 * One record is enough, and staleness cannot arise: a surface only announces a
 * departure when the pointer was on it, so if the newest forward anywhere went
 * somewhere else, the pointer crossed there. Same root means it left for
 * nothing at all.
 */
let lastForward: { root: HTMLElement; x: number; y: number } | null = null

/** Records the newest relayed point, for a departure to say where the pointer went. */
export function notePointerAt(root: HTMLElement, x: number, y: number) {
  lastForward = { root, x, y }
}

/** Drop all mirrored state (call when the pointer leaves the surface). */
export function clearPointerState(root: HTMLElement) {
  const m = mirrors.get(root)
  if (!m) return
  // While a surface drag is live, a departure is a lie twice over. The
  // consumer asked for pointer capture (we refused it — see
  // guardPointerCapture), and capture semantics are exactly this: no boundary
  // events, no position reports from anywhere else, until the button comes
  // up. And the burst below would say `buttons: 0` — the one signal every
  // drag consumer treats as "released" (react-resizable-panels deactivates on
  // its first buttonless move; measured killing a drag 13px in). Defer the
  // whole departure; it runs, honestly, when the drag ends.
  if (surfaceDragPointerIds.size > 0) {
    pendingClears.add(root)
    return
  }
  hoverRoots.delete(root)
  if (lastForward?.root === root) lastForward = null
  if (m.hovered) {
    // Leave from where the pointer actually was so Radix's grace polygon
    // anchors there rather than stretching out to meet the away point.
    const init = pointerInit(releasedSample(m.sample), m.at.x, m.at.y)
    swapChainAttr(root, m.hovered, null, HOVER_ATTR)
    crossBoundary(root, m.hovered, null, init)
    m.hovered = null

    // Send a multi-frame follow-up burst so document-level grace trackers
    // attached in passive effects after `pointerleave` (measured 2026-07-31 on
    // Radix Tooltip) observe the pointer move outside their hull. Cancelled if
    // the pointer re-enters (`forwardPointer`).
    const rect = root.getBoundingClientRect()
    let frames = AWAY_FRAMES
    const step = () => {
      m.away = 0
      if (!root.isConnected) return
      const to =
        lastForward && lastForward.root !== root && lastForward.root.isConnected
          ? lastForward
          : null
      const away: PointerEventInit & MouseEventInit = {
        ...init,
        clientX: to ? to.x : rect.left - AWAY_MARGIN_PX,
        clientY: to ? to.y : rect.top - AWAY_MARGIN_PX,
      }
      relayPair(root, 'move', away)
      if (--frames > 0) m.away = requestAnimationFrame(step)
    }
    m.away = requestAnimationFrame(step)
  }
  if (m.active) clearActive(root, m)
}

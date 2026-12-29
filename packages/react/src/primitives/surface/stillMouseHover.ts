// Still-mouse hover — the native route's rig, which also makes Chrome look again
// at what a mouse that does not move is over when a card moves there.
//
// The law: the button the user sees under the mouse is the one that is hovered,
// whichever of them moved. Chrome hit-tests a still mouse after a scroll or a
// layout, anywhere in the document. The rig moves the host with a transform, which
// causes neither. So a pose that moves over, under or off the mouse also changes
// the host's `bottom`. Chrome lays the host out again, keeps its content's layout,
// and gives the content trusted boundary events in the next frame. Parking puts the
// style back.
//
// The `bottom` moves nothing, because the host has a `top` and a `height`, and
// `place-self: normal` stands beside it. Page CSS that itself moves the host with
// `place-self` loses that offset meanwhile. Without the guard, page CSS that gave the host
// `align-self: center` moved it by 288 px in a 700 px window. A bottom margin needs
// no such guard, but cost a 1,000-element card 1 ms a frame, against 0.3 ms or less
// (Chrome 159, 2026-12-28).
//
// The fault: a flat card that an animation moved under a still mouse kept no
// hover until the next mouse move, while a tilted one had it at once (Chrome
// 159, 2026-12-28).
//
// When the relay takes over a hovered card, it takes the hover too. Chrome's own
// leave reaches the parked content up to a frame later, and is kept from it.
// Content that bends while hovered heard that leave after the relay's enter,
// went flat, rode again and was entered again: the studio's Fisheye lens opened
// and shut about 2.6 times a second under a still mouse. Before this module laid
// the host out, the leave came with the next mouse move and shut the lens once
// (Chrome 159, 2026-12-29).
//
// Ownership: core's rig writes the pose and the twins. This module decides when
// a pose can have changed what is under the mouse. Both bindings ride through it.

import {
  clearPointerState,
  createNativePointerRig,
  hasRelayedHover,
  lastPointerPlace,
  onPressLost,
  seedHoverFromPage,
  type SurfacePose,
  type SurfaceRideStyle,
} from '@munari/core'

export interface HoveringRig {
  /** Wears the pose. Safe to call every frame: a pose that did not move causes no layout. */
  readonly ride: (style: SurfaceRideStyle, pose: SurfacePose) => void
  /** Ends the ride. With `toRelay`, the caller re-arms the relay next, and the relay keeps the hover the browser began. */
  readonly park: (toRelay?: boolean) => void
  readonly riding: () => boolean
}

type Quad = ArrayLike<number>

/** Is the resting mouse inside the convex quad, given as x, y pairs in order around it? A held button or a finger hovers nothing. */
function isUnderRestingMouse(quad: Quad): boolean {
  const place = lastPointerPlace()
  if (!place || place.sample.pointerType === 'touch' || place.sample.buttons !== 0) return false
  let side = 0
  for (let i = 0; i < 8; i += 2) {
    const ax = quad[i] ?? 0
    const ay = quad[i + 1] ?? 0
    const bx = quad[(i + 2) % 8] ?? 0
    const by = quad[(i + 3) % 8] ?? 0
    const turn = Math.sign((bx - ax) * (place.y - ay) - (by - ay) * (place.x - ax))
    if (turn !== 0 && side !== 0 && turn !== side) return false
    side ||= turn
  }
  return side !== 0
}

/** Runs `restore` now, or at the end of a press, because a layout during one would start a hover. */
function onceReleased(restore: () => void) {
  const isPressed = (lastPointerPlace()?.sample.buttons ?? 0) !== 0
  if (!isPressed) {
    restore()
    return
  }
  const listening = new AbortController()
  const options = { capture: true, signal: listening.signal }
  const end = () => {
    listening.abort()
    stopLost()
    restore()
  }
  window.addEventListener('pointerup', end, options)
  window.addEventListener('pointercancel', end, options)
  const stopLost = onPressLost(end)
}

/** Keeps the browser's own leave from content in `host`, until the browser finds the mouse over something else. */
function withholdBrowserLeave(host: HTMLElement): AbortController {
  const withholding = new AbortController()
  const options = { capture: true, signal: withholding.signal }
  const isOnHost = ({ target }: Event) => target instanceof Node && host.contains(target)
  const onLeave = (event: Event) => {
    if (event.isTrusted && isOnHost(event)) event.stopImmediatePropagation()
  }
  for (const type of ['pointerout', 'pointerleave', 'mouseout', 'mouseleave']) document.addEventListener(type, onLeave, options)
  // The last boundary event of a crossing.
  document.addEventListener('mouseover', (event) => {
    if (event.isTrusted && !isOnHost(event)) withholding.abort()
  }, options)
  return withholding
}

let layouts = 0

export function createHoveringRig(host: HTMLElement, root: HTMLElement, canvas: HTMLElement): HoveringRig {
  const rig = createNativePointerRig(host, root, canvas)
  /** Where the host stands on the page: the client points of its last pose, and empty while it is parked. */
  let stoodAt: number[] = []
  /** The host's own style, while one from here stands in its place. */
  let own: { readonly bottom: string; readonly placeSelf: string } | null = null
  let withholding: AbortController | null = null

  /** Gives the relay the hover the browser began on the content. The relay ends it if it does not find the mouse there. */
  const handHoverToRelay = () => {
    if (!seedHoverFromPage(root)) return
    const { signal } = (withholding = withholdBrowserLeave(host))
    queueMicrotask(() => {
      if (!signal.aborted && !hasRelayedHover(root)) clearPointerState(root)
    })
  }

  /** Writes a new `bottom` each time, so two in one frame cannot cancel out. */
  const causeLayout = () => {
    own ??= { bottom: host.style.bottom, placeSelf: host.style.placeSelf }
    host.style.placeSelf = 'normal'
    host.style.bottom = `${++layouts % 1000}px`
  }
  const putBack = () => {
    if (own) Object.assign(host.style, own)
    own = null
  }

  return {
    riding: rig.riding,
    ride(style, { quad }) {
      withholding?.abort()
      rig.ride(style)
      // The transform is no guide: an element that moves with the host inside it leaves it unchanged.
      if (stoodAt.length > 0 && stoodAt.every((value, i) => value === quad[i])) return
      if (isUnderRestingMouse(quad) || isUnderRestingMouse(stoodAt)) causeLayout()
      stoodAt = Array.from(quad)
    },
    park(toRelay = false) {
      if (!rig.riding()) return
      rig.park()
      if (isUnderRestingMouse(stoodAt)) {
        if (toRelay) handHoverToRelay()
        causeLayout()
        // Lays the host out now, so that putting its style back is a change Chrome sees.
        host.getBoundingClientRect()
      }
      stoodAt = []
      if (own) onceReleased(putBack)
    },
  }
}

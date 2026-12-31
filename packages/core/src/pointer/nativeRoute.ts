// The native route — the parked host lifted over the renderer canvas,
// wearing the presented pose, so the browser hit-tests the real child itself.
//
// The rig, in full: the host stands at its block's origin (an engine may
// rest it elsewhere), takes a z-index above the renderer canvas and wears
// the pose as a `matrix3d` from the box's corner, inside the pad (parking.ts); the drawn
// child goes `visibility: visible` and is otherwise untouched — identity
// transform, its own layout box. The host keeps `pointer-events: none`
// while the child keeps `auto`. What comes back is a trusted click, a real
// `:hover` that self-paints into the capture, `:focus-visible`, and the
// browser's own caret and selection. A synthetic dispatch gives none of them;
// the relay places its caret and selection itself (decisions.md #141).
//
// The host's own pixels stay hidden throughout, and the rig does not write
// that: only the engine knows which CSS property hides a host without
// killing its capture, and `DomTextureSource.setHostPainted` is where that
// lives. A source is born hidden, so a rig that never mentions visibility
// can also never leave it wrong on park.
//
// The law this rig does own, measured 2026-09-02 on Chrome 151 (platform.md
// #21): the POSE GOES ON THE HOST, never the child. A transform restyle on
// the drawn child costs one paint per restyle — a paint every frame the
// pose moves — while transform restyles on the host are paint-free after
// the first, and the capture and its replay scale never notice them.
//
// The same run measured the fault the whole shape answers: native
// hit-testing is CLIPPED to the host's box — the TRANSFORMED box. A host
// wearing the full pose therefore clips to exactly the projected quad
// (0.25px at a perspective edge), with the CSS box, and so the capture
// density, never changing size. Ink outside a mis-sized box is simply not
// hittable — no error, no warning, and the content still looks right because
// the pixels come from the texture — which is why the box is never grown and
// the pose is never split between host and child.
//
// Ownership: this module owns the DOM rig and the twins the browser's own
// events drive. It never decides whether to ride — `pointerRoute.ts` does —
// and it computes no geometry of its own: the matrix arrives from
// `surfacePose.ts` already resolved.

import { openHost } from '../paint/parkAway'
import { notePointerModality } from './forwardEvents'
import { onPressLost } from './lostPress'
import { lastPointerPlace } from './pointerMirror'
import { createPressLook } from './pressLook'
import { isRelayed } from './relay'
import { stopPickerStands } from './selectPicker'
import { chainTwin, HOVER_ATTR } from './twins'

/**
 * Every inline property the rig writes while the native route owns input,
 * as data. Nothing here is optional and nothing is conditional: a rig that
 * writes a different set on some path is a rig whose park cannot restore it.
 */
export interface SurfaceRideStyle {
  readonly hostZIndex: string
  readonly hostTransform: string
  readonly rootVisibility: string
}

/** What the rig found before it rode, so park puts back exactly that. */
interface RideRestore {
  shutHost: () => void
  hostZIndex: string
  hostTransform: string
  rootVisibility: string
}

export interface NativePointerRig {
  /** Wear the pose. Safe to call every frame; the first call captures. */
  ride: (style: SurfaceRideStyle) => void
  /** Put every written property back and drop everything the rig stamped. */
  park: () => void
  /** True while the rig is riding. */
  riding: () => boolean
}

const TAP_MOUSE_EVENTS = ['mousedown', 'mouseup', 'click'] as const

/** Is `event` a click that no pointer made, such as a key's, or that another pointer made? */
function isOtherClick(event: Event, press: PointerEvent): boolean {
  if (event.type !== 'click' || !('detail' in event)) return false
  return event.detail === 0 || ('pointerId' in event && event.pointerId !== press.pointerId)
}

/**
 * Keeps the rest of a tap from the page when the content it pressed has left.
 * Chrome aims a tap's mouse events and its click at what stands under the finger
 * when they come. A Close button that removed its card at `pointerdown` or at
 * `pointerup` therefore clicked the card behind it, as it would on a plain page. The
 * relay clicks nothing there (Chrome 159, 2026-12-31).
 */
function keepTapInside(host: HTMLElement, press: PointerEvent): void {
  const view = host.ownerDocument.defaultView
  if (!view) return
  const listening = new AbortController()
  const options = { capture: true, signal: listening.signal }
  const stopWhenGone = (event: Event) => {
    if (!event.isTrusted || isOtherClick(event, press)) return
    if (event.type === 'click') listening.abort()
    if (host.isConnected) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  for (const type of TAP_MOUSE_EVENTS) view.addEventListener(type, stopWhenGone, options)
  view.addEventListener('pointerdown', (next) => {
    if (next !== press) listening.abort()
  }, options)
  view.addEventListener('pointercancel', (end) => {
    if (end.pointerId === press.pointerId) listening.abort()
  }, options)
}

/** The style patch for one frame of riding. */
export function nativeRideStyle(matrix3d: string, zIndex: number): SurfaceRideStyle {
  return {
    hostZIndex: String(zIndex),
    hostTransform: matrix3d,
    rootVisibility: 'visible',
  }
}

/**
 * One stacking step above everything between `el` and the document.
 *
 * The parked host is a `position: fixed` element docked beside its page slot.
 * Unless an ancestor of the dock makes a stacking context, it competes in the
 * root stacking context; the renderer canvas competes inside whatever
 * ancestor established one for it. Taking the tallest explicit z-index on the
 * chain is what makes the two comparable. The limit is real
 * and worth knowing: page chrome that sits above the renderer canvas with a
 * TALLER z-index than anything on that chain keeps its hits inside the
 * projected quad, and the pointer never reaches the content there.
 *
 * `tallest` carries the walk between elements that share ancestors, so each
 * ancestor's style is read once. Pass the same map only while nothing on the
 * page can change, such as within one frame's reads.
 */
export function zIndexAbove(el: Element, tallest = new Map<Element, number>()): number {
  const doc = el.ownerDocument
  const view = doc.defaultView
  if (!view) return 1
  const chain: Element[] = []
  let highest = 0
  for (let node: Element | null = el; node && node !== doc.documentElement; node = node.parentElement) {
    const known = tallest.get(node)
    if (known !== undefined) {
      highest = known
      break
    }
    chain.push(node)
  }
  for (const node of chain.reverse()) {
    const parsed = Number.parseInt(view.getComputedStyle(node).zIndex, 10)
    if (Number.isFinite(parsed) && parsed > highest) highest = parsed
    tallest.set(node, highest)
  }
  return highest + 1
}

// Block px on each side of the hit probe's centre; it outlasts a block that scales it down.
const COVER_PROBE_HALF = 4

/**
 * Whether the renderer canvas, not the lifted host, takes the browser's hit
 * at the centre of the presented quad. Read once per lift, after the ride is
 * written; `space` maps the block the host is fixed to onto the client.
 *
 * `zIndexAbove` cannot lift the host out of a stacking context that an
 * ancestor of its dock makes, such as a `position: fixed` slot wrapper. When
 * that context paints below a renderer canvas that takes pointer events, the
 * canvas wins every hit inside the quad and the content hears nothing.
 * Measured 5 Dec 2026 on m2, Chrome 159: a three.js Surface in a fixed slot
 * under a `pointerMode="scene"` canvas rode, and trusted clicks reached
 * neither the button nor the relay.
 *
 * The read hit-tests a transparent probe docked beside the host at its
 * z-index, so it stands in the same stacking context. The content's own
 * `pointer-events` cannot change the answer, and the probe sits outside the
 * subtree the capture observes. Page chrome over the point reads as not
 * covered, the limit `zIndexAbove` already has.
 */
export function rendererCoversHost(host: HTMLElement, space: DOMMatrix, zIndex: number, renderer: Element): boolean {
  const doc = host.ownerDocument
  const view = doc.defaultView
  const dock = host.parentElement
  if (!view || !dock) return false
  const quad = host.getBoundingClientRect()
  const x = (Math.max(quad.left, 0) + Math.min(quad.right, view.innerWidth)) / 2
  const y = (Math.max(quad.top, 0) + Math.min(quad.bottom, view.innerHeight)) / 2
  const at = space.inverse().transformPoint({ x, y })
  const probe = doc.createElement('div')
  probe.style.cssText =
    `all:initial;position:fixed;display:block;left:${at.x - COVER_PROBE_HALF}px;top:${at.y - COVER_PROBE_HALF}px;` +
    `width:${COVER_PROBE_HALF * 2}px;height:${COVER_PROBE_HALF * 2}px;z-index:${zIndex};opacity:0;pointer-events:auto;`
  dock.insertBefore(probe, host)
  const hit = doc.elementFromPoint(x, y)
  probe.remove()
  return hit === renderer
}

/**
 * Build the rig for one source's parked host and drawn root.
 *
 * `cursorTarget` is the renderer canvas. The rig CLEARS its cursor when the
 * ride begins — a mirrored cursor the relay left there would otherwise stand
 * beside whatever the browser shows — and then leaves the cursor to the
 * browser: while the rig rides, the hit target is the real child, and the
 * cursor the user sees comes from the browser's own hit chain, not from
 * anything written on a canvas underneath it. Chrome applies an unpainted
 * canvas child's `cursor`; `probe:native-cursor` measures it (decisions.md #39).
 */
export function createNativePointerRig(
  host: HTMLElement,
  root: HTMLElement,
  cursorTarget: HTMLElement,
): NativePointerRig {
  let restore: RideRestore | null = null
  let allowPickerStands: (() => void) | null = null
  let written: SurfaceRideStyle | null = null
  const markHover = chainTwin(root, HOVER_ATTR)
  const look = createPressLook(root)
  let hovered: Element | null = null
  let pressedBy: number | null = null

  const setHover = (next: Element | null) => {
    markHover(next)
    hovered = next
  }
  const endPress = () => {
    pressedBy = null
    look.end()
  }

  // Every handler refuses a relayed event. The two routes are exclusive, so
  // one should never see the other's dispatch — but the pointer gate's own
  // clones are relayed too, and a rig that stamped from those would hold a
  // hover the browser has already dropped.
  const onOver = (e: Event) => {
    if (isRelayed(e)) return
    const target = e.target
    if (!(target instanceof Element)) return
    setHover(target)
  }

  // Chrome moves `:hover` after a layout change without dispatching
  // pointerover or pointerout, as when a lift slides content under a resting
  // pointer. Each ride reconciles the twin with the browser's hover chain.
  const syncHover = () => {
    const rootHovered = root.matches(':hover')
    const agrees = rootHovered === (hovered !== null) && (hovered === null || hovered.matches(':hover'))
    if (agrees) return
    let deepest: Element | null = rootHovered ? root : null
    for (let child = deepest?.firstElementChild ?? null; child; ) {
      if (child.matches(':hover')) {
        deepest = child
        child = child.firstElementChild
      } else child = child.nextElementSibling
    }
    setHover(deepest)
  }

  const onOut = (e: Event) => {
    if (isRelayed(e)) return
    // A move between descendants fires out-then-over. Clearing on the out
    // would drop the shared ancestors' twins for one style recalc, which is
    // long enough for a CSS transition on a card to restart mid-hover.
    const related = e instanceof PointerEvent ? e.relatedTarget : null
    if (related instanceof Node && root.contains(related)) return
    setHover(null)
  }

  const onDown = (e: PointerEvent) => {
    if (isRelayed(e)) return
    const target = e.target
    if (!(target instanceof Element)) return
    notePointerModality()
    pressedBy = e.pointerId
    look.begin(target, e.pointerType === 'touch')
  }

  // At capture, because the content may stop the press before it reaches the root.
  const onTouch = (e: PointerEvent) => {
    if (!isRelayed(e) && e.pointerType === 'touch') keepTapInside(host, e)
  }

  const onRelease = (e: PointerEvent) => {
    if (isRelayed(e)) return
    if (pressedBy !== e.pointerId) return
    // The browser clicks a finger that landed during a scroll only when it was a tap.
    const awaitsClick = e.pointerType === 'touch' && lastPointerPlace()?.touchedDuringScroll === true
    if (e.type === 'pointercancel' || awaitsClick) return endPress()
    pressedBy = null
    look.release()
  }

  // A tap's target turns `:active` with the click, also when the tap landed before
  // the ride began.
  const onClick = (e: PointerEvent) => {
    const target = e.target
    if (isRelayed(e) || !(target instanceof Element) || !target.matches(':active')) return
    look.tap(target)
  }

  const listen = () => {
    const doc = root.ownerDocument
    const listening = new AbortController()
    const { signal } = listening
    root.addEventListener('pointerover', onOver, { signal })
    root.addEventListener('pointerout', onOut, { signal })
    root.addEventListener('pointerdown', onTouch, { capture: true, signal })
    root.addEventListener('pointerdown', onDown, { signal })
    root.addEventListener('click', onClick, { capture: true, signal })
    // The release is heard at the document because `:active` ends wherever
    // the button comes up — a press that drags off the content and lifts
    // over the page never fires pointerup on the root at all.
    doc.addEventListener('pointerup', onRelease, { capture: true, signal })
    doc.addEventListener('pointercancel', onRelease, { capture: true, signal })
    // Chrome drops `:active` on a tab switch and sends no pointercancel, and the
    // twin outlived it (Chrome 159, 2026-12-23).
    const stopLost = onPressLost(endPress, doc)
    return () => {
      listening.abort()
      stopLost()
    }
  }
  let stopListening: (() => void) | null = null

  return {
    riding: () => restore !== null,
    ride: (style) => {
      if (!restore) {
        allowPickerStands = stopPickerStands(host)
        restore = {
          shutHost: openHost(host),
          hostZIndex: host.style.zIndex,
          hostTransform: host.style.transform,
          rootVisibility: root.style.visibility,
        }
        stopListening = listen()
        cursorTarget.style.cursor = ''
      }
      // Written only where the value actually moved. A Surface at rest holds
      // one pose for as long as nobody touches it, and a style write that
      // sets a property to what it already says still invalidates style on
      // the parked subtree — a recalc, per frame, on content nothing changed.
      const last = written
      if (!last || last.hostZIndex !== style.hostZIndex)
        host.style.zIndex = style.hostZIndex
      if (!last || last.hostTransform !== style.hostTransform)
        host.style.transform = style.hostTransform
      if (!last || last.rootVisibility !== style.rootVisibility)
        root.style.visibility = style.rootVisibility
      written = style
      syncHover()
    },
    park: () => {
      if (!restore) return
      // Twins first, styles second. Clearing the hover chain is a style
      // change on the content, and the content is still standing where the
      // user last saw it — dropping the transform first would move it, then
      // unhover it, and the capture would carry one frame of the panel back
      // at rest still wearing its hover.
      setHover(null)
      endPress()
      stopListening?.()
      restore.shutHost()
      host.style.zIndex = restore.hostZIndex
      host.style.transform = restore.hostTransform
      root.style.visibility = restore.rootVisibility
      restore = null
      written = null
      allowPickerStands?.()
    },
  }
}

// Lazy WebGPU pointer gate — press claims and hover bridging for Surface DOM
// copies. Core's `trackWheel` sends a wheel to the Surface hovered here.
// `gpuSurfaceHit.ts` finds the Surface.
//
// The law: only loads once WebGPU initialization begins (`import('./gpuEngine')`),
// keeping the `@munari/core` pointer forwarder out of initial SSR/fallback and
// eager surface bundles.
//
// Ownership: `@petepetrash/munari/gpu`.

import {
  bridgeHover,
  clearPointerState,
  forwardPointer,
  hasMirroredHover,
  isRelayed,
  lastPointerPlace,
  onPressLost,
  pointerSampleOf,
  relay,
  releasedSample,
  seedActiveFromPage,
  seedHoverFromPage,
  trackDrag,
  trackFocusModality,
  trackPointerPlace,
  trackWheel,
  type ForwardPointerSample,
  type PointerPlace,
} from '@munari/core'
import type { RayHit } from './math'
import { hostInternals, type GpuHost, type RegisteredSurface } from './host'
import { hearPageTouches, pressWithTouchAllowance } from '../primitives/surface/surfaceTouchAction'
import { createGpuTouchHolds } from './gpuTouchHolds'
import { createGpuNativeRouteManager } from './gpuNativeRoute'
import { cursorForHit, drawnCentreOf, hasContentHitMask, moveHeldPlace, raycastSurfaces, type HeldPlace, type SurfaceHitResult } from './gpuSurfaceHit'

interface Claim {
  readonly surface: RegisteredSurface
  readonly viewOwner?: object | null
  readonly down: ForwardPointerSample
  readonly place: HeldPlace
  /** The element that heard the `pointerdown`. */
  pressed: Element | null
}

export interface GpuPointerGateHandle {
  readonly dispose: () => void
  readonly syncHover: () => void
}

export function enterCaptureHover(liveNode: HTMLElement): void {
  seedHoverFromPage(liveNode)
  seedActiveFromPage(liveNode)
}

export function clearCaptureHover(liveNode: HTMLElement): void {
  clearPointerState(liveNode)
}

export function leaveCaptureToPage(
  liveNode: HTMLElement,
  pageNode: HTMLElement,
  reparentToPage: () => void,
): void {
  clearPointerState(liveNode)
  reparentToPage()
  const place = lastPointerPlace()
  if (place && place.sample.buttons === 0) bridgeHover(pageNode, place.x, place.y)
}

// A touch has no hover, so nothing moves the pointer off a Surface between
// two taps. A canvas left armed after a tap on a relay Surface took every
// later tap over the whole canvas: a control beneath it never saw pointerdown
// or click (2 of 2 taps lost, Chrome 159, 2026-12-05). Only a pointer that can
// hover arms the canvas between presses; a press holds it through its claim.
const canHover = (sample: { readonly pointerType: string }): boolean => sample.pointerType !== 'touch'

// A `<select>` of the surface can stand in front of the canvas, over the place
// it is drawn (selectUnderMouse.ts). That point still counts as the canvas's.
function canvasIsTopmostAt(canvas: HTMLCanvasElement, surface: RegisteredSurface, x: number, y: number): boolean {
  const prev = canvas.style.pointerEvents
  canvas.style.pointerEvents = 'auto'
  const top = document.elementFromPoint(x, y)
  canvas.style.pointerEvents = prev
  return top instanceof Node && (canvas.contains(top) || hostTakes(surface, top))
}

const hostTakes = (surface: RegisteredSurface, target: EventTarget | null): boolean =>
  target instanceof Node && surface.sourceHost()?.contains(target) === true

export function installPointerGate(
  host: GpuHost,
  canvas: HTMLCanvasElement,
  pointerMode: 'scene' | 'surfaces',
): GpuPointerGateHandle {
  const stopDrag = trackDrag()
  const stopWheel = trackWheel()
  const stopFocus = trackFocusModality((element, sourceHost) => drawnCentreOf(host, element, sourceHost))
  const stopPlace = trackPointerPlace()
  const touches = createGpuTouchHolds(host, canvas, (surface) => nativeRoutes.relays(surface))
  const stopPageTouches = pointerMode === 'surfaces' ? hearPageTouches(canvas) : null

  const claims = new Map<number, Claim>()
  let hovered: RegisteredSurface | null = null
  let lastHover: { readonly surface: RegisteredSurface; readonly u: number; readonly v: number } | null = null
  // The Surface that relays because the page covers its lifted host at the pointer, until the pointer leaves it.
  let underPage: RegisteredSurface | null = null
  let suppressedClick: { readonly x: number; readonly y: number; readonly until: number } | null = null

  const setSolid = (solid: boolean) => {
    if (pointerMode === 'scene') return
    canvas.style.pointerEvents = solid ? 'auto' : 'none'
    if (!solid) canvas.style.cursor = ''
  }
  setSolid(false)

  const deliverSample = (
    surface: RegisteredSurface,
    u: number,
    v: number,
    kind: 'down' | 'up' | 'move' | 'cancel',
    sample: ForwardPointerSample,
    delivery?: 'held' | 'outside',
  ) => {
    const el = surface.element()
    return el ? forwardPointer(el, u, v, kind, sample, delivery) : null
  }

  const clearOtherSeededHovers = (keepSurface: RegisteredSurface | null) => {
    const internal = hostInternals.get(host)
    if (!internal) return
    for (const surface of internal.surfaces.values()) {
      if (surface === keepSurface || !surface.hears() || !nativeRoutes.relays(surface)) continue
      const el = surface.element()
      if (el && el !== keepSurface?.element() && hasMirroredHover(el)) clearPointerState(el)
    }
  }

  const clearHoveredSurface = () => {
    if (hovered) {
      const prevEl = hovered.element()
      if (prevEl) clearPointerState(prevEl)
      hovered = null
    }
    lastHover = null
    setSolid(false)
  }

  const cancelRelayedPress = (surface: RegisteredSurface, sample: ForwardPointerSample) => {
    const el = surface.element()
    if (!el) return
    forwardPointer(el, 0, 0, 'cancel', sample)
    clearPointerState(el)
  }

  const stillPressed = (claim: Claim) => {
    const { surface } = claim
    const current = surface.viewOwner?.()
    return current === undefined || (current !== null && current === claim.viewOwner && surface.pointerEvents() !== 'none')
  }

  const cancelClaim = ({ down, surface }: Claim) => {
    claims.delete(down.pointerId)
    touches.of(surface)?.release(down.pointerId)
    cancelRelayedPress(surface, releasedSample(down))
    if (hovered === surface) clearHoveredSurface()
  }

  const cancelClaims = () => {
    if (claims.size === 0) return
    // A handler of the cancel can blur the window again, so the claims go first.
    const lost = [...claims.values()]
    for (const [pointerId, { surface }] of claims) touches.of(surface)?.release(pointerId)
    claims.clear()
    for (const { surface, down } of lost) cancelRelayedPress(surface, releasedSample(down))
    clearHoveredSurface()
  }

  // A canvas ends inside React's commit, when React's handlers hear no event, so the content hears the cancel just
  // after it. By then the content is back on the page, and that return has cleared its twins.
  const cancelClaimsAfterCommit = () => {
    const lost = [...claims.values()]
    claims.clear()
    queueMicrotask(() => {
      for (const { pressed, down } of lost) {
        if (pressed) relay(pressed, new PointerEvent('pointercancel', { ...releasedSample(down), bubbles: true }))
      }
    })
  }

  const nativeRoutes = createGpuNativeRouteManager(host, canvas, {
    closeRelay(surface) {
      const el = surface.element()
      // A sibling leaving the draw must not clear the active press of the
      // shared DOM root. The browser can flush a pending clear before up.
      const held = [...claims.values()].some(claim => claim.viewOwner && claim.surface.element() === el && stillPressed(claim))
      if (held && surface.viewMapping) return
      for (const [pointerId, claimed] of claims) {
        if (claimed.surface !== surface) continue
        claims.delete(pointerId)
        touches.of(surface)?.release(pointerId)
      }
      if (hovered === surface) {
        hovered = null
        lastHover = null
        setSolid(false)
      }
      if (el && !held && hovered?.element() !== el) clearPointerState(el)
    },
    rearmRelay(surface) {
      const place = lastPointerPlace()
      const el = surface.element()
      if (!place || place.sample.buttons !== 0 || !canHover(place.sample) || !el) return
      const hitResult = raycastSurfaces(host, place.x, place.y)
      if (hitResult?.surface !== surface || !canvasIsTopmostAt(canvas, surface, place.x, place.y)) return
      setSolid(true)
      hovered = surface
      lastHover = { surface, u: hitResult.hit.u, v: hitResult.hit.v }
      deliverSample(surface, hitResult.hit.u, hitResult.hit.v, 'move', releasedSample(place.sample))
      canvas.style.cursor = cursorForHit(hitResult)
    },
    bridgePage(surface) {
      const pageNode = surface.pageEl()
      const place = lastPointerPlace()
      if (pageNode && place && place.sample.buttons === 0) bridgeHover(pageNode, place.x, place.y)
    },
  }, pointerMode === 'surfaces')
  const hitAtPointer = (x: number, y: number) => {
    const result = raycastSurfaces(host, x, y)
    if (claims.size === 0 && result?.surface !== underPage) underPage = null
    return result
  }
  const relayUnderPage = (surface: RegisteredSurface, x: number, y: number, sample: { readonly pointerType: string }): boolean => {
    if (!nativeRoutes.relayUnderPage(surface, x, y)) return false
    if (canHover(sample)) underPage = surface
    return true
  }
  const relayHit = (x: number, y: number) => {
    const result = raycastSurfaces(host, x, y)
    return result && nativeRoutes.relays(result.surface) ? result : null
  }

  const isSameHoverHit = (topmostHit: SurfaceHitResult | null): boolean =>
    Boolean(
      topmostHit &&
        hovered === topmostHit.surface &&
        lastHover &&
        Math.abs(lastHover.u - topmostHit.hit.u) < 1e-4 &&
        Math.abs(lastHover.v - topmostHit.hit.v) < 1e-4,
    )

  const applyHoverHit = (
    topmostHit: SurfaceHitResult | null,
    sample: ForwardPointerSample,
    force: boolean,
  ) => {
    // A held button with no claimed press on the canvas belongs to the page or another
    // listener: leave canvas pointer-events transparent and avoid poisoning `lastHover`.
    if (sample.buttons !== 0) {
      clearHoveredSurface()
      clearOtherSeededHovers(topmostHit?.surface ?? null)
      return
    }
    if (!force && ((!topmostHit && !hovered) || isSameHoverHit(topmostHit))) {
      if (!topmostHit) clearOtherSeededHovers(null)
      return
    }
    if (hovered && hovered !== topmostHit?.surface) clearHoveredSurface()
    clearOtherSeededHovers(topmostHit?.surface ?? null)
    if (topmostHit) {
      setSolid(canHover(sample))
      hovered = topmostHit.surface
      lastHover = { surface: topmostHit.surface, u: topmostHit.hit.u, v: topmostHit.hit.v }
      deliverSample(topmostHit.surface, topmostHit.hit.u, topmostHit.hit.v, 'move', sample)
      canvas.style.cursor = cursorForHit(topmostHit)
    } else {
      lastHover = null
      setSolid(false)
    }
  }

  // A control that stands under the mouse takes the user's events, and the canvas
  // gets untrusted copies of them (selectUnderMouse.ts).
  const isUsers = (e: Event) => e.isTrusted || (e.target === canvas && !isRelayed(e))

  const onMove = (e: PointerEvent) => {
    if (!isUsers(e)) return
    const claimed = claims.get(e.pointerId)
    const relayedUnderPage = underPage
    const pointed = hitAtPointer(e.clientX, e.clientY)
    const hasLeftUnderPage = relayedUnderPage !== null && underPage === null
    if (hasLeftUnderPage) syncHover()
    const mayHover = !claimed && e.buttons === 0 && canHover(e)
    if (pointed && mayHover && !hostTakes(pointed.surface, e.target)) relayUnderPage(pointed.surface, e.clientX, e.clientY, e)
    const hitResult = pointed && nativeRoutes.relays(pointed.surface) ? pointed : null
    if (claimed) {
      setSolid(true)
      const { surface, place } = claimed
      if (!stillPressed(claimed) || !moveHeldPlace(host, surface, place, e.clientX, e.clientY)) return cancelClaim(claimed)
      deliverSample(surface, place.u, place.v, 'move', pointerSampleOf(e), surface.viewMapping ? 'held' : undefined)
      if (hitResult?.surface === surface) canvas.style.cursor = cursorForHit(hitResult)
      e.preventDefault()
      e.stopImmediatePropagation()
      return
    }
    const topmostHit = hitResult && canvasIsTopmostAt(canvas, hitResult.surface, e.clientX, e.clientY) ? hitResult : null
    applyHoverHit(topmostHit, pointerSampleOf(e), true)
  }

  const syncHover = () => {
    for (const claim of claims.values()) if (!stillPressed(claim)) cancelClaim(claim)
    let sampledPlace: PointerPlace | null = null
    let sampledHit: SurfaceHitResult | null = null
    let canShareHit: boolean | undefined
    let routeChanged = false
    const takesPointer = (surface: RegisteredSurface, hit: SurfaceHitResult | null) =>
      !hit || (hit.surface === surface && surface !== underPage)
    nativeRoutes.stepAll({
      isUnobstructed(surface) {
        for (const claimed of claims.values()) if (claimed.surface === surface) return false
        const place = lastPointerPlace()
        if (!place) return true
        if (sampledPlace === place) return takesPointer(surface, sampledHit)
        const hit = hitAtPointer(place.x, place.y)
        canShareHit ??= !hasContentHitMask(host)
        if (canShareHit) {
          sampledPlace = place
          sampledHit = hit
        }
        return takesPointer(surface, hit)
      },
      invalidateHit() {
        routeChanged = true
        sampledPlace = null
        canShareHit = undefined
      },
    })
    if (claims.size > 0) return
    const place = lastPointerPlace()
    if (!place) return
    const rect = canvas.getBoundingClientRect()
    if (place.x < rect.left || place.x > rect.right || place.y < rect.top || place.y > rect.bottom) {
      applyHoverHit(null, place.sample, false)
      return
    }
    const mayHover = place.sample.buttons === 0 && canHover(place.sample)
    if (routeChanged && mayHover) {
      const pointed = hitAtPointer(place.x, place.y)
      if (pointed) relayUnderPage(pointed.surface, place.x, place.y, place.sample)
    }
    const hitResult = relayHit(place.x, place.y)
    const topmostHit = hitResult && canvasIsTopmostAt(canvas, hitResult.surface, place.x, place.y) ? hitResult : null
    applyHoverHit(topmostHit, place.sample, false)
  }

  const pressContent = (e: PointerEvent, claim: Claim, hit: RayHit): Element | null => {
    const press = () => deliverSample(claim.surface, hit.u, hit.v, 'down', claim.down)?.target ?? null
    const el = claim.surface.element()
    // A pen is direct manipulation too, and touch-action governs it.
    if (!el || e.pointerType === 'mouse') return press()
    const { result: pressed, allowed } = pressWithTouchAllowance(el, press)
    const stillClaimed = claims.get(e.pointerId) === claim
    if (pressed && stillClaimed) touches.of(claim.surface)?.press(e.pointerId, allowed, e.clientX, e.clientY)
    return pressed
  }

  const onDown = (e: PointerEvent) => {
    if (!isUsers(e)) return
    const hitResult = raycastSurfaces(host, e.clientX, e.clientY)
    const isUnderPage = hitResult !== null && !hostTakes(hitResult.surface, e.target) &&
      relayUnderPage(hitResult.surface, e.clientX, e.clientY, e)
    const aimedAtCoveredHost = hitResult !== null && nativeRoutes.relayCoveredPress(e.target, hitResult.surface)
    const coveredNativeTarget = isUnderPage || aimedAtCoveredHost
    // A control that stands under the mouse takes the browser's own press (selectUnderMouse.ts).
    const isOnStandingControl = hitResult !== null && !coveredNativeTarget && hostTakes(hitResult.surface, e.target)
    const hearsRelay = hitResult !== null && !isOnStandingControl && (coveredNativeTarget || (
      nativeRoutes.relays(hitResult.surface) && canvasIsTopmostAt(canvas, hitResult.surface, e.clientX, e.clientY)
    ))
    if (!hearsRelay) {
      // The page keeps a tapped element's :hover until the next press lands
      // elsewhere; a Surface's mirrored hover moves on the same press.
      if (hovered && hovered !== hitResult?.surface) clearHoveredSurface()
      return
    }
    if (coveredNativeTarget && e.target instanceof Element && e.target.hasPointerCapture(e.pointerId)) {
      e.target.releasePointerCapture(e.pointerId)
    }
    const { u, v, triangle } = hitResult.hit
    const claim: Claim = { surface: hitResult.surface, viewOwner: hitResult.surface.viewOwner?.(), down: pointerSampleOf(e), place: { u, v, triangle }, pressed: null }
    claims.set(e.pointerId, claim)
    setSolid(true)
    suppressedClick = { x: e.clientX, y: e.clientY, until: performance.now() + 1000 }
    e.preventDefault()
    e.stopImmediatePropagation()
    hovered = hitResult.surface
    claim.pressed = pressContent(e, claim, hitResult.hit)
    canvas.style.cursor = cursorForHit(hitResult)
  }

  const onUpOrCancel = (e: PointerEvent) => {
    if (!isUsers(e)) return
    const claimed = claims.get(e.pointerId)
    if (!claimed) return
    const { surface, place } = claimed
    claims.delete(e.pointerId)
    touches.of(surface)?.release(e.pointerId)
    const located = stillPressed(claimed) && moveHeldPlace(host, surface, place, e.clientX, e.clientY)
    const isCancel = e.type === 'pointercancel' || !located
    const hitResult = isCancel ? null : relayHit(e.clientX, e.clientY)
    const delivery = place.outside ? 'outside' : surface.viewMapping ? 'held' : undefined
    deliverSample(surface, place.u, place.v, isCancel ? 'cancel' : 'up', pointerSampleOf(e), delivery)
    const isHeldByAnother = [...claims.values()].some((claim) => claim.surface === surface)
    if (hitResult?.surface === surface && !isHeldByAnother) {
      deliverSample(surface, place.u, place.v, 'move', releasedSample(pointerSampleOf(e)))
      setSolid(canHover(e))
      canvas.style.cursor = cursorForHit(hitResult)
    } else if (!isHeldByAnother) {
      hovered = surface
      clearHoveredSurface()
    }
    e.preventDefault()
    e.stopImmediatePropagation()
  }

  const onClick = (e: MouseEvent) => {
    if (!isUsers(e) || !suppressedClick) return
    if (performance.now() > suppressedClick.until) {
      suppressedClick = null
      return
    }
    if (Math.hypot(e.clientX - suppressedClick.x, e.clientY - suppressedClick.y) <= 8) {
      e.preventDefault()
      e.stopImmediatePropagation()
      suppressedClick = null
    }
  }

  // An idle canvas draws no frame to find a Surface that a scroll or the page
  // put under a still mouse. This wheel stays with the page; the next gesture
  // reaches the Surface. Passive, so no scroll waits for it.
  const onWheel = (e: WheelEvent) => {
    if (isUsers(e)) syncHover()
  }

  // Before `onMove`, which drops the hover for a move with a button held and no claimed press.
  const stopLost = onPressLost(cancelClaims, document, canvas)
  document.addEventListener('pointermove', onMove, { capture: true, passive: false })
  document.addEventListener('pointerdown', onDown, { capture: true, passive: false })
  document.addEventListener('pointerup', onUpOrCancel, { capture: true, passive: false })
  document.addEventListener('pointercancel', onUpOrCancel, { capture: true, passive: false })
  document.addEventListener('click', onClick, true)
  document.addEventListener('wheel', onWheel, { capture: true, passive: true })

  return {
    syncHover() {
      touches.sync()
      syncHover()
    },
    dispose() {
      stopLost()
      cancelClaimsAfterCommit()
      nativeRoutes.dispose()
      document.removeEventListener('pointermove', onMove, true)
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('pointerup', onUpOrCancel, true)
      document.removeEventListener('pointercancel', onUpOrCancel, true)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('wheel', onWheel, true)
      stopDrag()
      stopWheel()
      stopFocus()
      stopPlace()
      stopPageTouches?.()
      touches.dispose()
    },
  }
}

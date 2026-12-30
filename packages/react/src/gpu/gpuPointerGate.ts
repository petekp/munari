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
  createPressClicks,
  forwardPointer,
  hasMirroredHover,
  isHitAreaCopy,
  isOnCanvas,
  isRelayed,
  lastPointerPlace,
  onPressLost,
  pointerSampleOf,
  relay,
  releasedSample,
  rendererCanvasOf,
  surfaceCursorAt,
  topmostOverCanvas,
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
import { createTapWait, followLateTap } from '../primitives/tapWait'
import { canHover, createGpuHitArea } from './gpuHitArea'
import { createGpuTouchHolds } from './gpuTouchHolds'
import { createGpuNativeRouteManager } from './gpuNativeRoute'
import { cursorForHit, drawnCentreOf, hasContentHitMask, isSamePlace, moveHeldPlace, raycastSurfaces, type HeldPlace, type HoverPlace, type SurfaceHitResult } from './gpuSurfaceHit'

interface Claim {
  readonly surface: RegisteredSurface
  readonly viewOwner?: object | null
  readonly down: ForwardPointerSample
  readonly place: HeldPlace
  readonly couldTap: ReturnType<typeof followLateTap>
  /** The element that heard the `pointerdown`. */
  pressed: Element | null
}

export interface GpuPointerGateHandle {
  readonly dispose: () => void
  readonly syncHover: () => void
}

// A `<select>` of the surface can stand in front of the canvas, over the place
// it is drawn (selectUnderMouse.ts). That point still counts as the canvas's.
function canvasIsTopmostAt(canvas: HTMLCanvasElement, surface: RegisteredSurface, x: number, y: number): boolean {
  const top = topmostOverCanvas(canvas, x, y)
  return isOnCanvas(canvas, top) || hostTakes(surface, top)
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
  let lastHover: HoverPlace | null = null
  // The Surface that relays because the page covers its lifted host at the pointer, until the pointer leaves it.
  let underPage: RegisteredSurface | null = null
  /** The latest press went to a control that stands under the mouse. */
  let hasStandingPress = false
  const pressClicks = createPressClicks()

  const area = createGpuHitArea(host, canvas, pointerMode, {
    relays: (surface) => nativeRoutes.relays(surface),
    holdsPress: () => claims.size > 0 || tapWait.isWaiting(),
  })
  const { armAt, clear } = area
  // On iOS a tap's click goes nowhere once the canvas that heard its press is clear.
  const tapWait = createTapWait(() => {
    if (claims.size === 0) clear()
  })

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

  const hoverAt = ({ surface, hit: { u, v } }: SurfaceHitResult, sample: ForwardPointerSample) => {
    hovered = surface
    lastHover = { surface, u, v }
    const heard = deliverSample(surface, u, v, 'move', sample)
    canvas.style.cursor = heard ? surfaceCursorAt(heard.target) : ''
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
    clear()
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
    tapWait.stop()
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
        clear()
      }
      if (el && !held && hovered?.element() !== el) clearPointerState(el)
    },
    rearmRelay(surface) {
      const place = lastPointerPlace()
      const el = surface.element()
      if (!place || place.sample.buttons !== 0 || !canHover(place.sample) || !el) return
      const hitResult = raycastSurfaces(host, place.x, place.y)
      if (hitResult?.surface !== surface || !canvasIsTopmostAt(canvas, surface, place.x, place.y)) return
      armAt(place.sample, place.x, place.y)
      hoverAt(hitResult, releasedSample(place.sample))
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

  const applyHoverHit = (
    topmostHit: SurfaceHitResult | null,
    { x, y, sample }: Pick<PointerPlace, 'x' | 'y' | 'sample'>,
    move: PointerEvent | null,
  ) => {
    // A held button with no claimed press on the canvas belongs to the page or another
    // listener: leave canvas pointer-events transparent and avoid poisoning `lastHover`.
    // A press on a control that stands under the mouse keeps the hover that holds it there.
    if (sample.buttons !== 0) {
      if (hasStandingPress) return
      clearHoveredSurface()
      clearOtherSeededHovers(topmostHit?.surface ?? null)
      return
    }
    const isUnchanged = topmostHit ? hovered === topmostHit.surface && isSamePlace(lastHover, topmostHit) : !hovered
    if (!move && isUnchanged) {
      // The Surface under a still pointer can move, turn or bend.
      if (topmostHit) armAt(sample, x, y)
      else clearOtherSeededHovers(null)
      return
    }
    if (hovered && hovered !== topmostHit?.surface) clearHoveredSurface()
    clearOtherSeededHovers(topmostHit?.surface ?? null)
    if (topmostHit) {
      const isInsidePath = move !== null && area.isInsidePath(move.target)
      hoverAt(topmostHit, sample)
      // After the hover, which measures the page, because a new path makes the browser update it first. A handler of
      // the app can have ended the hover.
      if (!isInsidePath && hovered === topmostHit.surface) armAt(sample, x, y)
    } else {
      lastHover = null
      clear()
    }
  }

  // A control that stands under the mouse takes the user's events, and the canvas
  // gets untrusted copies of them (selectUnderMouse.ts). The hit area's copies repeat
  // an event this gate has heard.
  const isUsers = (e: Event) => {
    if (e.isTrusted) return true
    const isOnRenderer = e.target instanceof Element && rendererCanvasOf(e.target) === canvas
    return isOnRenderer && !isRelayed(e) && !isHitAreaCopy(e)
  }

  const moveClaim = (claim: Claim, e: PointerEvent, hitResult: SurfaceHitResult | null) => {
    area.takeWhole()
    const { surface, place, couldTap } = claim
    couldTap?.(e)
    if (!stillPressed(claim) || !moveHeldPlace(host, surface, place, e.clientX, e.clientY)) return cancelClaim(claim)
    deliverSample(surface, place.u, place.v, 'move', pointerSampleOf(e), surface.viewMapping ? 'held' : undefined)
    if (hitResult?.surface === surface) canvas.style.cursor = cursorForHit(hitResult)
    e.preventDefault()
    e.stopImmediatePropagation()
  }

  const onMove = (e: PointerEvent) => {
    if (!isUsers(e)) return
    if (canHover(e)) tapWait.stop()
    const claimed = claims.get(e.pointerId)
    const relayedUnderPage = underPage
    const pointed = hitAtPointer(e.clientX, e.clientY)
    const hasLeftUnderPage = relayedUnderPage !== null && underPage === null
    if (hasLeftUnderPage) syncHover()
    const mayHover = !claimed && e.buttons === 0 && canHover(e)
    if (pointed && mayHover && !hostTakes(pointed.surface, e.target)) relayUnderPage(pointed.surface, e.clientX, e.clientY, e)
    const hitResult = pointed && nativeRoutes.relays(pointed.surface) ? pointed : null
    if (claimed) return moveClaim(claimed, e, hitResult)
    const topmostHit = hitResult && canvasIsTopmostAt(canvas, hitResult.surface, e.clientX, e.clientY) ? hitResult : null
    applyHoverHit(topmostHit, { x: e.clientX, y: e.clientY, sample: pointerSampleOf(e) }, e)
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
    if (!place) return tapWait.isWaiting() ? undefined : clear()
    const rect = canvas.getBoundingClientRect()
    if (place.x < rect.left || place.x > rect.right || place.y < rect.top || place.y > rect.bottom) {
      applyHoverHit(null, place, null)
      return
    }
    const mayHover = place.sample.buttons === 0 && canHover(place.sample)
    if (routeChanged && mayHover) {
      const pointed = hitAtPointer(place.x, place.y)
      if (pointed) relayUnderPage(pointed.surface, place.x, place.y, place.sample)
    }
    const hitResult = relayHit(place.x, place.y)
    const topmostHit = hitResult && canvasIsTopmostAt(canvas, hitResult.surface, place.x, place.y) ? hitResult : null
    applyHoverHit(topmostHit, place, null)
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
    hasStandingPress = isOnStandingControl
    const hearsRelay = hitResult !== null && !isOnStandingControl && (coveredNativeTarget || (
      nativeRoutes.relays(hitResult.surface) && canvasIsTopmostAt(canvas, hitResult.surface, e.clientX, e.clientY)
    ))
    pressClicks.press(e, hearsRelay)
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
    const claim: Claim = {
      surface: hitResult.surface, viewOwner: hitResult.surface.viewOwner?.(), down: pointerSampleOf(e),
      place: { u, v, triangle }, couldTap: followLateTap(e), pressed: null,
    }
    claims.set(e.pointerId, claim)
    area.takeWhole()
    e.preventDefault()
    e.stopImmediatePropagation()
    hovered = hitResult.surface
    claim.pressed = pressContent(e, claim, hitResult.hit)
    canvas.style.cursor = cursorForHit(hitResult)
  }

  const onUpOrCancel = (e: PointerEvent) => {
    if (!isUsers(e)) return
    pressClicks.end(e)
    const claimed = claims.get(e.pointerId)
    if (!claimed) return
    const { surface, place, couldTap } = claimed
    claims.delete(e.pointerId)
    touches.of(surface)?.release(e.pointerId)
    const located = stillPressed(claimed) && moveHeldPlace(host, surface, place, e.clientX, e.clientY)
    const isCancel = e.type === 'pointercancel' || !located
    const hitResult = isCancel ? null : relayHit(e.clientX, e.clientY)
    const delivery = place.outside ? 'outside' : surface.viewMapping ? 'held' : undefined
    deliverSample(surface, place.u, place.v, isCancel ? 'cancel' : 'up', pointerSampleOf(e), delivery)
    const isHeldByAnother = [...claims.values()].some((claim) => claim.surface === surface)
    if (hitResult?.surface === surface && couldTap?.(e)) tapWait.start()
    if (hitResult?.surface === surface && !isHeldByAnother) {
      deliverSample(surface, place.u, place.v, 'move', releasedSample(pointerSampleOf(e)))
      armAt(e, e.clientX, e.clientY)
      canvas.style.cursor = cursorForHit(hitResult)
    } else if (!isHeldByAnother) {
      hovered = surface
      clearHoveredSurface()
    }
    e.preventDefault()
    e.stopImmediatePropagation()
  }

  const onClick = (e: MouseEvent) => {
    tapWait.hearClick(e)
    if (!isUsers(e) || !pressClicks.scenePressOf(e)) return
    e.preventDefault()
    e.stopImmediatePropagation()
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
      tapWait.stop()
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
      area.dispose()
    },
  }
}
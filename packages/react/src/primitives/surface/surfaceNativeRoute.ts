// The route controller — one presenter's half of the pointer-route law
// (decisions.md #39): read the conditions off three's own matrices, apply the
// kernel's verdict to the DOM rig, and run the handoff in the order the law
// states.
//
// The law: the binding OBSERVES, the kernel DECIDES. Nothing here chooses a
// route; it collects `PointerRouteConditions` and hands them to `routeFor`.
// The one judgement that is genuinely the binding's is planarity, because
// only the binding can see the geometry: a `matrix3d` is a planar homography,
// and this library will only claim planarity for a plane it built, nobody
// deformed, and no scene raycast reshapes.
//
// The fault: a claim of planarity that is wrong does not fail loudly. The
// content still draws from the texture, so the panel looks right; only the
// hit region has moved, and it has moved to wherever a flat quad would have
// been. That is why the check is "did we make this geometry and has anyone
// touched it" rather than a tolerance on the vertices — a bent Surface that
// is bent by less than the tolerance is still a Surface whose pointer lands
// in the wrong row, and the measured cost of that failure is already on
// record (2026-08-20, instruments/fisheye-pointer: relayed hover landed more
// than one row off at 40px event spacing over 22px rows).
//
// Ownership: this module owns the per-presenter route state and the pose
// inputs. `@munari/core` owns the verdict, the arithmetic, and the rig. The
// presenter owns the relay's own story, which arrives here as callbacks
// because only the presenter knows what press is open.

import * as THREE from 'three'
import { canvasIsGated, canvasTakes } from '../CanvasPointerGate'
import {
  createSurfacePose,
  nativeRideStyle,
  pointerRouteHandoff,
  poseOnScreen,
  rendererCoversHost,
  routeFor,
  surfacePose,
  withHandTime,
  zIndexAbove,
  type PointerRoute,
  type PointerRouteHandoff,
  type PointerRouteRequest,
  type SurfacePose,
} from '@munari/core'
import { materialIsDoubleSided, presentsUnitPlane } from './surfacePlane'
import { pageCoversHost } from './pageCoversHost'
import { createHoveringRig, type HoveringRig } from './stillMouseHover'
import { insideRidingHost, noteRouteMove, relayPressAt, routeMoves } from './surfaceOverlap'
import { readPointerAt, type PointerReading } from './surfacePointerReading'
import { hostSpace, inHostSpace } from './surfaceHostSpace'
import { claimSourcePointer, releaseSourcePointer, registerSourcePointerPresenter, sourceHasOnePointerPose } from './surfacePointerOwnership'

export { materialIsDoubleSided, registerSurfacePlane } from './surfacePlane'

/** Everything one frame's verdict is read from. */
export interface SurfaceRouteStep {
  readonly mesh: THREE.Mesh
  readonly camera: THREE.Camera
  readonly renderMatrix?: THREE.Matrix4
  /** The renderer canvas — the viewport the projection lands in. */
  readonly glCanvas: HTMLCanvasElement
  /** The node the engine parks the content in, null before the runtime exists. */
  readonly host: HTMLElement | null
  /** The drawn root inside it. */
  readonly root: HTMLElement | null
  readonly request: PointerRouteRequest
  readonly capable: boolean
  readonly hearing: boolean
  readonly contentWidth: number
  readonly contentHeight: number
  /** True when the scene supplied its own geometry. */
  readonly authoredGeometry: boolean
  /** True when the scene supplied its own raycast. */
  readonly authoredRaycast: boolean
  readonly pointerEvents: 'geometry' | 'content' | 'none'
  /** The pointer's last trusted place in viewport coordinates, null before any. */
  readonly pointer: { readonly x: number; readonly y: number; readonly buttons: number } | null
}

/**
 * The handoff duties only the relay can perform, in the law's order. The
 * controller calls these; it never inspects them.
 */
export interface SurfaceRouteRelayDuties {
  readonly closeRelay: () => void
  readonly rearmRelay: () => void
  readonly bridgePage: () => void
}

export interface SurfaceRouteController {
  /** Decide and apply this frame's route. Returns the handoff, moved or not. */
  step: (input: SurfaceRouteStep, duties: SurfaceRouteRelayDuties) => PointerRouteHandoff
  registerSource: (host: HTMLElement) => () => void
  route: () => PointerRoute
  /** True while the parked host is lifted over the renderer canvas. */
  riding: () => boolean
  /** Relay one press that the browser aimed at another Surface's host. */
  relayPress: (pointerId: number) => void
  /** Bring everything down, for teardown. Consults no law. */
  release: () => void
}

const POINTER_TYPES = ['pointermove', 'pointerdown', 'pointerup', 'pointercancel'] as const

/**
 * Measure the geometric conditions: project the pose, then judge facing and
 * on-screen. Only called once the cheap conditions have already allowed
 * native — a rect read forces layout, so this is not free.
 */
function measurePose(input: SurfaceRouteStep, pose: SurfacePose) {
  const view = input.glCanvas.ownerDocument.defaultView
  const rect = input.glCanvas.getBoundingClientRect()
  input.camera.updateMatrixWorld()
  if(!input.renderMatrix)input.mesh.updateWorldMatrix(true, false)
  surfacePose(
    {
      contentWidth: input.contentWidth,
      contentHeight: input.contentHeight,
      mirrorU: false,
      model: (input.renderMatrix ?? input.mesh.matrixWorld).elements,
      view: input.camera.matrixWorldInverse.elements,
      projection: input.camera.projectionMatrix.elements,
      viewportLeft: rect.left,
      viewportTop: rect.top,
      viewportWidth: rect.width,
      viewportHeight: rect.height,
    },
    pose,
  )
  return {
    facing: pose.frontFacing || materialIsDoubleSided(input.mesh),
    onScreen: view !== null && poseOnScreen(pose, view.innerWidth, view.innerHeight),
  }
}

/** The native route's conditions that read no layout. */
function couldRide(
  input: SurfaceRouteStep,
  conditions: { hearing: boolean; planar: boolean; exclusiveSource: boolean },
  hasRig: boolean,
): boolean {
  return input.request === 'auto' && input.capable && conditions.hearing &&
    conditions.planar && conditions.exclusiveSource && hasRig
}

export function createSurfaceRoute(): SurfaceRouteController {
  const pose = createSurfacePose()
  const raycaster = new THREE.Raycaster()
  let obstructed = false
  let covered = false
  // The page covers the lifted host at the pointer, until the pointer leaves.
  let underPage = false
  // The press the browser aimed elsewhere, until its click, its cancel or the
  // next buttonless move.
  let relayedPress: number | null = null
  let checkedAtMove = 0
  let listening = false
  const pressesForScene = new Set<number>()
  // The pointer whose covered tap went to the scene, until the click it makes.
  let tapForScene: number | null = null
  let clickForScene: Event | null = null
  const token = Symbol()
  let route: PointerRoute = 'page'
  let rig: HoveringRig | null = null
  let rigHost: HTMLElement | null = null
  let rigRoot: HTMLElement | null = null
  let rigCursor: HTMLElement | null = null
  // Read once per lift, not per frame: it walks the ancestor chain, and the
  // stacking context a renderer canvas sits in does not move mid-flight.
  let zIndex = 1
  let latest: { input: SurfaceRouteStep; duties: SurfaceRouteRelayDuties } | null = null

  const parkRig = () => {
    rig?.park()
    releaseSourcePointer(rigHost, token)
  }

  const rigFor = (
    host: HTMLElement | null,
    root: HTMLElement | null,
    cursor: HTMLElement,
  ): HoveringRig | null => {
    if (!host || !root) {
      parkRig()
      rig = null
      return null
    }
    if (rig && host === rigHost && root === rigRoot && cursor === rigCursor) return rig
    // A source swap while riding would otherwise leave the previous host
    // lifted over the scene with nobody holding its restore values.
    parkRig()
    zIndex = zIndexAbove(cursor)
    rig = createHoveringRig(host, root, cursor)
    rigHost = host
    rigRoot = root
    rigCursor = cursor
    return rig
  }

  const controller: SurfaceRouteController = {
    registerSource: (host) => registerSourcePointerPresenter(host, token, () => {
      if (latest) controller.step(latest.input, latest.duties)
    }),
    route: () => route,
    riding: () => rig?.riding() === true,
    relayPress: (pointerId) => {
      if (!latest || !rig?.riding()) return
      relayedPress = pointerId
      apply(latest.input, latest.duties, null)
    },
    release: () => {
      listen(false)
      parkRig()
      route = 'page'
      covered = false
      latest = null
    },
    step: (input, duties) => apply(input, duties, input.pointer),
  }

  /**
   * One verdict. `pointer` is the place the obstruction is read at; null
   * keeps the last verdict, which is what a held press needs: a mesh that
   * swings in front of a drag in progress must not move the drag between
   * routes.
   */
  function apply(input: SurfaceRouteStep, duties: SurfaceRouteRelayDuties, pointer: SurfaceRouteStep['pointer']): PointerRouteHandoff {
    latest = { input, duties }
    const live = rigFor(input.host, input.root, input.glCanvas)
    const planar = presentsUnitPlane(input.mesh, input.authoredGeometry, input.authoredRaycast)
    const exclusiveSource = sourceHasOnePointerPose(input.host)
    const hearing = input.hearing && input.pointerEvents !== 'none' && !input.root?.closest('[inert]')
    // The free conditions first. Host space reads three rects and builds a
    // matrix, and until 2026-09-29 it did so every frame for presenters that
    // could never ride: any on an engine with no native route, and any
    // asked to relay.
    const eligible = couldRide(input, { hearing, planar, exclusiveSource }, live !== null)
    const space = eligible ? hostSpace(input.host) : null
    const measured = space ? measurePose(input, pose) : { facing: false, onScreen: false }
    listen(eligible)
    const reading = eligible ? readRestingPointer(input, pointer) : null

    const next = routeFor({
      request: input.request,
      capable: input.capable,
      hearing,
      exclusiveSource,
      planar,
      facing: measured.facing,
      onScreen: measured.onScreen,
      unobstructed: isUnobstructed(),
    })
    const handoff = pointerRouteHandoff(route, next)
    route = next
    if (next === 'page') covered = false
    moveRoute(handoff, input.glCanvas, duties)
    // Riding IS the lift — the first ride captures what it replaces and
    // installs the twin listeners, and every later one is the frame's pose.
    // The pose is client-space, so it is written in the coordinates of the
    // block the host is fixed to.
    if (next === 'native' && live && space && rigHost) {
      // One rider per parked host. A source with more than one registered
      // presenter keeps every one of them off the native route
      // (`sourceHasOnePointerPose`): each computes its own pose, so two
      // riders would move the hit region between the copies every frame.
      // The claim parks the host's previous owner, such as page preparation.
      // Source replacement can preserve the route verdict while changing the rig.
      claimSourcePointer(rigHost, token, () => live.park())
      live.ride(nativeRideStyle(inHostSpace(space, pose.matrix), zIndex), pose)
      if (handoff.lift) covered = !canvasIsGated(input.glCanvas) && rendererCoversHost(rigHost, space, zIndex, input.glCanvas)
      if (handoff.lift && covered) return apply(input, duties, pointer)
      // Any lift or park can change what stands above this host, and a
      // pointer at rest sends no event to ask from.
      if (reading && routesMoved() && isUnderPage(reading)) return relayUnderPage(input, duties)
    }
    return handoff
  }

  function readRestingPointer(input: SurfaceRouteStep, pointer: SurfaceRouteStep['pointer']): PointerReading | null {
    if (pointer?.buttons !== 0) return null
    const reading = readPointerAt(input, raycaster, pointer.x, pointer.y)
    obstructed = reading.covered
    if (underPage && !reading.takes()) underPage = false
    return reading
  }

  const isUnobstructed = () => !obstructed && !covered && !underPage && relayedPress === null

  function routesMoved(): boolean {
    const moved = checkedAtMove !== routeMoves()
    checkedAtMove = routeMoves()
    return moved
  }

  // The law's field order IS the call order: the outgoing route finishes
  // before the incoming one begins, because the relay reads the parked
  // subtree's untransformed layout box, which the rig transforms.
  function moveRoute(handoff: PointerRouteHandoff, canvas: HTMLCanvasElement, duties: SurfaceRouteRelayDuties) {
    if (!handoff.moved) return
    if (handoff.closeRelay) duties.closeRelay()
    if (handoff.park) parkRig()
    if (handoff.lift) zIndex = zIndexAbove(canvas)
    if (handoff.lift || handoff.park) noteRouteMove()
    // The pointer over a covered Surface belongs to what covers it.
    if (handoff.rearmRelay && !obstructed) duties.rearmRelay()
    if (handoff.bridgePage) duties.bridgePage()
  }

  function isUnderPage(reading: PointerReading): boolean {
    if (!rig?.riding() || !rigHost || !latest || !reading.takes()) return false
    return canvasIsGated(latest.input.glCanvas) && pageCoversHost(latest.input.glCanvas, rigHost, reading.x, reading.y, insideRidingHost)
  }

  function relayUnderPage(input: SurfaceRouteStep, duties: SurfaceRouteRelayDuties): PointerRouteHandoff {
    underPage = true
    return apply(input, duties, null)
  }

  // A pointer that crosses onto a mesh in front of the lifted canvas must
  // park it before the next event is hit-tested, and a frame is too late:
  // the press that follows the move would land on the HTML behind the mesh.
  // Window capture runs before the page, and may run before trackPointerPlace,
  // so the verdict is read from the event itself.
  const onPointer = (event: PointerEvent) => {
    if (!event.isTrusted || !latest) return
    if (event.type === 'pointerup' || event.type === 'pointercancel') {
      onRelease(event)
      return
    }
    const pressing = event.type === 'pointerdown'
    if (event.buttons !== 0 && !pressing) return
    const { input, duties } = latest
    const reading = readPointerAt(input, raycaster, event.clientX, event.clientY)
    if (pressing) {
      onPress(event, reading)
      return
    }
    const wasRelaying = underPage || relayedPress !== null
    relayedPress = null
    if (underPage && !reading.takes()) underPage = false
    const hasRelayEnded = wasRelaying && !underPage
    const changed = reading.covered !== obstructed || hasRelayEnded
    obstructed = reading.covered
    if (changed) apply(input, duties, null)
    if (!insideRig(event.target) && isUnderPage(reading)) relayUnderPage(input, duties)
  }

  // A press may park the lifted canvas but never lift it. The browser has
  // already aimed the press at the renderer canvas, and lifting now would
  // hide the Surface from the relay that must deliver it.
  const onPress = (event: PointerEvent, reading: PointerReading) => {
    if (!latest) return
    if (tapForScene === event.pointerId) tapForScene = null
    // A primary touch means no finger was down, so an earlier relayed press
    // that made no click is over. This one's click ends the relay instead.
    const isFirstFinger = event.isPrimary && event.pointerType === 'touch'
    if (isFirstFinger && relayedPress !== null) relayedPress = event.pointerId
    if (!reading.covered) {
      if (!insideRig(event.target) && isUnderPage(reading)) controller.relayPress(event.pointerId)
      return
    }
    if (obstructed || !rig?.riding() || !insideRig(event.target)) return
    obstructed = true
    apply(latest.input, latest.duties, null)
    // A contact with no move before it, such as a touch, was hit-tested
    // against the lifted canvas. The covered HTML must not see the press, its
    // release, its compatibility mouse events or the click a tap makes from
    // them, so the scene gets the press and its release instead. Every other
    // Surface riding here relays too, or it would take the rest of the gesture.
    relayPressAt(latest.input.mesh, raycaster, event.pointerId)
    pressesForScene.add(event.pointerId)
    tapForScene = event.pointerId
    handToScene(event)
  }

  const onRelease = (event: PointerEvent) => {
    if (pressesForScene.delete(event.pointerId) && insideRig(event.target)) handToScene(event)
    if (event.type !== 'pointercancel') return
    // A cancelled tap makes no click, so the next click is not its own.
    if (tapForScene === event.pointerId) tapForScene = null
    if (relayedPress === event.pointerId) relayedPress = null
    uncoverAtGestureEnd(event)
  }

  // A touch leaves no pointer place for the next frame to read once it lifts,
  // so the end of a gesture reads the cover again: its click, or a cancel that
  // makes none. An uncovered point lifts the canvas on the next frame. Chrome
  // hit-tests a tap's click after its release, so a lift at the release would
  // also hand that click to the lifted HTML, a second click after the relay's.
  // A press still handed to the scene keeps the canvas parked.
  const uncoverAtGestureEnd = (event: MouseEvent) => {
    if (!latest || !obstructed || pressesForScene.size > 0) return
    const reading = readPointerAt(latest.input, raycaster, event.clientX, event.clientY)
    // A lifted finger is over nothing, so its next tap here can be native.
    const hasFingerLeft = reading.behindSurface && event instanceof PointerEvent && event.pointerType === 'touch'
    if (!reading.covered || hasFingerLeft) obstructed = false
  }

  const insideRig = (target: EventTarget | null): target is Element =>
    target instanceof Element && rigHost?.contains(target) === true

  const handToScene = (event: PointerEvent) => {
    if (!latest || !(event.target instanceof Element)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.target.hasPointerCapture(event.pointerId)) event.target.releasePointerCapture(event.pointerId)
    const { glCanvas } = latest.input
    if (canvasTakes(glCanvas, event)) glCanvas.dispatchEvent(withHandTime(new PointerEvent(event.type, event)))
  }

  // Preventing a touch press does not cancel the click its tap produces. Only
  // that click is swallowed: a keyboard or assistive-technology click has
  // detail 0, and Chrome dispatches a pointer's click as a PointerEvent
  // carrying that pointer's id. The document swallows it, because the relay
  // presses the scene's content from the same click at window capture.
  const onClick = (event: MouseEvent) => {
    if (!event.isTrusted || event.detail === 0) return
    uncoverAtGestureEnd(event)
    if (!(event instanceof PointerEvent) || event.pointerId === relayedPress) relayedPress = null
    if (tapForScene === null) return
    if (event instanceof PointerEvent && event.pointerId !== tapForScene) return
    tapForScene = null
    if (insideRig(event.target)) clickForScene = event
  }

  const swallowClickForScene = (event: MouseEvent) => {
    if (event !== clickForScene) return
    clickForScene = null
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  function listen(on: boolean) {
    if (on === listening) return
    listening = on
    if (on) {
      for (const type of POINTER_TYPES) window.addEventListener(type, onPointer, true)
      window.addEventListener('click', onClick, true)
      document.addEventListener('click', swallowClickForScene, true)
    } else {
      for (const type of POINTER_TYPES) window.removeEventListener(type, onPointer, true)
      window.removeEventListener('click', onClick, true)
      document.removeEventListener('click', swallowClickForScene, true)
      obstructed = false
      underPage = false
      relayedPress = null
      pressesForScene.clear()
      tapForScene = null
      clickForScene = null
    }
  }

  return controller
}

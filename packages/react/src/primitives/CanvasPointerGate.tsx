import { useEffect } from 'react'
import { useLatest } from './useLatest'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { createPressClicks, isRelayed, lastPointerPlace, onPressLost, withHandTime } from '@munari/core'
import { controlAt } from './surface/surfaceHitRegion'
import { hearPageTouches } from './surface/surfaceTouchAction'
import { CANVAS_KEPT_FOR_TAP_MS, followTap } from './tapWait'

export interface CanvasPointerGateProps {
  isTarget: (object: THREE.Object3D) => boolean
}

interface Claim {
  readonly down: PointerEvent
  /** Follows a touch whose tap waits for the browser's click; null for any other press. */
  readonly couldTap: ReturnType<typeof followTap> | null
}

const routed = new WeakSet<Event>()
const gates = new Map<HTMLCanvasElement, {
  recheck(): void
  arm(event: PointerEvent): boolean
  routeThroughR3f(event: PointerEvent): void
  takes(event: PointerEvent): boolean
}>()

// Arming changes the next hit test. The browser may have aimed this move
// at the page even if pointerover armed the canvas. All gates must finish
// before the hit test so two overlapping canvases cannot both take the move.
function onMove(event: PointerEvent) {
  if (isRelayed(event) || routed.has(event)) return
  let missed = false
  for (const [canvas, gate] of gates) {
    if (gate.arm(event) && event.target !== canvas) missed = true
  }
  if (!missed || event.pointerType === 'touch' || event.buttons !== 0) return
  const target = event.target
  if (target instanceof Element && target.hasPointerCapture(event.pointerId)) return
  const top = document.elementFromPoint(event.clientX, event.clientY)
  if (!(top instanceof HTMLCanvasElement) || (target instanceof Node && top.contains(target))) return
  const gate = gates.get(top)
  if (!gate) return
  event.stopPropagation()
  gate.routeThroughR3f(event)
}

/**
 * True while a gate keeps `canvas` clear. A riding Surface's hit region
 * declines every ray, so the gate never arms the canvas over lifted content,
 * wherever that content stacks.
 */
export function canvasIsGated(canvas: HTMLCanvasElement): boolean {
  return gates.has(canvas)
}

/**
 * Whether `canvas` hears `event` where it is. A gated canvas hears only a press
 * it can claim and the rest of that press.
 */
export function canvasTakes(canvas: HTMLCanvasElement, event: PointerEvent): boolean {
  return gates.get(canvas)?.takes(event) ?? true
}

/**
 * Clear `canvas` now if no Surface under the resting pointer hears it. A
 * Surface that stops hearing calls this in the frame that gives the page its
 * content, because the gate's own check may already have run in that frame. A
 * press heard before the next one then hit the canvas and reached nobody: 15 of
 * 29,252 presses on the stress page (hosted runner, 2026-12-21).
 */
export function recheckCanvasGate(canvas: HTMLCanvasElement): void {
  gates.get(canvas)?.recheck()
}

/**
 * Keep a full-page R3F canvas clear except over selected scene meshes and the
 * controls standing on a Surface (surface/surfaceControls.ts).
 * It also gives a cold touch or pen contact one route into R3F before the
 * browser has had a pointer move with which to arm the canvas.
 *
 * Four guards, each a paid-for interaction contract:
 * - `claims`: from a pointerdown on a target mesh until its release, every event
 *   of that pointerId is retargeted through the canvas, so a drag that
 *   leaves the canvas cannot strand the Surface's active pointer
 *   mid-gesture, and the release is delivered even when the browser's
 *   hit target has moved on.
 * - the per-frame target cache: arming events raycast against the scene's
 *   target meshes, so the traversal is built once per frame, not once per
 *   pointermove.
 * - `pressClicks`: a claimed contact was already delivered to the
 *   scene, but the browser still makes a click from the same press. That
 *   click is swallowed, however late it comes. A click from any other press,
 *   a key or an assistive technology passes. R3F gets the click of a press on
 *   a control, because it makes `onClick` from the browser's click alone.
 * - `tapsDue`: after a tap that landed during a scroll, the canvas stays
 *   touchable until the browser's click, or for a moment when none comes.
 *   iOS sends no click when the element under the finger changes at the
 *   release, and the relay presses the content from inside that click
 *   (decisions.md #139). 0 of 18 taps got one without this, 15 of 15 with
 *   it (iOS 26.2 Simulator, 2026-12-22).
 *
 * Relayed events (`isRelayed`) and this gate's own clones (`routed`) pass
 * untouched — the gate must not re-route what the relay already routed.
 */
export function CanvasPointerGate({ isTarget }: CanvasPointerGateProps) {
  const gl = useThree((state) => state.gl)
  const scene = useThree((state) => state.scene)
  const events = useThree((state) => state.events)
  const get = useThree((state) => state.get)
  const targetTestRef = useLatest(isTarget)

  useEffect(() => {
    const canvas = gl.domElement
    const priorPointerEvents = canvas.style.pointerEvents
    const raycaster = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    const claims = new Map<number, Claim>()
    let cachedTargets: THREE.Object3D[] = []
    let clearTargetCacheFrame = 0
    const pressClicks = createPressClicks()
    /** The Surface a pressed control stands on, by the control's press. */
    const controlSurfaces = new WeakMap<PointerEvent, THREE.Object3D>()

    let tapsDue = 0
    let tapLimit = 0

    let lastArm: PointerEvent | null = null
    let recheckFrame = 0

    const setSolid = (solid: boolean) => {
      canvas.style.pointerEvents = solid ? 'auto' : 'none'
      if (solid) startRecheck()
      else {
        // Clear glass has no cursor opinion. The presenters wear content
        // cursors on the canvas while it hears (SurfaceMesh); a miss can
        // arm-clear without r3f ever firing the mesh's out, which left the
        // last content cursor on a canvas no pointer can hit.
        canvas.style.cursor = ''
        if (recheckFrame) {
          cancelAnimationFrame(recheckFrame)
          recheckFrame = 0
        }
      }
    }

    const recheck = () => {
      const isSolid = canvas.style.pointerEvents !== 'none'
      if (isSolid && claims.size === 0 && lastArm && !hitsTarget(lastArm)) setSolid(false)
    }

    // Matter can vanish beneath a STILL pointer — a mesh moves away or leaves
    // the scene — and with no trusted move to re-arm, the canvas stayed solid
    // over nothing: the browser's hover recompute hit the canvas instead of
    // the page beneath, and a motionless follow-up click died on it (measured
    // 2026-08-20). While solid and unclaimed, re-ask the raycast each frame at
    // the last armed position. Runs only while the pointer is over a Surface hit region; one
    // hit-region raycast per frame, whose scene occlusion walk raycasts a mesh
    // again only once the mesh or the ray has changed (decisions.md #78), and
    // no paints, so gate:idle-zero holds.
    const startRecheck = () => {
      if (recheckFrame) return
      recheckFrame = requestAnimationFrame(function step() {
        recheckFrame = 0
        recheck()
        if (canvas.style.pointerEvents !== 'none') recheckFrame = requestAnimationFrame(step)
      })
    }

    const targetsThisFrame = () => {
      if (clearTargetCacheFrame === 0) {
        cachedTargets = []
        scene.traverse((object) => {
          if (targetTestRef.current(object)) cachedTargets.push(object)
        })
        clearTargetCacheFrame = requestAnimationFrame(() => {
          clearTargetCacheFrame = 0
          cachedTargets = []
        })
      }
      return cachedTargets
    }

    const aimAt = (event: MouseEvent) => {
      const rect = canvas.getBoundingClientRect()
      if (
        rect.width <= 0 ||
        rect.height <= 0 ||
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      )
        return false
      ndc.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      )
      // Read here, because an effect that depends on the camera adds the click
      // listener again when it changes. The listener then runs after the native
      // route's (surfaceNativeRoute.ts), which stops the click of a tap on a
      // control over lifted content, and the control's `onClick` never fires.
      const { camera } = get()
      camera.updateMatrixWorld()
      scene.updateMatrixWorld()
      raycaster.setFromCamera(ndc, camera)
      return true
    }

    const hitsSurface = () => raycaster.intersectObjects(targetsThisFrame(), false).length > 0

    // The controls answer from kept hits (surface/surfaceOcclusion.ts), so a pointer
    // at rest on one with three's own raycast costs the Surfaces' planes alone.
    const hitsTarget = (event: PointerEvent) => aimAt(event) && (controlAt(get(), raycaster) !== null || hitsSurface())

    const surfaceOfPressedControl = (event: MouseEvent) =>
      aimAt(event) ? (controlAt(get(), raycaster)?.surface ?? null) : null

    // Does the pointer belong to the glass, or to page chrome drawn over it?
    // The raycast alone cannot say: it answers in scene coordinates and knows
    // nothing about what the browser paints on top at the same point. The
    // canvas is clear (`pointerEvents: none`) until a move arms it, so the
    // browser's own hit target is no help either — it has already skipped the
    // canvas. Make the canvas hit-testable for exactly one query and ask.
    //
    // A lab tuning panel at `z-[200]` overlapped the mesh. Every press inside
    // the overlap raycast onto the glass, so the gate claimed it, stopped it
    // in the document capture phase, and swallowed the follow-up click, while
    // hover kept working because hover never consults the raycast. Buttons
    // that highlighted and would not activate (2026-08-23).
    const canvasIsTopmost = (event: PointerEvent) => {
      const held = canvas.style.pointerEvents
      canvas.style.pointerEvents = 'auto'
      const top = document.elementFromPoint(event.clientX, event.clientY)
      canvas.style.pointerEvents = held
      return top instanceof Node && canvas.contains(top)
    }

    const isClaimable = (event: PointerEvent) => hitsTarget(event) && canvasIsTopmost(event)

    const clone = (event: PointerEvent, type = event.type) => {
      const copy = withHandTime(new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: event.clientX,
        clientY: event.clientY,
        screenX: event.screenX,
        screenY: event.screenY,
        pointerId: event.pointerId,
        pointerType: event.pointerType,
        isPrimary: event.isPrimary,
        button: event.button,
        buttons: event.buttons,
        pressure: event.pressure,
        width: event.width,
        height: event.height,
        tiltX: event.tiltX,
        tiltY: event.tiltY,
        twist: event.twist,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        view: window,
      }))
      routed.add(copy)
      return copy
    }

    const routeThroughR3f = (event: PointerEvent, type = event.type) => {
      canvas.dispatchEvent(clone(event, type))
    }

    const clickThroughR3f = (event: MouseEvent) => {
      const copy = withHandTime(new PointerEvent('click', event))
      routed.add(copy)
      canvas.dispatchEvent(copy)
    }

    const clearR3fHover = (sample?: PointerEvent) => {
      const event = sample
        ? clone(sample, 'pointerleave')
        : new PointerEvent('pointerleave', { bubbles: false, pointerId: 1 })
      events.handlers?.onPointerLeave?.(event)
    }

    const stopTapWait = () => {
      window.clearTimeout(tapLimit)
      tapsDue = 0
    }

    const endTapWait = () => {
      stopTapWait()
      if (claims.size === 0) setSolid(false)
    }

    const waitForTap = () => {
      window.clearTimeout(tapLimit)
      tapsDue++
      tapLimit = window.setTimeout(endTapWait, CANVAS_KEPT_FOR_TAP_MS)
    }

    const finishClaim = (pointerId: number, sample?: PointerEvent) => {
      const claim = claims.get(pointerId)
      claims.delete(pointerId)
      const releasedOnTarget = sample !== undefined && hitsTarget(sample)
      const couldTap = sample?.type === 'pointerup' && claim?.couldTap?.(sample) === true
      if (releasedOnTarget && couldTap) waitForTap()
      if (claims.size !== 0) return
      // The claim is over, not the hover. Dropping r3f's hover here relayed
      // a pointerout that stripped the parked copy's twins under a still
      // pointer — the second click of a quick double press lost its hover
      // background until the hand moved (measured 2026-08-20). A release
      // still over a target mesh keeps the canvas solid and replays one buttonless
      // move so hover is re-derived at the release point.
      // A touch has no hover to keep the canvas armed for: armed, it took the
      // next tap's pointerdown from a control beneath it (2026-12-05). One that
      // waits for its own click stays armed until then.
      if (releasedOnTarget) {
        setSolid(sample.pointerType !== 'touch' || tapsDue > 0)
        routeThroughR3f(sample, 'pointermove')
        return
      }
      clearR3fHover(sample)
      setSolid(false)
    }

    const cancelClaims = () => {
      for (const { down } of claims.values()) routeThroughR3f(down, 'pointercancel')
      claims.clear()
      stopTapWait()
      clearR3fHover()
      setSolid(false)
    }

    const arm = (event: PointerEvent) => {
      if (isRelayed(event) || routed.has(event)) return false
      lastArm = event
      if (claims.has(event.pointerId)) {
        setSolid(true)
        return false
      }
      if (event.buttons !== 0 && event.type === 'pointermove') return false
      if (event.pointerType !== 'touch') stopTapWait()
      const hit = hitsTarget(event)
      setSolid(hit)
      return hit
    }

    const onDown = (event: PointerEvent) => {
      if (isRelayed(event) || routed.has(event)) return
      const claimable = isClaimable(event)
      pressClicks.press(event, claimable)
      if (!claimable) {
        // The page keeps a tapped element's :hover until the next press lands
        // elsewhere; a Surface's hover moves on the same press.
        if (claims.size === 0) clearR3fHover(event)
        return
      }
      const waitsForClick = event.isTrusted && event.isPrimary && lastPointerPlace()?.touchedDuringScroll === true
      claims.set(event.pointerId, { down: event, couldTap: waitsForClick ? followTap(event) : null })
      setSolid(true)
      const surfaceOfControl = surfaceOfPressedControl(event)
      if (surfaceOfControl) controlSurfaces.set(event, surfaceOfControl)
      if (event.target instanceof Node && canvas.contains(event.target)) return

      // The page received the cold contact because the canvas was clear.
      // Retarget this one event through R3F and stop the false page story.
      event.preventDefault()
      event.stopImmediatePropagation()
      routeThroughR3f(event)
    }

    const onClaimed = (event: PointerEvent) => {
      if (isRelayed(event) || routed.has(event)) return
      const isEnd = event.type === 'pointerup' || event.type === 'pointercancel'
      if (isEnd) pressClicks.end(event)
      if (!claims.has(event.pointerId)) return
      setSolid(true)
      claims.get(event.pointerId)?.couldTap?.(event)
      // Once claimed, R3F receives one coordinate-correct event regardless
      // of the browser's current hit target. This also keeps a release that
      // occurs off the canvas from stranding the Surface's active pointer.
      event.preventDefault()
      event.stopImmediatePropagation()
      routeThroughR3f(event)
      if (isEnd) {
        const sample = event
        queueMicrotask(() => finishClaim(event.pointerId, sample))
      }
    }

    const onClick = (event: MouseEvent) => {
      // The relay's own click is the delivery this guard exists to protect,
      // and with no pointer of its own it is matched by its place, which
      // cannot tell it from the browser's. A source parked at page (0,0) that
      // fills the viewport puts the parked copy of a control within a pixel of
      // the hand that pressed it, so the retelling reads as the cold click and gets eaten
      // (measured 2026-08-25: the crystal scene's uncorrected press relayed
      // pointerup and mouseup into the key, then lost the click).
      if (isRelayed(event) || routed.has(event)) return
      if (event.isTrusted && tapsDue > 0) {
        tapsDue--
        if (tapsDue === 0) endTapWait()
      }
      const press = pressClicks.scenePressOf(event)
      if (!press) return
      event.preventDefault()
      event.stopImmediatePropagation()
      // R3F clicks everything the press was over, so a control that closed its
      // Surface would click what stood behind both.
      const surfaceOfControl = controlSurfaces.get(press)
      const isStillOnControl = surfaceOfControl !== undefined && surfaceOfPressedControl(event) === surfaceOfControl
      if (isStillOnControl) clickThroughR3f(event)
    }

    const takes = (event: PointerEvent) => (event.type === 'pointerdown' ? isClaimable(event) : claims.has(event.pointerId))

    document.addEventListener('pointerover', arm, true)
    gates.set(canvas, { arm, routeThroughR3f, recheck, takes })
    document.addEventListener('pointermove', onMove, true)
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('pointermove', onClaimed, true)
    document.addEventListener('pointerup', onClaimed, true)
    document.addEventListener('pointercancel', onClaimed, true)
    document.addEventListener('click', onClick, true)
    const stopLost = onPressLost(cancelClaims)
    const stopPageTouches = hearPageTouches(canvas)
    return () => {
      document.removeEventListener('pointerover', arm, true)
      gates.delete(canvas)
      if (!gates.size) document.removeEventListener('pointermove', onMove, true)
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('pointermove', onClaimed, true)
      document.removeEventListener('pointerup', onClaimed, true)
      document.removeEventListener('pointercancel', onClaimed, true)
      document.removeEventListener('click', onClick, true)
      stopLost()
      stopPageTouches()
      if (clearTargetCacheFrame) cancelAnimationFrame(clearTargetCacheFrame)
      cancelClaims()
      canvas.style.pointerEvents = priorPointerEvents
    }
  }, [events, get, gl, scene, targetTestRef])

  return null
}

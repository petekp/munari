// The shared mechanism under every physical control: a 1-DOF body driven by
// a force field (@munari/core's physics1D), coupled kinematically to the
// hand during a drag, free-running otherwise.
//
// Interaction contracts baked in (each one paid for in an earlier lab):
// - Drags compute from e.ray ∩ a drag plane on the control's face — never
//   from e.point, which freezes at the mesh boundary under pointer capture.
// - Pointer capture on the event object keeps the drag alive off-mesh.
// - Gesture velocity is tracked (lerp-smoothed) and handed to the field on
//   release — flicks are real momentum, not synthesized animation.
// - Camera controls are disabled for the duration of a drag.
// - Only the main button turns a control, as on a range input. A right-button
//   drag that starts on the control reaches the camera controls.
// - A drag also ends at a cancel, and where its release may never come
//   (pressEnd.ts). The control stops there with no momentum, and its field
//   settles it. React Three Fiber 9.8.1 calls neither `onPointerCancel` nor
//   `onLostPointerCapture`, so the end is heard on the window.

import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useThree, type RenderCallback, type ThreeEvent } from '@react-three/fiber'
import { step, type Body1D, type Field } from '@munari/core'
import { useLatest } from '../useLatest'
import { useCanvasFrame } from '../canvasFrame'
import { libraryFrame } from '../libraryFrame'
import { suspendCameraControls } from '../cameraControls'
import { captureR3fPointer } from '../r3fPointerCapture'
import { onPressEnd } from '../pressEnd'

export interface Use1DOFOptions {
  field: Field
  initialQ?: number
  /** Convert a drag-plane point in the handler object's local space to q. */
  localToQ: (local: THREE.Vector3) => number
  /** Delta wrapper: pass wrapAngle for rotary controls; identity default. */
  wrapDelta?: (delta: number) => number
  /** Clamp kinematic q during drag (a hand can't pull past hard limits). */
  clampQ?: (q: number) => number
  /** Every frame: apply q to transforms, emit live values. */
  onFrame?: (q: number, v: number, dragging: boolean) => void
  /** Once, when the body comes to rest after any disturbance. */
  onSettle?: (q: number) => void
}

// Rest = |v| under SETTLE_V for SETTLE_FRAMES consecutive frames. The
// consecutive count matters: a body reversing direction passes through
// v≈0, and that instant must not read as rest. Both values are verbatim
// from the pre-repo oracle port; no measurement pins them.
const SETTLE_V = 1e-3
const SETTLE_FRAMES = 15
// The existing sample filter also consumes missing samples as zero movement.
// Elapsed time uses the pointer's observed cadence (decisions.md #48).
const VELOCITY_BLEND = 0.35
// The longest substep: at 60 frames a second a frame takes the two substeps
// it always took. A frame step reaches 100 ms (decisions.md #114). In two
// 50 ms substeps the Dial's detent well (ω = 20 rad/s) would run at ωh = 1,
// half of semi-implicit Euler's limit, so a field four times as stiff would
// diverge.
const MAX_SUBSTEP_S = 1 / 120

function velocityAfterPause(velocity: number, elapsedMs: number, sampleMs: number): number {
  return sampleMs > 0 ? velocity * Math.pow(1 - VELOCITY_BLEND, Math.max(0, elapsedMs) / sampleMs) : 0
}

export function use1DOF(opts: Use1DOFOptions) {
  // SAFETY: r3f's store types `controls` as a bare event target — whatever
  // the app set, if anything. Every control set this hook suspends carries
  // `enabled`; the key stays optional so one that does not is simply never
  // disabled, not a crash.
  const controls = useThree((s) => s.controls as { enabled?: boolean } | null)
  const invalidate = useThree((s) => s.invalidate)
  const body = useRef<Body1D>({ q: opts.initialQ ?? 0, v: 0 })
  // Latest options in a ref so handlers/useFrame never see stale closures.
  const optsRef = useLatest(opts)

  const drag = useRef<{ active: boolean; pointerId: number | null; offset: number; lastT: number; sampleMs: number }>({ active: false, pointerId: null, offset: 0, lastT: 0, sampleMs: 0 })
  const resumeControls = useRef<(() => void) | null>(null)
  const releaseCapture = useRef<(() => void) | null>(null)
  useEffect(() => () => {
    drag.current.active = false
    drag.current.pointerId = null
    releaseCapture.current?.()
    releaseCapture.current = null
    resumeControls.current?.()
    resumeControls.current = null
  }, [controls])
  const rest = useRef({ settled: true, frames: 0 })
  const plane = useRef(new THREE.Plane())
  const hit = useRef(new THREE.Vector3())

  // A demand canvas draws only on request: every disturbance asks for the
  // frame that steps the body, and useFrame keeps asking until it rests.
  const disturb = () => {
    rest.current.settled = false
    rest.current.frames = 0
    invalidate()
  }

  const rawQ = (e: ThreeEvent<PointerEvent>) => {
    if (!e.ray.intersectPlane(plane.current, hit.current)) return null
    return optsRef.current.localToQ(e.eventObject.worldToLocal(hit.current))
  }

  const wrap = (d: number) => optsRef.current.wrapDelta?.(d) ?? d

  const bind = useMemo(
    () => ({
      onPointerDown: (e: ThreeEvent<PointerEvent>) => {
        const isMainButton = e.button === 0
        if (drag.current.active || !isMainButton) return
        e.stopPropagation()
        const obj = e.eventObject
        plane.current.setFromNormalAndCoplanarPoint(
          obj.getWorldDirection(new THREE.Vector3()),
          obj.getWorldPosition(new THREE.Vector3()),
        )
        const raw = rawQ(e)
        if (raw === null) return
        releaseCapture.current = captureR3fPointer(e)
        resumeControls.current = suspendCameraControls(controls)
        const d = drag.current
        d.active = true
        d.pointerId = e.pointerId
        d.offset = wrap(body.current.q - raw)
        d.lastT = e.timeStamp
        d.sampleMs = 0
        body.current.v = 0
        const { pointerId } = e
        onPressEnd(pointerId, (isCancelled) => {
          if (isCancelled) endDrag(pointerId, 0)
        })
        disturb()
      },
      onPointerMove: (e: ThreeEvent<PointerEvent>) => {
        const d = drag.current
        if (!d.active || d.pointerId !== e.pointerId) return
        e.stopPropagation()
        if (e.buttons === 0) {
          release(e)
          return
        }
        const raw = rawQ(e)
        if (raw === null) return
        const b = body.current
        let delta = wrap(raw + d.offset - b.q)
        const clamp = optsRef.current.clampQ
        if (clamp) delta = clamp(b.q + delta) - b.q
        const dt = Math.max((e.timeStamp - d.lastT) / 1000, 1e-4)
        const previousVelocity = velocityAfterPause(b.v, e.timeStamp - d.lastT - d.sampleMs, d.sampleMs)
        b.v = THREE.MathUtils.lerp(previousVelocity, delta / dt, VELOCITY_BLEND)
        b.q += delta
        d.lastT = e.timeStamp
        d.sampleMs = dt * 1000
        invalidate()
      },
      onPointerUp: (e: ThreeEvent<PointerEvent>) => release(e),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [controls, invalidate],
  )

  const release = ({ pointerId, timeStamp }: ThreeEvent<PointerEvent>) => {
    const { lastT, sampleMs } = drag.current
    endDrag(pointerId, velocityAfterPause(body.current.v, timeStamp - lastT, sampleMs))
  }

  const endDrag = (pointerId: number, velocity: number) => {
    const d = drag.current
    if (!d.active || d.pointerId !== pointerId) return
    body.current.v = velocity
    d.active = false
    d.pointerId = null
    releaseCapture.current?.()
    releaseCapture.current = null
    resumeControls.current?.()
    resumeControls.current = null
    disturb()
  }

  /** Kick the body (a toggle tap, a scripted nudge). */
  const impulse = (dv: number) => {
    body.current.v += dv
    disturb()
  }

  const stepBody: RenderCallback = (state, delta) => {
    const b = body.current
    const d = drag.current
    if (!d.active) step(b, optsRef.current.field, delta, Math.max(2, Math.ceil(delta / MAX_SUBSTEP_S)))
    const r = rest.current
    if (!r.settled) {
      if (!d.active && Math.abs(b.v) < SETTLE_V) {
        if (++r.frames >= SETTLE_FRAMES) {
          r.settled = true
          optsRef.current.onSettle?.(b.q)
        }
      } else {
        r.frames = 0
      }
    }
    optsRef.current.onFrame?.(b.q, b.v, d.active)
    if (!r.settled && !d.active) state.invalidate()
  }
  useCanvasFrame(opts.onFrame ? stepBody : libraryFrame(stepBody))

  return { bind, body, impulse }
}

export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

// The crystal's material, and the only place its pose is decided.
//
// The law: the pose the shader DREW with is the pose the pointer is
// corrected against. One object, written once per frame, read by both. A
// second copy stepped on the page's own clock would run on a different
// cadence from the renderer, so the click would be corrected for a crystal
// that was never on screen — and it would look right the whole time,
// because the picture comes from the copy that is correct.
//
// That is why `frame` is filled in here rather than returned: the raycast in
// `Crystal.tsx` reads it between frames, and what it must find is the last
// thing drawn.
//
// The physics steps on the RENDERER's delta and not on a pointermove, so a
// hand that stops still lets the spring finish settling. Driven off moves
// alone the crystal would freeze mid-tilt the instant the hand stopped,
// which is the one moment the lag is most visible.
//
// THE EYE IS READ FROM THE CAMERA, not computed from the fov. Every ray in
// this scene starts there: the march in and each bounce inside, the bend
// the pointer is corrected by, and the parallax that decides where a tip
// floating `liftPx` off the page lands on it. A second derivation of the
// camera would be a second thing to keep in step with `PixelPerfect`, and
// its error would show up as a click that misses by more the further from
// the middle of the screen you go.
//
// Ownership: the uniform writes, the frame write and the eye. Shape, optics
// and physics are `crystalLaw.ts`; pixels are `crystalNodes.ts`.

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useThree } from '@react-three/fiber'
import { getCanvasViewport, useCanvasFrame, useSurfaceNodes } from '@petepetrash/munari'
import { useLatest } from '../../lib/useLatest'
import { createCrystalMaterial } from './crystalNodes'
import { createCrystalValues, writeTuned } from './crystalValues'
import { frameOf, lightDirOf, type CrystalFrame, type Vec3 } from './crystalLaw'
import { makePose, stepCrystal, type CrystalPose } from './crystalFollowLaw'
import type { CrystalTuning } from './crystalTuning'

// The follower draws until its distance and speed sum to under this many CSS
// px (px/s for speed). A hundredth of a pixel moves no pixel row; unmeasured.
const FOLLOW_SETTLED_PX = 0.01

/** Where the hand is, in sheet px with y down. Written by the page. */
export interface CrystalDrive {
  x: number
  y: number
}

export const CRYSTAL_CANVAS_ID = 'crystal'

export function CrystalMaterial({
  drive,
  frame,
  eye,
  tune,
}: {
  drive: React.RefObject<CrystalDrive>
  /** Filled every frame with the pose just drawn, for the pointer to read. */
  frame: React.RefObject<CrystalFrame>
  /** Filled every frame with the camera in sheet px, likewise. */
  eye: React.RefObject<[number, number, number]>
  tune: CrystalTuning
}) {
  const surface = useSurfaceNodes()
  const camera = useThree((s) => s.camera)
  const size = useThree((s) => s.size)
  const invalidate = useThree((s) => s.invalidate)
  // `drive` carries client points; the law speaks sheet px from the canvas's top left.
  // Made in the first frame, at the pointer as the canvas's live rect places it.
  const pose = useRef<CrystalPose | null>(null)

  // The panel mutates the bag in place, so the frame loop re-reads whatever
  // the caller holds rather than this render's capture.
  const cfg = useLatest(tune)

  // Initial values only. The material reads these uniform nodes, so the
  // frame loop writes `.value` below and nothing here rebuilds the shader.
  const [values] = useState(() => createCrystalValues(tune, size.width, size.height))
  const material = useMemo(() => createCrystalMaterial(surface, values), [surface, values])
  useLayoutEffect(() => () => material.dispose(), [material])

  useCanvasFrame((_, delta) => {
    // Read live: R3F's size moves only on a resize or a scroll, and the
    // pointer law needs the canvas's left and top as they stand.
    const view = getCanvasViewport(CRYSTAL_CANVAS_ID)
    if (!view) return
    const t = cfg.current
    const w = view.width
    const h = view.height

    // World is centred on the sheet with y up; the law and the pointer both
    // speak sheet px with y down and the origin at the top left corner.
    const e: Vec3 = [
      w / 2 + camera.position.x,
      h / 2 - camera.position.y,
      camera.position.z,
    ]
    eye.current[0] = e[0]
    eye.current[1] = e[1]
    eye.current[2] = e[2]

    const pointerX = drive.current.x - view.left
    const pointerY = drive.current.y - view.top
    pose.current ??= makePose(pointerX, pointerY)
    stepCrystal(pose.current, pointerX, pointerY, delta, t)
    const p = pose.current
    const stillFollowing = Math.abs(p.vx) + Math.abs(p.vy) + Math.abs(p.tipX - p.bodyX) + Math.abs(p.tipY - p.bodyY) > FOLLOW_SETTLED_PX
    if (stillFollowing) invalidate()
    const f = frameOf(pose.current, t, e)
    // Copied field by field rather than swapped: the raycast holds this
    // object, and handing it a new one would leave the pointer reading a
    // pose from whenever it last looked.
    frame.current.tipX = f.tipX
    frame.current.tipY = f.tipY
    frame.current.tipZ = f.tipZ
    for (let i = 0; i < 9; i++) frame.current.rot[i] = f.rot[i]

    values.eye.value.set(e[0], e[1], e[2])
    values.tip.value.set(f.tipX, f.tipY, f.tipZ)
    // `fromArray` is column-major, which is the order `rockThenSpin` builds
    // in and the order THREE.Matrix3 stores — so this is a copy, not a
    // transpose, and `rot.mul(v)` rotates local into the sheet.
    values.rot.value.fromArray(f.rot)

    const l = lightDirOf(t)
    values.lightDir.value.set(l[0], l[1], l[2])

    // A resize moves this and nothing else: every tuned length is CSS px,
    // and this is the only uniform that says how big the sheet is.
    values.sheet.value.set(w, h)

    // Every tuned uniform, every frame. The panel writes into the bag and
    // tells nobody, so re-reading is the whole subscription.
    writeTuned(values, t)
  })

  return <primitive object={material} attach="material" />
}

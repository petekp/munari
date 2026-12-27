// The marble-hand scene — a classical marble hand made into a live pointer.
//
// The law: THE FINGERTIP OWNS THE CLICK. The hand's local origin is the
// tip, and that origin is written directly from the trusted screen pointer
// every frame. Depth and tilt may lag; the hotspot may not.
//
// The fault this scene presses on, 2026-08-30: custom cursor followers are
// often eased as one object. At ordinary hand speed their visible hotspot
// trails the native event by tens of pixels, so the browser activates a
// control that the drawn cursor never touched. This scene damps only pose.
//
// Ownership: the catalogue stays native HTML. The transparent overlay owns
// only the sculpture and its shadow; no page pixels change renderer. The
// 2026-08-30 first version captured the whole page and lit that texture,
// which changed its colour and replaced native input with a relay. Like
// Knobs, the page now supplies the light model without surrendering pixels.

import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { getCanvasViewport, Loading, LoadingPending, SurfaceCanvas, useCanvasFrame, useCaptureStatus, useElementCapture, useRestClock } from '@petepetrash/munari'
import { cameraDistance } from '@petepetrash/munari/advanced'
import { showChrome } from '../../bareMode'
import { useMarbleHandGeometry } from './marbleHandGeometry'
import { MarbleOverlayBoundary } from './marbleHandOverlayBoundary'
import { MarbleHandMaterial } from './marbleHandMaterial'
import { MarbleHandEnvironment } from './marbleHandEnvironment'
import { MarbleHandStroke } from './marbleHandStroke'
import type { MarbleHandThemeId } from './marbleHandThemes'
import { CataloguePage } from './marbleHandCataloguePage'
import { MARBLE_PAGE_CAPTURE_EXCLUDE, PublishPageCapture, createMarblePageCaptureState } from './marbleHandPageCapture'
import {
  FOV,
  buildMarbleHandSupport,
  settleMarbleHandPose,
  marbleHandSafeHeight,
  parkedPoint,
  stepPointer,
} from './marbleHandPose'
import { driveMarbleHandTap, marbleHandDrumRuns, marbleHandGestures, type MarbleHandTapState } from './marbleHandTapDrive'
import { createMarbleHandTapUniforms, type MarbleHandTapUniforms } from './marbleHandTapNodes'
import { IGNORE_RAYCAST, MarbleLighting, ShadowReceiver } from './marbleHandLighting'
import { marbleHandRestClock } from './marbleHandRest'
import { useMarbleHandPointer, type PointerDrive } from './marbleHandPointerInput'
import { MarbleHandTweaks } from './marbleHandTweaks'
import { marbleHandTuning, type MarbleHandTuning } from './marbleHandTuning'
import './marbleHand.css'

const PIXEL_CAMERA = { fov: FOV, position: new THREE.Vector3(0, 0, 1000) }

const OVERLAY_CANVAS_ID = 'marble-hand-overlay'

// ── pixel camera and sculptural pointer ───────────────────────────────

function PixelPerfect() {
  // SAFETY: SurfaceCanvas creates a perspective camera unless it is passed
  // `orthographic`; this canvas is not. The cast exposes the fov contract
  // that makes one world unit one CSS pixel at the page plane.
  const camera = useThree((state) => state.camera) as THREE.PerspectiveCamera
  const size = useThree((state) => state.size)
  useLayoutEffect(() => {
    camera.fov = FOV
    camera.position.set(0, 0, cameraDistance(size.height, FOV))
    camera.near = 1
    camera.far = camera.position.z * 3
    camera.updateProjectionMatrix()
  }, [camera, size.width, size.height])
  return null
}

function MarblePointer({
  drive,
  tuning,
  parked,
  previewPressed,
  origin,
  tap,
  onMount,
}: {
  drive: React.RefObject<PointerDrive>
  tuning: MarbleHandTuning
  parked: boolean
  previewPressed: boolean
  origin: THREE.Vector3
  tap: MarbleHandTapUniforms
  onMount: (mesh: THREE.Mesh | null) => void
}) {
  useRestClock(marbleHandRestClock)
  const geometry = useMarbleHandGeometry()
  const support = useMemo(() => buildMarbleHandSupport(geometry), [geometry])
  const supportTransform = useMemo(() => new THREE.Matrix4(), [])
  const sculptureTransform = useMemo(() => new THREE.Matrix4().makeRotationFromEuler(
    new THREE.Euler(tuning.sculptureRoll, tuning.sculpturePitch, 0, 'YXZ'),
  ), [tuning.sculptureRoll, tuning.sculpturePitch])
  const group = useRef<THREE.Group>(null)
  const size = useThree((state) => state.size)
  const invalidate = useThree((state) => state.invalidate)
  const drumWake = useRef(0)
  // The overlay canvas draws on demand. A change to what the pose aims at is
  // a frame request; the pointer handlers in MarbleHand make their own.
  useEffect(() => { invalidate() }, [invalidate, parked, previewPressed, tuning])
  useEffect(() => () => clearTimeout(drumWake.current), [])
  // SAFETY: PixelPerfect narrows and configures this same authored
  // perspective camera. The z position is the scale term that compensates
  // the raised fingertip back onto its page-plane pointer coordinate.
  const camera = useThree((state) => state.camera) as THREE.PerspectiveCamera
  const pose = useRef<{ rx: number; ry: number; rz: number; z: number; x: number; y: number }>({
    rx: 0,
    ry: 0,
    rz: 0,
    z: tuning.heightPx,
    // NaN until the first frame reads the live rect.
    x: Number.NaN,
    y: Number.NaN,
  })
  // The drum keeps its own clock rather than reading the frame clock, so a
  // tap always begins on the first finger's rest rather than mid-roll.
  const tapState = useRef<MarbleHandTapState>({
    clockMs: 0,
    finishAtMs: null,
    gain: 0,
    springs: tap.uTapBend.value.map(() => ({ bend: 0, velocity: 0 })),
  })

  useCanvasFrame((_, delta) => {
    const node = group.current
    // Read live: R3F's size moves only on a resize or a scroll, and the
    // fingertip must sit on the client point as the canvas stands now.
    const view = getCanvasViewport(OVERLAY_CANVAS_ID)
    if (!node || !view) return
    const pointer = drive.current
    const state = pose.current
    const preview = parkedPoint(view.width, view.height)
    const x = parked ? preview.x : pointer.x - view.left
    const y = parked ? preview.y : pointer.y - view.top
    const pressed = previewPressed || (!parked && pointer.pressed)
    const { dx, dy } = stepPointer(state, x, y)
    const motion = tuning.motionEnabled && !parked

    const targetRx = motion
      ? THREE.MathUtils.clamp(dy * tuning.velocityTilt, -tuning.maxTilt, tuning.maxTilt)
      : 0
    const targetRy = motion
      ? THREE.MathUtils.clamp(-dx * tuning.velocityTilt, -tuning.maxTilt, tuning.maxTilt)
      : 0
    const targetRz = motion
      ? THREE.MathUtils.clamp((dx - dy) * tuning.velocityTilt * 0.35, -tuning.maxSpin, tuning.maxSpin)
      : 0
    const pitch = targetRx + (pressed ? tuning.pressPitch : 0)
    const lift = pressed ? tuning.pressHeightPx : tuning.heightPx
    state.rx = THREE.MathUtils.damp(state.rx, pitch, tuning.poseDamping, delta)
    state.ry = THREE.MathUtils.damp(state.ry, targetRy, tuning.poseDamping, delta)
    state.rz = THREE.MathUtils.damp(state.rz, targetRz, tuning.poseDamping, delta)
    state.z = THREE.MathUtils.damp(state.z, lift, tuning.poseDamping, delta)
    const poseResting = settleMarbleHandPose(state, { rx: pitch, ry: targetRy, rz: targetRz, z: lift }, dx !== 0 || dy !== 0)
    node.rotation.set(state.rx, state.ry, tuning.baseRotation + state.rz)
    supportTransform.makeRotationFromEuler(node.rotation).scale(node.scale).multiply(sculptureTransform)
    const height = tuning.keepAbovePage
      ? marbleHandSafeHeight(support, supportTransform, state.z)
      : state.z

    // Position is not damped. The geometry origin is the fingertip, so this
    // write is also the visible hotspot invariant.
    // PixelPerfect maps CSS pixels on z=0. The fingertip floats at state.z,
    // where perspective would push it away from the viewport centre. Pull
    // the world offset inward by the matching camera ratio so the projected
    // tip stays on the trusted pointer rather than merely near it.
    const pageToDepth = (camera.position.z - height) / camera.position.z
    node.position.set(
      (x - view.width / 2) * pageToDepth,
      (view.height / 2 - y) * pageToDepth,
      height,
    )
    origin.copy(node.position)

    const idleFor = performance.now() - pointer.movedAt
    const gestures = marbleHandGestures(tuning, motion, pressed, pointer, idleFor)
    const ambientOpen = marbleHandRestClock.rate() === 1
    const drumming = marbleHandDrumRuns(tapState.current, tuning, gestures.drumming, ambientOpen)
    const tapResting = driveMarbleHandTap(tapState.current, tap, tuning, delta * 1000,
      drumming, gestures.pinching)

    const resting = tapResting && poseResting
    clearTimeout(drumWake.current)
    if (!resting) invalidate()
    // A resting hand asks for no frames, so a timer requests the one that
    // starts the drum after tapIdleDelayMs of stillness. A clock at rest
    // starts no drum.
    else if (gestures.drumDueInMs !== null && marbleHandRestClock.active()) drumWake.current = window.setTimeout(invalidate, gestures.drumDueInMs)
  }, -1)

  const responsiveScale = size.width <= 700 ? tuning.scale * tuning.mobileScale : tuning.scale

  return (
    <group ref={group} name="marble-hand-pointer" scale={responsiveScale}>
      <mesh
        ref={onMount}
        name="marble-hand-sculpture"
        geometry={geometry}
        rotation={[tuning.sculptureRoll, tuning.sculpturePitch, 0, 'YXZ']}
        castShadow={tuning.shadowsEnabled}
        receiveShadow
        frustumCulled={false}
        raycast={IGNORE_RAYCAST}
        // The bend lives in uniform nodes inside each material, so this is
        // the gate's one readable copy of the live angles.
        userData={{ marbleHandTap: tap }}
      >
        <MarbleHandMaterial tuning={tuning} tap={tap} />
      </mesh>
    </group>
  )
}

// ── scene ─────────────────────────────────────────────────────────────

export function MarbleHandApp() {
  const page = useRef<HTMLElement>(null)
  // `live`: the reflection follows a page change from anywhere, not only one
  // the visitor made, as a page whose content arrives from data needs.
  const pageCapture = useElementCapture({ exclude: MARBLE_PAGE_CAPTURE_EXCLUDE, live: true })
  const reflection = useCaptureStatus(pageCapture).status
  const [overlayFailed, setOverlayFailed] = useState(false)
  const failOverlay = useCallback(() => setOverlayFailed(true), [])
  // Only the overlay draws the copy, so a failed overlay stops copying.
  const sheetRef = useCallback((sheet: HTMLElement | null) => {
    page.current = sheet
    pageCapture.ref(overlayFailed ? null : sheet)
  }, [pageCapture, overlayFailed])
  const origin = useMemo(() => new THREE.Vector3(0, 0, marbleHandTuning.heightPx), [])
  const capture = useMemo(createMarblePageCaptureState, [])
  const [hand, setHand] = useState<THREE.Mesh | null>(null)
  const [rendererLost, setRendererLost] = useState(false)
  const [handDrawn, setHandDrawn] = useState(false)
  const markHandDrawn = useCallback(() => setHandDrawn(true), [])
  const [tuning, setTuning] = useState<MarbleHandTuning>(marbleHandTuning)
  const [parked, setParked] = useState(false)
  const [previewPressed, setPreviewPressed] = useState(false)
  const [colorPaused, setColorPaused] = useState(false)
  const toggleColorMotion = useCallback(() => setColorPaused((paused) => !paused), [])
  const colorMotion = !colorPaused
  // oxlint-disable-next-line lab-scenes/no-window-size -- the catalogue sheet is sized to the window; the scene reads its own canvas size
  const [box, setBox] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }))
  const [selected, setSelected] = useState<MarbleHandThemeId>('waves')
  const tap = useMemo(createMarbleHandTapUniforms, [])
  const drive = useRef<PointerDrive>({
    // oxlint-disable-next-line lab-scenes/no-window-size -- a client-space seed for the pointer before the first move
    x: window.innerWidth * 0.7,
    // oxlint-disable-next-line lab-scenes/no-window-size -- a client-space seed for the pointer before the first move
    y: window.innerHeight * 0.48,
    pressed: false,
    pinching: false,
    movedAt: performance.now(),
  })
  // oxlint-disable-next-line lab-scenes/no-window-size -- a client-space seed for the pointer before the first move
  const lastPointer = useRef({ x: window.innerWidth * 0.7, y: window.innerHeight * 0.48 })
  // The overlay draws on demand, so every write to the drive asks it for a frame.
  const wakeOverlay = useRef(() => {})
  const park = useCallback((next: boolean) => {
    wakeOverlay.current()
    drive.current.pressed = false
    drive.current.pinching = false
    drive.current.movedAt = performance.now()
    if (!next) {
      drive.current.x = lastPointer.current.x
      drive.current.y = lastPointer.current.y
    }
    setParked(next)
  }, [])

  const pointerKnown = useMarbleHandPointer({ parked, drive, lastPointer, wakeOverlay })

  // A mouse stays where it is on the screen when the window changes size. A
  // hand that a finger left keeps its place on the sheet, so turning the
  // phone cannot leave it off screen.
  useLayoutEffect(() => {
    const measure = () => {
      // oxlint-disable-next-line lab-scenes/no-window-size -- the catalogue sheet is sized to the window
      const next = { width: window.innerWidth, height: window.innerHeight }
      if (!pointerKnown) {
        for (const point of [drive.current, lastPointer.current]) {
          point.x *= next.width / box.width
          point.y *= next.height / box.height
        }
        wakeOverlay.current()
      }
      setBox(next)
    }
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [box, pointerKnown])

  const choose = useCallback((id: MarbleHandThemeId) => {
    setSelected(id)
  }, [])

  // The browser cursor hides only once the hand is on screen and stands on
  // the pointer. A mounted mesh can wait on its model and pipelines for a
  // second after the page shows, and before the first pointer event the
  // hand stands at its resting point, not where the pointer is.
  const handReady = hand !== null && handDrawn && !rendererLost && !overlayFailed
  const handFollows = handReady && pointerKnown && !parked
  const content = useMemo(
    () => (
      <CataloguePage
        sheetRef={sheetRef}
        width={box.width}
        height={box.height}
        selected={selected}
        pointer={handFollows}
        colorMotion={colorMotion}
        tuning={tuning}
        onSelect={choose}
      />
    ),
    [box.height, box.width, choose, selected, handFollows, colorMotion, sheetRef, tuning],
  )
  const controls = showChrome ? (
    <MarbleHandTweaks
      tuning={tuning}
      theme={selected}
      onChange={setTuning}
      ready={handReady}
      unavailable={overlayFailed || rendererLost}
      parked={parked}
      onParked={park}
      previewPressed={previewPressed}
      onPreviewPressed={setPreviewPressed}
      colorMotion={colorMotion}
      onToggleColorMotion={toggleColorMotion}
      reflection={reflection}
    />
  ) : null

  return (
    <div className="mh-app" data-live={handReady || undefined} data-reflection-source={reflection}>
      {content}
      <MarbleOverlayBoundary onFailure={failOverlay}>
      <Loading onLoaded={markHandDrawn}>
      <SurfaceCanvas
        softwareRendering="allow"
        id={OVERLAY_CANVAS_ID}
        aria-hidden="true"
        pointerMode="surfaces"
        shadows={tuning.shadowsEnabled ? 'percentage' : false}
        dpr={[1, 2]}
        style={{ position: 'fixed', inset: 0, zIndex: 40 }}
        gl={{ alpha: true, antialias: true }}
        camera={PIXEL_CAMERA}
        // SurfaceCanvas remounts this scene on a new renderer after a loss,
        // so the next onCreated is the hand's restore.
        onRendererLost={() => setRendererLost(true)}
        onCreated={(state) => {
          state.gl.setClearAlpha(0)
          state.gl.toneMappingExposure = tuning.exposure
          wakeOverlay.current = () => state.invalidate()
          window.__r3f = state
          setRendererLost(false)
        }}
      >
        <PixelPerfect />
        <PublishPageCapture capture={pageCapture} target={capture} />
        <MarbleLighting tuning={tuning} />
        <MarbleHandEnvironment page={page} origin={origin} tuning={tuning} capture={capture} theme={selected} />
        <ShadowReceiver visible={tuning.shadowsEnabled} />
        <Suspense fallback={<LoadingPending label="hand model" />}>
            <MarblePointer
              drive={drive}
              tuning={tuning}
              parked={parked}
              previewPressed={previewPressed}
              origin={origin}
              tap={tap}
              onMount={setHand}
            />
        </Suspense>
        {hand ? <MarbleHandStroke hand={hand} tuning={tuning} tap={tap} /> : null}
      </SurfaceCanvas>
      </Loading>
      </MarbleOverlayBoundary>

      {controls}
    </div>
  )
}

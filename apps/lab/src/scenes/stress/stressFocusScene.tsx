// Stress focus scene — the focus fixture: cards, a far card, a Dial and the camera.
// Owns the recorder that fills the log, the camera rig that tweens toward each
// reframe, and the card surfaces the checks drive with keys.

import { useEffect, useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import { PerspectiveCamera } from 'three'
import {
  Dial, FocusGroup, FocusScene, SceneSurface, SURFACE_FOCUS_ATTRIBUTE, useCanvasFrame, useFocusNavPolicy,
  useFocusReframe, useFocusScene, useFocusSceneEvents,
  type NavPolicy,
} from '@petepetrash/munari'
import {
  CAMERA_DISTANCE, CAMERA_FOV, CARD_PIXELS, CARD_WORLD_HEIGHT, CARD_WORLD_WIDTH, DIAL_DETENTS, DIAL_ID, DIAL_LABEL, DIAL_Y,
  FAR_ID, FAR_X, GROUP_ATTRIBUTE, TWEEN_RATE, TWEEN_SETTLED, gridPosition, type FocusLog, type Layout,
} from './stressFocusModel'

function Recorder({ log }: { log: FocusLog }) {
  const scene = useFocusScene()
  const camera = useThree((state) => state.camera)
  const invalidate = useThree((state) => state.invalidate)
  useFocusSceneEvents((event) => { log.events.push(event) })
  useFocusReframe((request) => {
    log.requests.push(request)
    if (log.mode !== 'tween') return
    log.tweenTarget = request.object.getWorldPosition(request.object.position.clone()).x
    invalidate()
  })
  const policy = useMemo<NavPolicy>(() => ({
    canMove: (dir) => {
      log.asked.push(dir)
      return log.allowedDirections.has(dir)
    },
    nudge: (request) => { log.nudges.push({ dir: request.dir }) },
  }), [log])
  useFocusNavPolicy(policy)
  useEffect(() => {
    log.focusUnit = scene ? (groupId) => scene.focusUnit(groupId) : null
    log.camera = () => camera.position.x
    log.invalidate = invalidate
    return () => { log.focusUnit = null; log.camera = null; log.invalidate = null }
  }, [log, scene, camera, invalidate])
  return null
}

function CameraRig({ log }: { log: FocusLog }) {
  const get = useThree((state) => state.get)
  const invalidate = useThree((state) => state.invalidate)
  const scene = useFocusScene()
  useEffect(() => {
    const { camera } = get()
    if (!(camera instanceof PerspectiveCamera)) return
    camera.fov = CAMERA_FOV
    camera.position.set(0, 0, CAMERA_DISTANCE)
    camera.near = 0.1
    camera.far = 100
    camera.updateProjectionMatrix()
    invalidate()
  }, [get, invalidate])
  useCanvasFrame((state, delta) => {
    const target = log.tweenTarget
    if (target === null) return
    const { camera } = state
    const remaining = target - camera.position.x
    if (Math.abs(remaining) <= TWEEN_SETTLED) {
      camera.position.x = target
      log.tweenTarget = null
      scene?.syncProxyRects()
      return
    }
    camera.position.x += remaining * (1 - Math.exp(-TWEEN_RATE * delta))
    state.invalidate()
  })
  return null
}

function CardSource({ id }: { id: string }) {
  return (
    <div
      {...{ [GROUP_ATTRIBUTE]: id }}
      style={{ width: CARD_PIXELS[0], height: CARD_PIXELS[1], display: 'grid', placeItems: 'center', background: '#2a2d36', color: '#fff', font: '12px sans-serif' }}
    >
      <button type="button" {...{ [SURFACE_FOCUS_ATTRIBUTE]: `${id}-button` }}>{id}</button>
    </div>
  )
}

interface CardProps {
  readonly id: string
  readonly order: number
  readonly x: number
  readonly y: number
}

function FocusCard({ id, order, x, y }: CardProps) {
  return (
    <group position={[x, y, 0]}>
      <FocusGroup id={id} order={order}>
        <SceneSurface.Root name={`stress-focus-${id}`}>
          <SceneSurface.HTML size={CARD_PIXELS}><CardSource id={id} /></SceneSurface.HTML>
          <SceneSurface.Mesh alpha="opaque" name={`stress-focus-${id}`} placement="manual" geometry={<planeGeometry args={[CARD_WORLD_WIDTH, CARD_WORLD_HEIGHT]} />} />
        </SceneSurface.Root>
      </FocusGroup>
    </group>
  )
}

export function FocusFixture({ layout, log }: { layout: Layout; log: FocusLog }) {
  return (
    <FocusScene reframeMargin={0}>
      <CameraRig log={log} />
      <Recorder log={log} />
      {layout.ids.map((id, index) => {
        const [x, y] = gridPosition(index)
        return <FocusCard key={id} id={id} order={index} x={x} y={y} />
      })}
      <FocusCard id={FAR_ID} order={layout.cardCount} x={FAR_X} y={0} />
      <FocusGroup id={DIAL_ID} order={layout.cardCount + 1}>
        <Dial position={[0, DIAL_Y, 0]} detents={DIAL_DETENTS} focusLabel={DIAL_LABEL} valueText={(index) => `detent ${index}`} />
      </FocusGroup>
    </FocusScene>
  )
}

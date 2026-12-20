// Stress mapping three — the root binding components of the mapping fixture.
//
// Owns the camera calibrator, the marker meshes and the card Surface that the root phase
// renders.

import { useEffect, useLayoutEffect, type RefObject } from 'react'
import { useThree } from '@react-three/fiber'
import { PerspectiveCamera } from 'three'
import { cameraDistance, Surface, useSurfaceCaptureScale, useSurfaceHandle } from '@petepetrash/munari'
import { CARD_HEIGHT, CARD_WIDTH, StressCard, type CardRecord } from './stressCard'
import { MARKER_COLORS, MARKER_SIZE, ROOT_ID, type Marker, type SceneApi } from './stressMappingBase'

/** Fits the camera to the canvas the way the lab's pixel-perfect rigs do, so z = 0 is the canvas pixel for pixel. */
export function Calibrator({ fov, api }: { fov: number; api: RefObject<SceneApi | null> }) {
  const get = useThree((state) => state.get)
  const size = useThree((state) => state.size)
  const invalidate = useThree((state) => state.invalidate)
  useLayoutEffect(() => {
    const { camera } = get()
    if (!(camera instanceof PerspectiveCamera)) return
    const distance = cameraDistance(size.height, fov)
    camera.fov = fov
    camera.position.set(0, 0, distance)
    camera.near = 1
    camera.far = distance * 3
    camera.updateProjectionMatrix()
    invalidate()
  }, [get, size.height, fov, invalidate])
  useEffect(() => {
    api.current = {
      invalidate,
      renderer: get().gl,
      camera: () => {
        const { camera } = get()
        return camera instanceof PerspectiveCamera ? { fov: camera.fov, z: camera.position.z } : null
      },
    }
    return () => { api.current = null }
  }, [get, invalidate, api])
  return null
}

export function Markers({ markers, inScene }: { markers: readonly Marker[]; inScene: RefObject<readonly Marker[] | null> }) {
  const invalidate = useThree((state) => state.invalidate)
  useLayoutEffect(() => { inScene.current = markers }, [markers, inScene])
  useEffect(() => { invalidate() }, [markers, invalidate])
  return (
    <>
      {markers.map((marker, index) => (
        <mesh key={index} position={[marker.x, marker.y, marker.z]} renderOrder={1000}>
          <planeGeometry args={[MARKER_SIZE, MARKER_SIZE]} />
          <meshBasicMaterial color={MARKER_COLORS[marker.color]} transparent depthTest={false} depthWrite={false} toneMapped={false} />
        </mesh>
      ))}
    </>
  )
}

export interface RootCardProps {
  readonly index: number
  readonly record: CardRecord
  readonly resolution: number | undefined
  readonly cells: RefObject<(HTMLDivElement | null)[]>
  readonly scale: RefObject<readonly [number, number] | null>
  readonly presentations: RefObject<(string | null)[]>
}

export function RootCard({ index, record, resolution, cells, scale, presentations }: RootCardProps) {
  const handle = useSurfaceHandle(`mapping-${index}`)
  const captureScale = useSurfaceCaptureScale(handle)
  useEffect(() => {
    if (index === 0) scale.current = captureScale
  }, [index, captureScale, scale])
  return (
    <div className="stress-cell" ref={(element) => { cells.current[index] = element }} style={{ width: CARD_WIDTH, height: CARD_HEIGHT }}>
      <Surface surface={handle} canvasId={ROOT_ID} inScene resolution={resolution} onPresentationChange={(presentation) => { presentations.current[index] = presentation }}>
        <StressCard index={index} color="before" record={record} />
      </Surface>
    </div>
  )
}

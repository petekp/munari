// Workspace opening view — which panels the room's opening camera shows, so
// that only those hold the room's reveal.
//
// The law: three skips a mesh whose bounding sphere lies outside the camera's
// frustum, and a SceneSurface that never draws never presents, so it stays
// owed to its <Loading> (decisions.md #82). A panel outside the opening view
// joins its own `independent` boundary instead of the room's. Which panels the
// opening camera shows depends on the canvas's aspect ratio, so the set follows
// resizes until the room's boundary has loaded.
//
// The fault: at 1440×900, 18 of the 33 panels sat outside the opening view,
// never drew, and held the room to its 4 s late notice, throttled or not
// (m2, 2026-12-13).
//
// Ownership: Workspace.tsx renders <OpeningView> inside the room's boundary
// and passes each panel its entry; the panels own their boundaries.

import { useLayoutEffect, useMemo } from 'react'
import * as THREE from 'three'
import { useThree } from '@react-three/fiber'
import { useLoadingStatus } from '@petepetrash/munari'
import type { ArcSlot } from './recipe/arcLayout'

export interface CameraPose {
  readonly position: THREE.Vector3
  readonly target: THREE.Vector3
}

/** One character per slot, '1' where the pose's frustum meets the panel's bounding sphere, as three tests it before a draw. */
function slotsInView(slots: readonly ArcSlot[], panelRadius: number, lens: THREE.PerspectiveCamera, aspect: number, pose: CameraPose): string {
  const eye = new THREE.PerspectiveCamera(lens.fov, aspect, lens.near, lens.far)
  eye.position.copy(pose.position)
  eye.lookAt(pose.target)
  eye.updateMatrixWorld()
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse))
  const sphere = new THREE.Sphere(new THREE.Vector3(), panelRadius)
  return slots.map((slot) => {
    sphere.center.fromArray(slot.position)
    return frustum.intersectsSphere(sphere) ? '1' : '0'
  }).join('')
}

/** Reports which slots the opening pose shows, as a string of '1' and '0', until the enclosing <Loading> has loaded. */
export function OpeningView({ slots, panelRadius, pose, onChange }: {
  readonly slots: readonly ArcSlot[]
  readonly panelRadius: number
  readonly pose: CameraPose
  readonly onChange: (inView: string) => void
}) {
  const camera = useThree((s) => s.camera)
  const width = useThree((s) => s.size.width)
  const height = useThree((s) => s.size.height)
  const loaded = useLoadingStatus().status === 'loaded'
  const inView = useMemo(() => {
    if (!(camera instanceof THREE.PerspectiveCamera) || height === 0) return null
    return slotsInView(slots, panelRadius, camera, width / height, pose)
  }, [slots, panelRadius, camera, width, height, pose])
  useLayoutEffect(() => {
    if (!loaded && inView !== null) onChange(inView)
  }, [loaded, inView, onChange])
  return null
}

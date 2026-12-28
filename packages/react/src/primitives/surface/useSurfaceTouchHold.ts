// Surface touch hold — a three.js presenter's share of its canvas's touch
// arbiter (`surfaceTouchAction.ts`).
//
// Ownership: this hook says which content the presenter hears presses for and
// what it covers, and asks for a check after each frame it draws. SurfaceMesh
// records the presses on its content, and surfaceControlPress.ts those on its
// controls.

import { useEffect, useRef, type RefObject } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { Box3, Matrix4, type Mesh } from 'three'
import { captureEngine, type PointerRoute } from '@munari/core'
import { libraryFrame } from '../libraryFrame'
import { useLatest } from '../useLatest'
import { followControlPresses } from './surfaceControlPress'
import { boxCover, meshCover } from './surfaceMeshLanding'
import type { SurfacePointerEvents } from './surfaceMeshProps'
import { hasControl } from './surfaceOcclusion'
import { holdSurfaceTouch, type SurfaceTouchHold } from './surfaceTouchAction'

interface SurfaceTouchHoldInputs {
  readonly meshRef: RefObject<Mesh | null>
  readonly pointerEvents: SurfacePointerEvents
  /** The content this presenter relays presses to now, or null while the page or nothing takes them. */
  readonly content: () => HTMLElement | null
  readonly route: () => PointerRoute
}

export function useSurfaceTouchHold({ meshRef, pointerEvents, content, route }: SurfaceTouchHoldInputs): RefObject<SurfaceTouchHold | null> {
  const canvas = useThree((state) => state.gl.domElement)
  const get = useThree((state) => state.get)
  const holdRef = useRef<SurfaceTouchHold | null>(null)
  const contentRef = useLatest(pointerEvents === 'none' ? () => null : content)
  const routeRef = useLatest(route)
  useEffect(() => {
    const hold = holdSurfaceTouch(canvas, {
      content: () => contentRef.current(),
      control() {
        const mesh = meshRef.current
        if (!mesh || !hasControl(get(), mesh)) return null
        return captureEngine().native ? 'page' : 'canvas'
      },
      isRelayed: () => routeRef.current() !== 'native',
      cover(width, height) {
        const mesh = meshRef.current
        if (!mesh) return null
        const { camera } = get()
        const projectScreen = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        // A control can stand out past the card's edge.
        if (hasControl(get(), mesh)) return boxCover(new Box3().setFromObject(mesh), projectScreen, width, height)
        return meshCover(mesh, projectScreen, width, height)
      },
    })
    holdRef.current = hold
    const stopFollowing = followControlPresses(canvas, meshRef, get, hold)
    return () => {
      stopFollowing()
      holdRef.current = null
      hold.dispose()
    }
  }, [canvas, meshRef, contentRef, routeRef, get])
  useFrame(libraryFrame(() => holdRef.current?.drew()))
  return holdRef
}

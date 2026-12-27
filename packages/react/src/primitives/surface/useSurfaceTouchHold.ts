// Surface touch hold — a three.js presenter's share of its canvas's touch
// arbiter (`surfaceTouchAction.ts`).
//
// Ownership: this hook says which content the presenter hears presses for and
// what it covers, and asks for a check after each frame it draws. SurfaceMesh
// records the presses.

import { useEffect, useRef, type RefObject } from 'react'
import { useFrame, type RootState } from '@react-three/fiber'
import { Matrix4, type Mesh } from 'three'
import { useLatest } from '../useLatest'
import { meshCover } from './surfaceMeshLanding'
import type { SurfacePointerEvents } from './surfaceMeshProps'
import { holdSurfaceTouch, type SurfaceTouchHold } from './surfaceTouchAction'

interface SurfaceTouchHoldInputs {
  readonly canvas: HTMLCanvasElement
  readonly meshRef: RefObject<Mesh | null>
  readonly pointerEvents: SurfacePointerEvents
  /** The content this presenter relays presses to now, or null while the page or nothing takes them. */
  readonly content: () => HTMLElement | null
  readonly get: () => RootState
}

export function useSurfaceTouchHold({ canvas, meshRef, pointerEvents, content, get }: SurfaceTouchHoldInputs): RefObject<SurfaceTouchHold | null> {
  const holdRef = useRef<SurfaceTouchHold | null>(null)
  const contentRef = useLatest(content)
  useEffect(() => {
    if (pointerEvents === 'none') return
    const hold = holdSurfaceTouch(canvas, {
      content: () => contentRef.current(),
      cover(width, height) {
        const mesh = meshRef.current
        if (!mesh) return null
        const { camera } = get()
        return meshCover(mesh, new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), width, height)
      },
    })
    holdRef.current = hold
    return () => {
      holdRef.current = null
      hold.dispose()
    }
  }, [canvas, meshRef, pointerEvents, contentRef, get])
  useFrame(() => holdRef.current?.drew())
  return holdRef
}

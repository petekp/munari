// Relay hover — the hover one three.js presenter gives its content, and the end
// of it when the card leaves a mouse that does not move.
//
// The law: content is hovered only while its card is under the pointer. React
// Three Fiber looks for the pointer only at a pointer event, so a card that an
// animation or the camera moves away sends no `onPointerOut`, and a card that
// unmounts sends none either. This module ends both. While the content is
// hovered, a frame that moved the card on the screen asks the card's own hit
// region again. A frame that did not move it keeps Fiber's answer.
//
// The fault: the content kept its hover styles until the mouse moved, and the
// document's wheel listener (`trackWheel` in core) would have outlived the
// card.
//
// Limits: a card that arrives under a still mouse is hovered at the next move,
// and a scene mesh that moves in front of a still card ends no hover.
//
// Ownership: core holds the hover. This module knows which presenter relayed
// it, because one source can have several. Fiber still tells the app's own
// `onPointerOut` at the next pointer event.

import { useEffect, useMemo, type RefObject } from 'react'
import type { RootState } from '@react-three/fiber'
import * as THREE from 'three'
import { clearPointerState, forwardPointer, hasRelayedHover, lastPointerPlace } from '@munari/core'
import { relayReaches } from './surfacePointerReading'
import type { SurfaceSourceRuntime } from './surfaceSourceRuntime'

export interface RelayHover {
  /** `forwardPointer`, which also records this presenter as the one that hovers. */
  readonly forward: typeof forwardPointer
  /** Ends the hover if the card has moved away from the pointer. */
  readonly step: () => void
  readonly end: () => void
}

interface DrawnView {
  readonly camera: THREE.Camera
  readonly gl: { readonly domElement: HTMLCanvasElement }
}

const hoveredBy = new WeakMap<HTMLElement, RelayHover>()
const raycaster = new THREE.Raycaster()
const clip = new THREE.Matrix4()

function readClip(mesh: THREE.Object3D, camera: THREE.Camera, out: THREE.Matrix4) {
  return out.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mesh.matrixWorld)
}

export function createRelayHover(readMesh: () => THREE.Mesh | null, get: () => DrawnView): RelayHover {
  const checkedClip = new THREE.Matrix4()
  let root: HTMLElement | null = null

  const isHovering = () => root !== null && hoveredBy.get(root) === hover && hasRelayedHover(root)

  const hover: RelayHover = {
    forward(el, u, v, kind, sample) {
      const result = forwardPointer(el, u, v, kind, sample)
      const mesh = readMesh()
      if (!result || kind === 'cancel' || !mesh) return result
      root = el
      hoveredBy.set(el, hover)
      // The pose this event was aimed at: the last one drawn.
      readClip(mesh, get().camera, checkedClip)
      return result
    },
    step() {
      const mesh = readMesh()
      if (!mesh || !isHovering()) return
      const { camera, gl } = get()
      camera.updateMatrixWorld()
      mesh.updateWorldMatrix(true, false)
      if (readClip(mesh, camera, clip).equals(checkedClip)) return
      const place = lastPointerPlace()
      if (!place || place.sample.buttons !== 0) return
      checkedClip.copy(clip)
      if (!relayReaches({ mesh, camera, glCanvas: gl.domElement }, raycaster, place.x, place.y)) hover.end()
    },
    end() {
      if (root && isHovering()) {
        clearPointerState(root)
        get().gl.domElement.style.cursor = ''
      }
      root = null
    },
  }
  return hover
}

export function useRelayHover(
  runtime: SurfaceSourceRuntime | null,
  meshRef: RefObject<THREE.Mesh | null>,
  get: () => RootState,
): RelayHover {
  const hover = useMemo(() => createRelayHover(() => meshRef.current, get), [meshRef, get])
  useEffect(() => hover.end, [hover, runtime])
  return hover
}

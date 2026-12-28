// Relay hover — the hover one three.js presenter gives its content, and the end
// of it when the presenter unmounts.
//
// The law: content is hovered only while its card is under the pointer. A card
// that moves is surfacePointerLook.ts's to find. A card that unmounts sends no
// `onPointerOut`, so this module ends its hover.
//
// The fault: the content kept its hover styles until the mouse moved, and the
// document's wheel listener (`trackWheel` in core) would have outlived the
// card.
//
// Ownership: core holds the hover. This module knows which presenter relayed
// it, because one source can have several.

import { useEffect, useMemo, type RefObject } from 'react'
import type * as THREE from 'three'
import { clearPointerState, forwardPointer, hasRelayedHover } from '@munari/core'
import { noteRelayed } from './surfacePointerLook'
import type { SurfaceSourceRuntime } from './surfaceSourceRuntime'

export interface RelayHover {
  /** `forwardPointer`, which also records this presenter as the one that hovers. */
  readonly forward: typeof forwardPointer
  readonly end: () => void
}

interface DrawnView {
  readonly gl: { readonly domElement: HTMLCanvasElement }
}

const hoveredBy = new WeakMap<HTMLElement, RelayHover>()

export function createRelayHover(readMesh: () => THREE.Mesh | null, get: () => DrawnView): RelayHover {
  let root: HTMLElement | null = null

  const isHovering = () => root !== null && hoveredBy.get(root) === hover && hasRelayedHover(root)

  const hover: RelayHover = {
    forward(el, u, v, kind, sample) {
      const result = forwardPointer(el, u, v, kind, sample)
      const mesh = readMesh()
      if (!result || kind === 'cancel' || !mesh) return result
      root = el
      hoveredBy.set(el, hover)
      noteRelayed(get().gl.domElement, mesh, u, v, hover.end)
      return result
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

/** The relay hover of one presenter, ended when the presenter or its source goes. */
export function useRelayHover(
  runtime: SurfaceSourceRuntime | null,
  meshRef: RefObject<THREE.Mesh | null>,
  get: () => DrawnView,
): RelayHover {
  const hover = useMemo(() => createRelayHover(() => meshRef.current, get), [meshRef, get])
  useEffect(() => hover.end, [hover, runtime])
  return hover
}

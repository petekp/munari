import { createContext, use } from 'react'
import type * as THREE from 'three'

// FrameSurface's child context. The retained-HTML Surface API has its own
// context in surface/surfaceContext.ts. The advanced entry exports this
// module's texture hook as useFrameTexture.
//
// Texture availability is React state because child layout effects can run
// before FrameSurface creates its runtime.
export interface SurfaceContextValue {
  texture: THREE.CanvasTexture | null
}

export const SurfaceContext = createContext<SurfaceContextValue | null>(null)

/**
 * The texture of the enclosing `<FrameSurface material="none">`, exported from
 * `/advanced` as `useFrameTexture`. Null on the first render, until Munari has
 * made the texture; the mesh is not drawn until then. It does not wait for your
 * first `publish()`.
 */
export function useSurfaceTexture(): THREE.CanvasTexture | null {
  const ctx = use(SurfaceContext)
  if (!ctx) throw new Error('useFrameTexture must be used inside a <FrameSurface>')
  return ctx.texture
}

// Finish card and stage drawn by Munari's Three.js binding, so the page can show
// a finish on either renderer.
//
// The law: the page draws with `/gpu` unless asked for Three.js, so this
// module loads on demand and nothing else in the scene imports
// `@petepetrash/munari`.

import type { ReactNode } from 'react'
import { Surface, SurfaceCanvas, type SurfaceFinish, type SurfaceLighting } from '@petepetrash/munari'

interface ThreeSurfaceProps {
  readonly canvasId: string
  readonly inScene: boolean
  readonly finish: SurfaceFinish
  readonly children: ReactNode
}

export function ThreeSurface({ canvasId, inScene, finish, children }: ThreeSurfaceProps) {
  return <Surface canvasId={canvasId} inScene={inScene} finish={finish}>{children}</Surface>
}

/** The canvas lies over the cards, which stay page elements beside it. */
export function ThreeStage({ canvasId, lighting, children }: { readonly canvasId: string; readonly lighting: SurfaceLighting; readonly children: ReactNode }) {
  return (
    <>
      {children}
      <SurfaceCanvas softwareRendering="allow" id={canvasId} pointerMode="surfaces" style={{ position: 'absolute', inset: 0, zIndex: 1 }} lighting={lighting} />
    </>
  )
}

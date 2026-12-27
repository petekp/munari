// The four cards on the three.js entry.

import { Surface, SurfaceCanvas, createSurfaceLight, type SurfaceLighting } from '@petepetrash/munari'
import type { RendererKit } from './main'

const key = createSurfaceLight()
const LIGHTING: SurfaceLighting = { key }
const EDGE_LIGHT = {}

export const kit: RendererKit = {
  Card: ({ inScene, lit, onShown, children }) => (
    <Surface canvasId="edge-light-neighbours" inScene={inScene} edgeLight={lit ? EDGE_LIGHT : undefined}
      onPresentationChange={(presentation) => onShown(presentation === 'scene')}>
      {children}
    </Surface>
  ),
  Canvas: () => <SurfaceCanvas id="edge-light-neighbours" camera={{ fov: 75 }} lighting={LIGHTING} style={{ position: 'fixed', inset: 0 }} />,
  moveLight: (x, y) => key.set({ x, y }),
}

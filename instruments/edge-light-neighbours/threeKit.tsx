// The four cards on the three.js entry.

import { Surface, SurfaceCanvas, createSurfaceLight, edgeLight, type SurfaceLighting } from '@petepetrash/munari'
import type { RendererKit } from './main'

const key = createSurfaceLight()
const LIGHTING: SurfaceLighting = { key }
const LIT = [edgeLight()]

export const kit: RendererKit = {
  Card: ({ inScene, lit, onShown, children }) => (
    <Surface canvasId="edge-light-neighbours" inScene={inScene} effects={lit ? LIT : undefined}
      onPresentationChange={(presentation) => onShown(presentation === 'scene')}>
      {children}
    </Surface>
  ),
  Canvas: () => <SurfaceCanvas id="edge-light-neighbours" camera={{ fov: 75 }} lighting={LIGHTING} style={{ position: 'fixed', inset: 0 }} />,
  moveLight: (x, y) => key.set({ x, y }),
}

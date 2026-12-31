// The four cards on the `/gpu` entry.

import { Surface, SurfaceCanvas, createSurfaceLight, edgeLight, type SurfaceLighting } from '@petepetrash/munari/gpu'
import type { RendererKit } from './main'

const key = createSurfaceLight()
const LIGHTING: SurfaceLighting = { key }
const EFFECTS = [edgeLight()]

export const kit: RendererKit = {
  Card: ({ inScene, lit, onShown, children }) => (
    <Surface canvasId="edge-light-neighbours" inScene={inScene} effects={lit ? EFFECTS : undefined}
      onPresentationChange={(presentation) => onShown(presentation === 'scene')}>
      {children}
    </Surface>
  ),
  Canvas: () => <SurfaceCanvas id="edge-light-neighbours" lighting={LIGHTING} style={{ position: 'fixed', inset: 0 }} />,
  moveLight: (x, y) => key.set({ x, y }),
}

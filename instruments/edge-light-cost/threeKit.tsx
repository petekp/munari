// The four cards on the three.js entry.

import { Surface, SurfaceCanvas, createSurfaceLight, edgeLight, type SurfaceLighting } from '@petepetrash/munari'
import type { RendererKit } from './main'

const key = createSurfaceLight()
const LIGHTING: SurfaceLighting = { key }
const LIT = [edgeLight()]

export const kit: RendererKit = {
  Card: ({ inScene, lit, onScene, children }) => (
    <Surface canvasId="edge-light-cost" inScene={inScene} effects={lit ? LIT : undefined}
      onPresentationChange={(presentation) => { if (presentation === 'scene') onScene() }}>
      {children}
    </Surface>
  ),
  Canvas: ({ onReady }) => (
    <SurfaceCanvas id="edge-light-cost" camera={{ fov: 75 }} frameloop="always" lighting={LIGHTING} onCreated={onReady} style={{ position: 'fixed', inset: 0 }} />
  ),
  moveLight: (x, y) => key.set({ x, y }),
}

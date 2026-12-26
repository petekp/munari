// The four cards on the `/gpu` entry.

import { Surface, SurfaceCanvas, createSurfaceLight, type SurfaceLighting } from '@petepetrash/munari/gpu'
import type { RendererKit } from './main'

const key = createSurfaceLight()
const LIGHTING: SurfaceLighting = { key }
const EDGE_LIGHT = {}

export const kit: RendererKit = {
  Card: ({ inScene, lit, onScene, children }) => (
    <Surface canvasId="edge-light-cost" inScene={inScene} edgeLight={lit ? EDGE_LIGHT : undefined}
      onPresentationChange={(presentation) => { if (presentation === 'scene') onScene() }}>
      {children}
    </Surface>
  ),
  Canvas: ({ onReady }) => (
    <SurfaceCanvas id="edge-light-cost" frameloop="always" lighting={LIGHTING} onReady={onReady} style={{ position: 'fixed', inset: 0 }} />
  ),
  moveLight: (x, y) => key.set({ x, y }),
}

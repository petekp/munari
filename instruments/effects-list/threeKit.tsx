// The card on the three.js entry: an edge light and the key ring. It stays on
// the page's plane, since three.js has no page shadow to show its height.

import { Surface, SurfaceCanvas, createSurfaceLight, edgeLight, type SurfaceLighting } from '@petepetrash/munari'
import { addedEffects } from './addedEffects'
import { THREE_ADDED } from './threeAdded'
import { keyRing } from './threeKeyRing'
import type { RendererKit } from './main'

const LIGHTING: SurfaceLighting = { key: createSurfaceLight({ x: 440, y: 130 }) }
const EFFECTS = [edgeLight(), keyRing({ color: [1, 0.72, 0.3] }), ...addedEffects(THREE_ADDED)]

export const kit: RendererKit = {
  Card: ({ inScene, hasEffects, onShown, children }) => (
    <Surface canvasId="effects-list" inScene={inScene} effects={hasEffects ? EFFECTS : []}
      onPresentationChange={(presentation) => onShown(presentation === 'scene')}>
      {children}
    </Surface>
  ),
  Canvas: () => <SurfaceCanvas id="effects-list" camera={{ fov: 75 }} lighting={LIGHTING} style={{ position: 'fixed', inset: 0 }} />,
  flatten: async () => {},
}

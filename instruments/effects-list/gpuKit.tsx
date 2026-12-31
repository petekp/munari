// The card on the `/gpu` entry: a page shadow, an edge light and the key ring.

import { Surface, SurfaceCanvas, createSurfaceLight, edgeLight, pageShadow, requestGpuFrame, type SurfaceLighting } from '@petepetrash/munari/gpu'
import { addedEffects } from './addedEffects'
import { brokenRing, keyRing } from './keyRing'
import type { RendererKit } from './main'

const LIGHTING: SurfaceLighting = { key: createSurfaceLight({ x: 440, y: 130 }) }
const EFFECTS = [pageShadow({ opacity: 0.6, blur: 16 }), edgeLight(), keyRing({ color: [1, 0.72, 0.3] }), ...addedEffects({ broken: brokenRing({}) })]
const ALTITUDE_PX = 24
const STEP_PX = 0.8

let isRising = false
let altitude = 0
let onFlat = () => {}

export const kit: RendererKit = {
  Card: ({ inScene, hasEffects, onShown, children }) => (
    <Surface canvasId="effects-list" inScene={inScene} effects={hasEffects ? EFFECTS : []}
      onFrame={({ basePose, presentation, setPose }) => {
        if (presentation !== 'scene') return false
        altitude = Math.min(Math.max(altitude + (isRising ? STEP_PX : -STEP_PX), 0), ALTITUDE_PX)
        setPose({ ...basePose, z: basePose.z + altitude })
        if (altitude === 0) onFlat()
        return isRising ? altitude < ALTITUDE_PX : altitude > 0
      }}
      onPresentationChange={(presentation) => {
        isRising = presentation === 'scene'
        onShown(presentation === 'scene')
      }}>
      {children}
    </Surface>
  ),
  Canvas: () => <SurfaceCanvas id="effects-list" lighting={LIGHTING} style={{ position: 'fixed', inset: 0 }} />,
  flatten: () => new Promise((resolve) => {
    onFlat = resolve
    isRising = false
    requestGpuFrame('effects-list')
  }),
}

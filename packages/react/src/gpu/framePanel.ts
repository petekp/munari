// Frame panel — `lighting.panel` as the frame uniforms carry it to the finishes.
//
// The law: only a canvas with a panel downloads this. The dynamic driver
// entry loads gpuGeometry.ts up front, so the panel's math there cost every
// such page 0.6 KB (gate:payload, 2026-12-26).
//
// Ownership: reflectedPanel.ts resolves the panel for both renderers, and
// `SurfacePanelUniforms` (packages/cli/src/reflectedPanelAuthor.ts) states the
// layout written here. gpuEngine.ts loads this module and clears the slot.

import { resolvePanel, type PanelCanvas } from '../primitives/surface/reflectedPanel'
import type { ReflectedPanel } from '../primitives/surface/surfaceLight'
import type { ViewportState } from './host'

/** Writes `given` into a frame's tail, from float `at`. */
export function writePanel(
  tail: Float32Array<ArrayBuffer>,
  at: number,
  viewport: PanelCanvas & Pick<ViewportState, 'cameraX' | 'cameraY' | 'cameraZ'>,
  given: ReflectedPanel,
): void {
  const panel = resolvePanel(given, viewport, { x: viewport.cameraX, y: viewport.cameraY, distance: viewport.cameraZ })
  tail.set([...panel.right, panel.halfWidth, ...panel.up, panel.halfHeight, ...panel.toward, 1, ...panel.radiance, panel.fade], at)
}

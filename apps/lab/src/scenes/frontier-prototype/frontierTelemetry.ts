// Pure frontier telemetry — split
// from `frontierStage.tsx` so `@petepetrash/munari/gpu` variants import zero Three.js.

export type FrontierVariantId = 'cmdk' | 'letterpress' | 'peel' | 'patchbay' | 'bounce'

export interface FrontierTelemetry {
  rendersTotal: number
  rendersLastSecond: number
  lastFrameMs: number
  activeSurfaces: number
  dpr: number
}

export const frontierTelemetry: FrontierTelemetry = {
  rendersTotal: 0,
  rendersLastSecond: 0,
  lastFrameMs: 0,
  activeSurfaces: 0,
  dpr: 1,
}

type HudListener = () => void
const hudListeners = new Set<HudListener>()

export function subscribeFrontierHud(fn: HudListener): () => void {
  hudListeners.add(fn)
  return () => {
    hudListeners.delete(fn)
  }
}

export function notifyFrontierHud(): void {
  for (const fn of hudListeners) fn()
}

export function resetFrontierFrameCounters(): void {
  frontierTelemetry.rendersTotal = 0
  frontierTelemetry.rendersLastSecond = 0
  frontierTelemetry.lastFrameMs = 0
  notifyFrontierHud()
}

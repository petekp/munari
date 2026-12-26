// Genie's camera — z = 0 is the viewport and one world unit is one CSS px,
// so a flat sheet covers exactly the page box it replaces. The window
// captures are cut at the canvas's own device scale, so a sheet at rest
// draws one texel per device pixel.

import { useSurfaceDevicePixelRatio } from '@petepetrash/munari'
import { PixelPerfect as PixelCamera } from '../../lib/PixelPerfect'

export const FOV = 42

export const GENIE_CANVAS_ID = 'genie'

export const CANVAS_DPR: [number, number] = [1, 2]

/** The device scale the canvas draws at, for this display, following it when the display changes. */
export function useCanvasScale(): number {
  return Math.min(CANVAS_DPR[1], Math.max(CANVAS_DPR[0], useSurfaceDevicePixelRatio()))
}

/** The step a window's place rounds to, as a CSS length: one CSS px where that
 *  is a whole number of device pixels, else one device pixel. At a scale of
 *  1.5 a whole CSS px can be half a device pixel. */
export function usePlacementGrid(): string {
  const dpr = useSurfaceDevicePixelRatio()
  return Number.isInteger(dpr) ? '1px' : `${1 / dpr}px`
}

export function PixelPerfect() {
  return <PixelCamera fov={FOV} />
}

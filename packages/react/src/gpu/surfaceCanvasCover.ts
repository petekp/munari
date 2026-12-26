// Surface canvas cover — whether a Surface's draws reach the canvas, for the
// tick that emits them.
//
// The law: a card is culled only once everything it draws, its shadow, pad and
// edge light included, falls outside the canvas, and never while the page still
// shows its copy there. A card held on the page that covers none of the canvas
// draws write-free, so it cannot release the page (decisions.md #111).
//
// Ownership: `surfaceTick.ts` asks before it emits a Surface's draws;
// `surfaceLanding.ts` compares the covers.

import { landingCover, landingPageBox } from './surfaceLanding'
import type { ViewportState } from './host'
import type { SurfacePose } from './surfaceDom'
import type { SurfaceRuntime } from './surfaceRuntimeTypes'

function isOffscreenPose(
  pose: SurfacePose,
  size: readonly [number, number],
  apron: number,
  hasShadow: boolean,
  viewport: ViewportState,
): boolean {
  if ((pose.z ?? 0) !== 0) return false
  const halfExtent =
    Math.hypot(size[0] * Math.abs(pose.sx ?? 1), size[1] * Math.abs(pose.sy ?? 1)) * 0.5 +
    apron +
    (hasShadow ? 128 : 16)
  return (
    pose.x + halfExtent < -viewport.width / 2 ||
    pose.x - halfExtent > viewport.width / 2 ||
    pose.y + halfExtent < -viewport.height / 2 ||
    pose.y - halfExtent > viewport.height / 2
  )
}

// A Surface whose page copy still shows on the canvas keeps its draws in the frame, so it takes part in the landing law
// and its wait clock runs on (decisions.md #111).
export function culledOffCanvas<T>(
  surface: SurfaceRuntime<T>, pose: SurfacePose, pageRect: DOMRect | null, apron: readonly [number, number], viewport: ViewportState,
): boolean {
  if (surface.crossing.phase !== 'gl') return false
  if (!isOffscreenPose(pose, surface.props.size, Math.max(...apron, surface.gpu.edgeLight?.reach ?? 0), Boolean(surface.gpu.shadow), viewport)) return false
  return !(surface.pageHeld && landingPageBox(pageRect, viewport))
}

// A draw that covers none of the canvas shows nothing, so it cannot be the color draw that releases the page: it stays
// write-free and the page copy stands in until the Surface draws where it shows (decisions.md #111).
export function heldCover<T>(surface: SurfaceRuntime<T>, mvp: Float32Array, apron: readonly [number, number], viewport: ViewportState) {
  if (!surface.pageHeld) return { cover: null, heldOffCanvas: false }
  const [width, height] = surface.props.size
  const cover = landingCover(mvp, width + 2 * apron[0], height + 2 * apron[1], viewport)
  return { cover, heldOffCanvas: cover === null }
}

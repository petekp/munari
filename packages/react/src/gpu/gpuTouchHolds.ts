// GPU touch holds — each /gpu Surface's share of its canvas's touch arbiter
// (`surfaceTouchAction.ts`).
//
// Ownership: this module says which content each registered Surface hears
// presses for and what it covers. The pointer gate records the presses and
// calls `sync` after each drawn frame, which is when a Surface registers,
// leaves or changes what it hears.

import { projectedCover, type ClipCorner, type LandingRect } from '@munari/core'
import { holdSurfaceTouch, type SurfaceTouchHold } from '../primitives/surface/surfaceTouchAction'
import { hostInternals, type GpuHost, type RegisteredSurface } from './host'
import { mat4Multiply } from './math'

export interface GpuTouchHolds {
  sync(): void
  of(surface: RegisteredSurface): SurfaceTouchHold | undefined
  dispose(): void
}

function surfaceCover(host: GpuHost, surface: RegisteredSurface, width: number, height: number): LandingRect | null {
  const bounds = surface.geometry()?.bounds
  if (!bounds) return null
  const mvp = mat4Multiply(host.viewport.viewProj, surface.worldMat())
  const { minX, minY, minZ, maxX, maxY, maxZ } = bounds
  const corners = Array.from({ length: 8 }, (_, i): ClipCorner => {
    const x = i & 1 ? maxX : minX, y = i & 2 ? maxY : minY, z = i & 4 ? maxZ : minZ
    const row = (at: number) => (mvp[at] ?? 0) * x + (mvp[at + 4] ?? 0) * y + (mvp[at + 8] ?? 0) * z + (mvp[at + 12] ?? 0)
    return [row(0), row(1), row(3)]
  })
  return projectedCover(corners, width, height)
}

export function createGpuTouchHolds(host: GpuHost, canvas: HTMLCanvasElement, isRelayed: (surface: RegisteredSurface) => boolean): GpuTouchHolds {
  const holds = new Map<RegisteredSurface, SurfaceTouchHold>()
  const hold = (surface: RegisteredSurface) => holdSurfaceTouch(canvas, {
    content: () => (surface.hears() && surface.pointerEvents() !== 'none' ? surface.element() : null),
    isRelayed: () => isRelayed(surface),
    cover: (width, height) => surfaceCover(host, surface, width, height),
  })
  const sync = () => {
    const registered = new Set(hostInternals.get(host)?.surfaces.values())
    for (const [surface, held] of holds) {
      if (registered.has(surface)) continue
      holds.delete(surface)
      held.dispose()
    }
    for (const surface of registered) if (!holds.has(surface)) holds.set(surface, hold(surface))
    for (const held of holds.values()) held.drew()
  }
  sync()
  return {
    sync,
    of: (surface) => holds.get(surface),
    dispose() {
      for (const held of holds.values()) held.dispose()
      holds.clear()
    },
  }
}

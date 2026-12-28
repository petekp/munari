// Previous mesh — where each Surface stood in the frame on screen, while a
// newer draw waits for its paint.
//
// The law: a draw moves a Surface's mesh before the browser shows that draw.
// Until the next animation frame, the pointer is over the frame before it, so
// the hit test reads that frame's mesh and pose. At the next animation frame
// it reads the latest ones, whether or not another draw follows. A second draw
// in one animation frame keeps what the first one kept.
//
// The fault: the hit test read the mesh of the latest `onFrame`. On
// gpu-studio's fisheye queue, 108 of 109 presses and releases that could tell
// the two frames apart hit a row that was not on screen
// (probe:gpu-hit-frame, Apple M2, 23 Dec 2026).
//
// Cost: a drawn Surface keeps two matrices. While its vertices move it also
// keeps one copy of them, 12 bytes each, and drops it when they stop. On the
// fisheye's 9,156 vertices that is 110 kB and a median 2.5 µs a frame.
//
// The camera moves with the scroll (canvasCamera.ts), so the hit test also
// keeps the one that drew the frame on screen.
//
// Limits: only the mesh, the pose and the camera are the earlier frame's. Draw order, the
// content and its pointer settings are the latest. A scene that writes
// `geometry.positions` itself, without `deform()`, has already overwritten
// them on its first moving frame, so that frame hits the latest mesh. A draw
// made between animation frames is taken as shown one frame too early.
//
// Ownership: `gpuEngine.ts` brackets each draw, `surfaceTick.ts` announces a
// deform's first write, and `gpuSurfaceHit.ts` reads the result.

import type { Aabb, Mat4 } from './math'
import type { RegisteredSurface, ViewportState, ViewMapping } from './host'
import type { GpuGeometry, GpuRenderer } from './gpuGeometry'

/** What a ray needs of one Surface's mesh. */
export interface HitMesh {
  readonly viewMapping?: ViewMapping | null
  readonly positions: Float32Array
  readonly uvs: Float32Array
  readonly indices: Uint32Array
  readonly bounds: Aabb
  readonly deformed: boolean
  readonly worldMat: Mat4
  readonly invWorldMat: Mat4
}

/** What casting a ray, or placing a point on the canvas, needs of a camera. */
export type HitCamera = Pick<ViewportState, 'cameraX' | 'cameraY' | 'cameraZ' | 'viewProj' | 'invViewProj'>

export interface PreviousMeshDraw {
  /** The canvas moved within its page box with this draw, so an earlier mesh does not fit it. */
  readonly canvasMoved: boolean
  readonly viewport: HitCamera & Pick<ViewportState, 'width'>
  readonly framePending: () => boolean
  /** Runs once a draw that moved a Surface is on screen, unless another draw is pending. */
  readonly onSettled: () => void
}

export interface PreviousMeshes {
  /** Before the Surfaces tick: keeps the mesh each one's last draw left. */
  beginDraw(draw: PreviousMeshDraw, surfaces: readonly RegisteredSurface[]): void
  /** Before a deform's first write to a Surface's positions. */
  beforeWrite(id: string): void
  /** After the draw is submitted, with the Surfaces it showed. */
  endDraw(surfaces: ReadonlyMap<string, RegisteredSurface>, shown: Iterable<string>): void
  /** The mesh on screen, or null when that is the latest one. */
  onScreen(id: string): HitMesh | null
  /** The camera of the frame on screen, while a draw from another place waits for its paint. */
  cameraOnScreen(): HitCamera | null
}

interface DrawnSurface {
  geometry: GpuGeometry
  positionsVersion: number
  readonly worldMat: Mat4
  readonly invWorldMat: Mat4
  positionsCopy: Float32Array | null
  kept: HitMesh | null
  /** Whether `kept` is on screen: the latest draw moved the Surface away from it. */
  held: boolean
}

function keep(surface: DrawnSurface, latest: RegisteredSurface): void {
  const { geometry, worldMat, invWorldMat } = surface
  if (surface.positionsCopy?.length !== geometry.positions.length) surface.positionsCopy = null
  surface.positionsCopy?.set(geometry.positions)
  worldMat.set(latest.worldMat())
  invWorldMat.set(latest.invWorldMat())
  surface.kept = {
    viewMapping: latest.viewMapping?.(),
    positions: surface.positionsCopy ?? geometry.positions,
    uvs: geometry.uvs, indices: geometry.indices, bounds: geometry.bounds, deformed: latest.deformed(), worldMat, invWorldMat,
  }
}

function firstDraw(geometry: GpuGeometry): DrawnSurface {
  return {
    geometry, positionsVersion: geometry.positionsVersion,
    worldMat: new Float32Array(16), invWorldMat: new Float32Array(16),
    positionsCopy: null, kept: null, held: false,
  }
}

function createHitCamera() {
  return { cameraX: 0, cameraY: 0, cameraZ: 0, viewProj: new Float32Array(16), invViewProj: new Float32Array(16) }
}

function copyCamera(to: ReturnType<typeof createHitCamera>, { cameraX, cameraY, cameraZ, viewProj, invViewProj }: HitCamera): void {
  Object.assign(to, { cameraX, cameraY, cameraZ })
  to.viewProj.set(viewProj)
  to.invViewProj.set(invViewProj)
}

function createPreviousMeshes(): PreviousMeshes {
  const drawn = new Map<string, DrawnSurface>()
  const lastCamera = createHitCamera()
  const keptCamera = createHitCamera()
  let cameraHeld = false
  let width = 0
  let drawnAt: CSSNumberish | null = null
  let awaitsPaint = false

  /** Returns whether the hit test moves to a newer mesh. */
  const showLatest = () => {
    let moved = cameraHeld
    cameraHeld = false
    for (const surface of drawn.values()) {
      moved ||= surface.held
      surface.held = false
    }
    return moved
  }

  const awaitPaint = ({ framePending, onSettled }: Pick<PreviousMeshDraw, 'framePending' | 'onSettled'>) => {
    requestAnimationFrame(() => {
      // A caller that asks for its next frame before it draws has drawn first in this one.
      if (document.timeline.currentTime === drawnAt) return awaitPaint({ framePending, onSettled })
      awaitsPaint = false
      const moved = showLatest()
      if (framePending()) return
      for (const surface of drawn.values()) {
        surface.positionsCopy = null
        surface.kept = null
      }
      if (moved) onSettled()
    })
  }

  return {
    beginDraw(next, surfaces) {
      const { currentTime } = document.timeline
      if (currentTime !== drawnAt) showLatest()
      drawnAt = currentTime
      const { viewport } = next
      if (next.canvasMoved || viewport.width !== width || viewport.cameraZ !== lastCamera.cameraZ) {
        drawn.clear()
        cameraHeld = false
      } else if (!cameraHeld && (viewport.cameraX !== lastCamera.cameraX || viewport.cameraY !== lastCamera.cameraY)) {
        copyCamera(keptCamera, lastCamera)
        cameraHeld = true
      }
      width = viewport.width
      copyCamera(lastCamera, viewport)
      for (const latest of surfaces) {
        const surface = drawn.get(latest.id)
        if (surface && !surface.held) keep(surface, latest)
      }
      if (awaitsPaint) return
      awaitsPaint = true
      awaitPaint(next)
    },
    beforeWrite(id) {
      const surface = drawn.get(id)
      if (!surface?.kept || surface.kept.positions !== surface.geometry.positions) return
      surface.positionsCopy = surface.geometry.positions.slice()
      surface.kept = { ...surface.kept, positions: surface.positionsCopy }
    },
    endDraw(surfaces, shown) {
      const undrawn = new Set(drawn.keys())
      for (const id of shown) {
        const latest = surfaces.get(id)
        const geometry = latest?.geometry()
        if (!latest || !geometry) continue
        const surface = drawn.get(id) ?? firstDraw(geometry)
        drawn.set(id, surface)
        undrawn.delete(id)
        const sameGeometry = surface.geometry === geometry
        const reshaped = sameGeometry && surface.positionsVersion !== geometry.positionsVersion
        surface.geometry = geometry
        surface.positionsVersion = geometry.positionsVersion
        const { kept } = surface
        if (surface.held || !kept) continue
        const overwritten = reshaped && kept.positions === geometry.positions
        if (overwritten) {
          surface.positionsCopy = geometry.positions.slice()
          continue
        }
        const worldMat = latest.worldMat()
        surface.held = !sameGeometry || reshaped || kept.viewMapping !== latest.viewMapping?.() || kept.worldMat.some((value, index) => value !== worldMat[index])
        if (reshaped) continue
        surface.positionsCopy = null
        if (sameGeometry) surface.kept = { ...kept, positions: geometry.positions }
      }
      for (const id of undrawn) drawn.delete(id)
    },
    onScreen(id) {
      const surface = drawn.get(id)
      return surface?.held ? surface.kept : null
    },
    cameraOnScreen: () => (cameraHeld ? keptCamera : null),
  }
}

const rendererMeshes = new WeakMap<GpuRenderer, PreviousMeshes>()

export function previousMeshesFor(renderer: GpuRenderer): PreviousMeshes {
  const existing = rendererMeshes.get(renderer)
  if (existing) return existing
  const created = createPreviousMeshes()
  rendererMeshes.set(renderer, created)
  return created
}

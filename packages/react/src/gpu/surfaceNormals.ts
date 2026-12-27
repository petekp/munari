// Surface normals — when a Surface's plane gets its directions
// (planeNormals.ts), and how long its lift waits for them.
//
// The law: a plane never writes color with part of its directions. While a
// Surface lifts, the canvas shows nothing of it, so they may take several
// frames, and the lift waits until they are whole. In the scene they are
// whole in the frame that draws them.
//
// The fault, 2026-12-27: worked out in one frame, they took up to 14.7 ms for
// one plane of the materials page on an M2.
//
// Ownership: surfaceTick.ts calls both functions. meshWork.ts owns how much a
// frame may spend.

import { CURRENT_CAPTURE_WAIT_MS } from '@munari/core'
import type { SurfaceFrame } from './host'
import { takeLateLift } from './meshWork'
import { fillPlaneAttributes, planeAttributesWhole } from './planeAttributes'
import type { SurfaceRuntime } from './surfaceRuntimeTypes'
import type { GpuGeometry, GpuMaterial } from './webgpu'

// A plane resized on every frame of its lift, or bent on every one and too large to finish in it, never holds whole
// directions when a frame starts. After this wait it lifts, and its first draw in the scene fills them in one go. The
// wait for a current capture may use the same time while the shader still compiles, so this one starts with the first
// frame that lacks a direction (decisions.md #65).
const NORMALS_WAIT_MS = CURRENT_CAPTURE_WAIT_MS

// A frame that an app steps by hand gets all of them, because settleGpuFrames takes every step inside one browser frame.
export function fillNormals<T>(surface: SurfaceRuntime<T>, geo: GpuGeometry, mat: GpuMaterial, frame: SurfaceFrame): void {
  const lifting = surface.crossing.phase === 'lifting'
  // Read before the fill, because a plane that is replaced between every two frames is whole after each one.
  const wasWhole = planeAttributesWhole(geo, mat.extraAttributes)
  fillPlaneAttributes(geo, mat.extraAttributes, lifting && !frame.stepped)
  if (wasWhole) surface.gpu.normalsPendingSinceMs = null
  else surface.gpu.normalsPendingSinceMs ??= frame.nowMs
}

/** Whether a lift may leave the page now. Ask it last: a late lift takes the frame's only turn. */
export function normalsReady<T>(surface: SurfaceRuntime<T>, mat: GpuMaterial | null, nowMs: number): boolean {
  const { geo, normalsPendingSinceMs } = surface.gpu
  if (!mat || !geo || planeAttributesWhole(geo, mat.extraAttributes)) return true
  return normalsPendingSinceMs !== null && nowMs - normalsPendingSinceMs >= NORMALS_WAIT_MS && takeLateLift()
}

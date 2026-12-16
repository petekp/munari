// GPU host controls — the public reads and manual steps an app or a probe
// makes on a mounted `@petepetrash/munari/gpu` canvas by its `canvasId`.
//
// The law: each control finds its host through `gpuCanvasHosts` and acts on
// none when the name matches no mounted canvas, so a call made before the
// canvas mounts or after it unmounts reports zeros and changes nothing.
//
// Ownership: `host.ts` owns the host and its internals; this module reads
// them and drives `frameloop="manual"` steps.

import { gpuCanvasHosts, hostInternals, type GpuHost } from './host'
import { measureCanvasViewport, type CanvasViewport } from '../primitives/surface/canvasViewport'

export interface GpuHostStats {
  readonly renderCount: number
  readonly workClaims: number
  readonly elapsedMs: number
  /**
   * A frame was asked for and is not drawn yet. It can wait for the GPU to
   * finish earlier frames (decisions.md #116), so a canvas with no work
   * claims and an unchanged render count is idle only when this is false.
   */
  readonly framePending: boolean
}

export interface GpuStepResult {
  readonly stepped: boolean
  readonly renderCount: number
  readonly elapsedMs: number
  readonly workClaims: number
}

export interface GpuSettleResult {
  readonly steps: number
  readonly settled: boolean
  readonly renderCount: number
  readonly elapsedMs: number
  readonly workClaims: number
}

/** Frame and work counters for a mounted `@petepetrash/munari/gpu` host. */
export function getGpuHostStats(canvasId = ''): GpuHostStats {
  const host = gpuCanvasHosts.named(canvasId)
  return {
    renderCount: host?.renderCount ?? 0,
    workClaims: host?.workClaims() ?? 0,
    elapsedMs: host?.elapsedMs ?? 0,
    framePending: host ? (hostInternals.get(host)?.framePending() ?? false) : false,
  }
}

/**
 * The `canvasId` canvas's client rect as it stands now, its device pixel
 * ratio and its camera distance. With no `canvasId`, the only mounted canvas.
 * Null while that canvas has no renderer or no area, or when the name matches
 * no mounted canvas or several. A pointer
 * handler maps a client point into that canvas's scene with `screenToPlane`
 * and this viewport, as `onFrame` does with `ctx.viewport`. The rect is read
 * from the canvas element, which the scroll window translates, so a canvas
 * that moved since its last draw is read where it stands.
 */
export function getCanvasViewport(canvasId = ''): CanvasViewport | null {
  const host = gpuCanvasHosts.live(canvasId)
  if (!host?.renderer || !host.canvas) return null
  return measureCanvasViewport(host.canvas, host.viewport.fov, host.viewport.dpr)
}

/** Triggers a test device loss on a mounted `canvasId` host; returns false if none is active. */
export function simulateGpuDeviceLoss(canvasId = ''): boolean {
  const renderer = gpuCanvasHosts.named(canvasId)?.renderer
  if (!renderer) return false
  renderer.simulateDeviceLoss()
  return true
}

/** Schedules a render frame for an idle `demand` host (e.g. when external state wakes `onFrame`). */
export function requestGpuFrame(canvasId = ''): void {
  gpuCanvasHosts.named(canvasId)?.invalidate()
}

function finiteNonNegative(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? Math.max(0, value) : fallback
}

function finiteMaxSteps(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) ? Math.max(1, Math.floor(value)) : 240
}

function buildSettleResult(steps: number, settled: boolean, host?: GpuHost): GpuSettleResult {
  return {
    steps,
    settled,
    renderCount: host?.renderCount ?? 0,
    elapsedMs: host?.elapsedMs ?? 0,
    workClaims: host?.workClaims() ?? 0,
  }
}

/** Advances a `frameloop="manual"` host synchronously by `dtMs` milliseconds. */
export function stepGpuFrame(canvasId = '', dtMs = 1000 / 60): GpuStepResult {
  const host = gpuCanvasHosts.named(canvasId)
  const internal = host ? hostInternals.get(host) : undefined
  const stepped = Boolean(internal?.manualStepper?.(finiteNonNegative(dtMs, 0)))
  return {
    stepped,
    renderCount: host?.renderCount ?? 0,
    elapsedMs: host?.elapsedMs ?? 0,
    workClaims: host?.workClaims() ?? 0,
  }
}

/** Repeatedly steps a `frameloop="manual"` host until all work claims settle or `maxSteps` is hit. */
export function settleGpuFrames(
  canvasId = '',
  options?: { readonly dtMs?: number; readonly maxSteps?: number },
): GpuSettleResult {
  const host = gpuCanvasHosts.named(canvasId)
  const stepper = host ? hostInternals.get(host)?.manualStepper : undefined
  if (!host || !stepper) return buildSettleResult(0, false, host)
  const dtMs = finiteNonNegative(options?.dtMs, 16)
  const maxSteps = finiteMaxSteps(options?.maxSteps)
  let steps = 0
  let lastOk = false
  do {
    lastOk = stepper(dtMs)
    if (!lastOk) break
    steps += 1
  } while (steps < maxSteps && host.workClaims() > 0)
  return buildSettleResult(steps, steps > 0 && lastOk && host.workClaims() === 0, host)
}

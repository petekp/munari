// Stress motion logs — the records the cells write and the checks read.
//
// Owns the per-card drive log, the carried-motion log, the frame-step log and the rigs that hand them to the checks.

import type { RefObject } from 'react'
import type { SurfaceProgress, SurfaceStatus } from '@petepetrash/munari'
import type { StressContext } from './stressHarness'
import type { RestClock } from '@petepetrash/munari'

export type Destination = 'scene' | 'page'

export interface DriveLog {
  lastTarget: Destination | null
  steps: number
  scenePresentedSteps: number
}

export interface Logs {
  readonly drive: DriveLog[]
  readonly progress: (SurfaceProgress | null)[]
  readonly seen: { min: number; max: number }[]
  readonly status: (SurfaceStatus | null)[]
  readonly motion: ({ get(): number } | null)[]
  readonly motionSeen: { min: number; max: number }[]
  paused: boolean
}

export function createLogs(count: number): Logs {
  return {
    drive: Array.from({ length: count }, () => ({ lastTarget: null, steps: 0, scenePresentedSteps: 0 })),
    progress: Array.from({ length: count }, () => null),
    seen: Array.from({ length: count }, () => ({ min: 1, max: 0 })),
    status: Array.from({ length: count }, () => null),
    motion: Array.from({ length: count }, () => null),
    motionSeen: Array.from({ length: count }, () => ({ min: 1, max: 0 })),
    paused: false,
  }
}

export function sampleReaders(logs: Logs): () => void {
  let running = true
  const tick = () => {
    if (!running) return
    logs.progress.forEach((reader, index) => {
      const seen = logs.seen[index]
      if (!reader || !seen) return
      const value = reader.get()
      seen.min = Math.min(seen.min, value)
      seen.max = Math.max(seen.max, value)
    })
    logs.motion.forEach((reader, index) => {
      const seen = logs.motionSeen[index]
      if (!reader || !seen) return
      const value = reader.get()
      seen.min = Math.min(seen.min, value)
      seen.max = Math.max(seen.max, value)
    })
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  return () => { running = false }
}

export interface CarriedLog {
  applied: number | null
  applyCount: number
  readonly values: { value: number; presentation: string | null }[]
  readonly pairs: { applied: number | null; sampled: number }[]
  reading: boolean
  sample: (() => number) | null
}

export function createCarriedLog(): CarriedLog {
  return { applied: null, applyCount: 0, values: [], pairs: [], reading: false, sample: null }
}

export interface StepLog {
  recording: boolean
  readonly steps: number[]
}

export interface SceneApi {
  invalidate(): void
  readonly renderer: { render(...args: never[]): void }
}

export interface Rig {
  readonly ctx: StressContext
  readonly count: number
  readonly logs: Logs
  readonly setRequests: (requests: readonly boolean[]) => void
  readonly requested: RefObject<readonly boolean[]>
}

export interface CarriedRig {
  readonly ctx: StressContext
  readonly clock: RestClock
  readonly log: CarriedLog
  readonly setRequested: (requested: boolean) => void
  readonly presentation: () => string | null
}

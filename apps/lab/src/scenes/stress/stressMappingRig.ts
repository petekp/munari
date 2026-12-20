// Stress mapping rig — what the checks are handed and the faults they collect.
//
// Owns the rig shape, the fault buckets of each phase, and the refit and edge helpers both
// phases use.

import { type RefObject } from 'react'
import { type CardRecord } from './stressCard'
import { type StressContext } from './stressHarness'
import { REFITS_PER_PRESSURE, type Arrangement, type Marker, type SceneApi } from './stressMappingBase'
import { edgeFaults } from './stressMappingEdges'
import { type DeviceFrame } from './stressScenePixels'

export interface Rig {
  readonly ctx: StressContext
  readonly count: number
  readonly records: readonly CardRecord[]
  readonly cells: RefObject<(HTMLDivElement | null)[]>
  readonly ownCanvas: () => HTMLCanvasElement | null
  readonly refit: (index: number) => Arrangement | null
  readonly sceneApi: RefObject<SceneApi | null>
  readonly presentations: RefObject<(string | null)[]>
  readonly scale: RefObject<readonly [number, number] | null>
  readonly setMarkers: (markers: readonly Marker[]) => void
  readonly setResolution: (resolution: number | undefined) => void
}

export interface RootFaults {
  readonly viewport: string[]
  readonly ratio: string[]
  readonly inverse: string[]
  readonly carry: string[]
  readonly marker: string[]
  readonly edge: string[]
}

export interface GpuFaults {
  readonly viewport: string[]
  readonly inverse: string[]
  readonly edge: string[]
  readonly snap: string[]
}

export function refitCount(rig: Rig): number {
  return REFITS_PER_PRESSURE * rig.ctx.pressure
}

/** The camera's own field of view while the canvas is refit each frame; the settled reads compare against the arrangement's. */
export function liveFov(rig: Rig): number | null {
  return rig.sceneApi.current?.camera()?.fov ?? null
}

export async function rapidRefits(rig: Rig, read: () => string | null, into: string[]): Promise<void> {
  for (let step = 0; step < refitCount(rig) && !rig.ctx.signal.aborted; step++) {
    const arrangement = rig.refit(step + 1)
    await rig.ctx.frames(1)
    const fault = arrangement && read()
    if (fault) into.push(`refit ${step}: ${fault}`)
  }
}

export function checkEdges(rig: Rig, frame: DeviceFrame | null, label: string, into: string[]): void {
  if (!frame) return void into.push(`${label}: no frame drew`)
  rig.records.forEach((_, index) => {
    const cell = rig.cells.current[index]?.getBoundingClientRect()
    if (!cell) return void into.push(`card ${index} has no cell`)
    into.push(...edgeFaults(frame, cell, index).map((fault) => `${label}: ${fault}`))
  })
}

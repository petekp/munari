// Stress materials (three.js) phases — reading the tiles while their materials
// change.
//
// Ownership: these read the canvas the section draws and return what they
// saw; the section reports the checks.

import type { WebGPURenderer } from 'three/webgpu'
import { nextFrame, type StressSectionProps } from './stressHarness'
import {
  BLANK_BELOW, CALM_CHANGES, CALM_PAUSE_MS, CORNER_PROBE_INSET, FAINT_LEVELS, FINISH_MIN_DISTANCE, LAND_LIMIT_MS, LAND_TOLERANCE,
  type Look, lookAt, MASKED, READY_LIMIT_MS, SETTLE_LIMIT_MS, SWITCH_EVERY_FRAMES, TILE_SIZE, TRANSLUCENT_LAND,
} from './stressMaterialsThreeConstants'
import {
  brightest, countBlockingBuilds, countMaterialChanges, distanceFromBlack, pipelineDevice, watchScreenDraws, type BlockingBuilds,
} from './stressMaterialsThreeReads'
import { type CanvasRead } from './stressPixels'
import { tileCenter } from './stressTileGrid'

export interface Rig {
  readonly gl: WebGPURenderer
  readonly canvas: HTMLCanvasElement
  readonly count: number
  readonly faintIndex: number
}

export function centerOfTile(rig: Rig, read: CanvasRead, tile: number) {
  const { x, y } = tileCenter(tile, rig.canvas.getBoundingClientRect())
  return read(x, y)
}

export function showsLook(pixel: readonly number[]): boolean {
  return brightest(pixel) >= BLANK_BELOW || distanceFromBlack(pixel) >= FINISH_MIN_DISTANCE
}

export async function waitForFirstLooks(rig: Rig, ctx: StressSectionProps['ctx']): Promise<boolean> {
  let latest: CanvasRead | null = null
  const stop = watchScreenDraws(rig.gl, rig.canvas, (read) => { latest = read })
  const deadline = performance.now() + READY_LIMIT_MS
  try {
    while (performance.now() < deadline && !ctx.signal.aborted) {
      await nextFrame()
      const read = latest
      if (read && Array.from({ length: rig.count }, (_, tile) => centerOfTile(rig, read, tile)).every(showsLook)) return true
    }
    return false
  } finally {
    stop()
  }
}

export interface Switching {
  readonly sampledFrames: number
  readonly blankFrames: readonly string[]
  readonly blockingBuilds: BlockingBuilds | null
}

export interface Phase {
  readonly calm: number
  readonly switches: number
}

/** Runs `body` while counting blocking builds and watching each drawn frame for a tile that shows the backdrop. */
export async function watchSwitching(rig: Rig, body: (at: (label: string) => void) => Promise<void>): Promise<Switching> {
  const device = pipelineDevice(rig.gl)
  const stopCounting = device ? countBlockingBuilds(device) : null
  const blankFrames: string[] = []
  const seen = new Set<number>()
  let sampledFrames = 0
  let where = 'start'
  const stopWatching = watchScreenDraws(rig.gl, rig.canvas, (read) => {
    sampledFrames++
    for (let tile = 0; tile < rig.count; tile++) {
      {
        const px = centerOfTile(rig, read, tile)
        const g = globalThis as unknown as { __early?: string[] }
        if (/^switch [1-6]$/.test(where)) (g.__early ??= []).push(`PX@${where.slice(7)}/tile${tile}:b${brightest(px)}:d${distanceFromBlack(px).toFixed(0)}`)
      }
      if (showsLook(centerOfTile(rig, read, tile))) seen.add(tile)
      else if (seen.has(tile)) blankFrames.push(`${where} tile ${tile} HOLDS ${((globalThis as unknown as { __holdLog?: Map<string, string[]> }).__holdLog?.get(`stress-materials-${tile}`) ?? []).join(' ')}`)
    }
  })
  try {
    await body((label) => { where = label; (globalThis as unknown as { __where?: string }).__where = label })
  } finally {
    stopWatching()
  }
  return { sampledFrames, blankFrames, blockingBuilds: stopCounting ? stopCounting() : null }
}

export interface CalmRun extends Switching {
  /** Each calm change whose material replacements had not all drawn by the limit, as `calm change N: K of M`. */
  readonly unlanded: readonly string[]
  /** Each mesh whose material changed more than once in one calm change, as `calm change N: mesh changed K times (its states)`. */
  readonly repeatedChanges: readonly string[]
  /** For each calm change, ms from the change to the last mesh's last material change. */
  readonly settleMs: readonly number[]
  /** Main-thread ms inside each screen draw during the calm changes. */
  readonly drawMs: readonly number[]
}

// Looks whose tile gets a new material at every calm change: each calm change
// gives an encoded tile its own node material variant, and each step of a
// finish tile's calm finishes changes the finish layers (aluminum's
// anisotropy, lacquer's coat, paper's fiber), which builds a new material.
const REPLACED_EACH_CALM: ReadonlySet<Look> = new Set<Look>(['encoded-masked', 'finish'])

// A calm change is counted once every material it replaces has drawn, not
// after a fixed pause. The finish material is replaced only once the new
// finish's layer code and environment are ready, and the finish-version-bump
// fault writes into the old material only while it waits. On the hosted
// runner's software adapter that wait outlasted the 1.1 s pause: in 5 of 12
// traced runs the new material had not drawn by the count, so the count saw
// only the fault's version move and passed (CI run 50690414036, 2026-12-20).
// The pause stays as the floor, so changes stay a churn window apart. A
// change that does not land ends the calm changes, so the section reports it
// inside its own time limit.
export async function calmChanges(rig: Rig, ctx: StressSectionProps['ctx'], setPhase: (phase: Phase) => void): Promise<CalmRun> {
  const replacing = Array.from({ length: rig.count }, (_, tile) => lookAt(tile, 0)).filter((look) => REPLACED_EACH_CALM.has(look)).length
  const unlanded: string[] = []
  const repeatedChanges: string[] = []
  const settleMs: number[] = []
  const drawMs: number[] = []
  const counter = countMaterialChanges(rig.gl)
  try {
    while (counter.screenDraws() === 0 && !ctx.signal.aborted) await ctx.frames(1)
    counter.take()
    const switching = await watchSwitching(rig, async (at) => {
      for (let calm = 1; calm <= CALM_CHANGES && !ctx.signal.aborted; calm++) {
        at(`calm change ${calm}`)
        setPhase({ calm, switches: 0 })
        await ctx.sleep(CALM_PAUSE_MS)
        const deadline = performance.now() + LAND_LIMIT_MS
        while (counter.replaced() < replacing && performance.now() < deadline && !ctx.signal.aborted) await ctx.frames(1)
        if (counter.replaced() < replacing) {
          unlanded.push(`calm change ${calm}: ${counter.replaced()} of ${replacing}`)
          break
        }
        const counted = counter.take()
        for (const [mesh, states] of counted.changes) {
          if (states.length > 2) repeatedChanges.push(`calm change ${calm}: ${mesh} changed ${states.length - 1} times (${states.join(' → ')})`)
        }
        settleMs.push(Math.max(0, ...counted.lastChangeMs.values()))
        drawMs.push(...counted.drawMs)
      }
    })
    return { ...switching, unlanded, repeatedChanges, settleMs, drawMs }
  } finally {
    counter.stop()
  }
}

export function churnSwitches(rig: Rig, ctx: StressSectionProps['ctx'], total: number, setPhase: (phase: Phase) => void): Promise<Switching> {
  return watchSwitching(rig, async (at) => {
    for (let step = 1; step <= total && !ctx.signal.aborted; step++) {
      at(`switch ${step}`)
      setPhase({ calm: CALM_CHANGES, switches: step })
      await ctx.frames(SWITCH_EVERY_FRAMES)
    }
  })
}

export interface LookFaults {
  readonly landed: string[]
  readonly corners: string[]
  readonly bodies: string[]
  readonly faint: string[]
}

export function readLooks(rig: Rig, read: CanvasRead, switches: number): LookFaults {
  const faults: LookFaults = { landed: [], corners: [], bodies: [], faint: [] }
  const box = rig.canvas.getBoundingClientRect()
  for (let tile = 0; tile < rig.count; tile++) {
    const look = lookAt(tile, switches)
    const center = tileCenter(tile, box)
    const pixel = read(center.x, center.y)
    if (look === 'finish') {
      if (distanceFromBlack(pixel) < FINISH_MIN_DISTANCE) faults.bodies.push(`tile ${tile} read rgba(${pixel.join(', ')})`)
      continue
    }
    const farthest = Math.max(...[0, 1, 2].map((channel) => Math.abs((pixel[channel] ?? 0) - TRANSLUCENT_LAND)))
    if (farthest > LAND_TOLERANCE || pixel[3] !== 255) faults.landed.push(`tile ${tile} ${look} read rgba(${pixel.join(', ')})`)
    if (!MASKED.has(look)) continue
    const corner = read(center.x - TILE_SIZE / 2 + CORNER_PROBE_INSET, center.y - TILE_SIZE / 2 + CORNER_PROBE_INSET)
    if (brightest(corner) >= BLANK_BELOW) faults.corners.push(`tile ${tile} ${look} corner read rgba(${corner.join(', ')})`)
  }
  const dot = tileCenter(rig.faintIndex, box)
  const faintPixel = read(dot.x, dot.y)
  if (brightest(faintPixel) < FAINT_LEVELS) faults.faint.push(`faint tile read rgba(${faintPixel.join(', ')})`)
  return faults
}

export function noFaults(faults: LookFaults): boolean {
  return faults.landed.length + faults.corners.length + faults.bodies.length + faults.faint.length === 0
}

/** Reads every tile once the switching has stopped, until the last look is drawn or the limit passes. */
export async function settleLooks(rig: Rig, ctx: StressSectionProps['ctx'], switches: number): Promise<LookFaults> {
  let faults: LookFaults = { landed: ['no frame drawn'], corners: [], bodies: [], faint: [] }
  const deadline = performance.now() + SETTLE_LIMIT_MS
  while (performance.now() < deadline && !ctx.signal.aborted) {
    const stop = watchScreenDraws(rig.gl, rig.canvas, (read) => { faults = readLooks(rig, read, switches) })
    try {
      await ctx.frames(2)
    } finally {
      stop()
    }
    if (noFaults(faults)) break
  }
  return faults
}

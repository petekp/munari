// Handoff plan — which recorded images a handoff comparison reads.
//
// The law: a handoff is judged on page frames, never on image times. The
// reference is the image of the last page frame before the hold changed; it is
// compared with the images of the next `window` page frames, the first frames
// the other presenter shows. Every one of those page frames must appear in an
// image, or the recording is refused as incomplete: a missed frame is missing
// evidence, and it is where a blank or shifted copy would hide.
//
// The hold marker numbers its changes. Several changes between two consecutive
// page frames landed in one frame, as when two Surfaces hand off together, and
// are judged as one handoff over all their regions. Several changes across a
// skipped page frame cannot be placed, so the recording is refused.
//
// The planner reads only what the strips show; run.mjs owns the pixels.

import { IncompleteScreencastError } from '../screencastCoverage.ts'

export interface HandoffReading {
  /** The page frame the image shows, or null when the clock strip is unreadable. */
  readonly pageFrame: number | null
  /** [held, change number] from the hold marker, or null when it is unreadable. */
  readonly hold: readonly [number, number] | null
}

/** 'exchange' is one frame in which as many Surfaces left the scene as entered it. */
export type HandoffDirection = 'page-to-scene' | 'scene-to-page' | 'exchange'

export interface PlannedHandoff {
  /** 1-based numbers of the first and last hold change that landed in this frame. */
  readonly firstChange: number
  readonly change: number
  readonly direction: HandoffDirection
  /** Image index of the last page frame before the change. */
  readonly reference: number
  /** Image indexes of the page frames after it, one image per page frame. */
  readonly compared: readonly number[]
}

const MARKER_CHANGES = 16

interface PlanImage { readonly index: number; readonly pageFrame: number; readonly held: number; readonly change: number }

// One image per page frame, each with the running count of hold changes.
function readImages(readings: readonly HandoffReading[]): PlanImage[] {
  const first = readings.findIndex(reading => reading.pageFrame !== null && reading.hold !== null)
  if (first < 0) throw new IncompleteScreencastError('No recorded image shows both the page clock and the hold marker')
  const images: PlanImage[] = []
  for (let index = first; index < readings.length; index++) {
    const { pageFrame, hold } = readings[index] ?? {}
    if (pageFrame == null || !hold) throw new IncompleteScreencastError(`Recorded image ${index} has an unreadable page clock or hold marker`)
    const previous = images.at(-1)
    if (!previous && hold[1] !== 0) throw new IncompleteScreencastError('The recording starts after the first hold change')
    if (previous && pageFrame === previous.pageFrame) continue
    images.push({ index, pageFrame, held: hold[0], change: previous ? changeAt(previous, pageFrame, hold[1], index) : 0 })
  }
  return images
}

function changeAt(previous: PlanImage, pageFrame: number, shown: number, index: number): number {
  if (pageFrame < previous.pageFrame) throw new Error(`Recorded page frames go backward at image ${index}`)
  const step = (shown - (previous.change % MARKER_CHANGES) + MARKER_CHANGES) % MARKER_CHANGES
  if (step > 1 && pageFrame !== previous.pageFrame + 1) {
    throw new IncompleteScreencastError(`The hold changed ${step} times across skipped page frames ${previous.pageFrame + 1}-${pageFrame - 1}`)
  }
  return previous.change + step
}

// The images of the page frames after `before`, up to `window` of them or
// until the next hold change, refusing any skipped page frame.
function framesAfter(images: readonly PlanImage[], start: number, before: PlanImage, window: number): number[] {
  const after = images[start]
  const compared: number[] = []
  for (let j = start; j < images.length && compared.length < window; j++) {
    const image = images[j]
    if (!image || image.change !== after?.change) break
    if (image.pageFrame !== before.pageFrame + 1 + compared.length) {
      throw new IncompleteScreencastError(`Hold change ${image.change} skipped page frames before page frame ${image.pageFrame}`)
    }
    compared.push(image.index)
  }
  const next = images[start + compared.length]
  const cutByNextChange = next !== undefined && next.change !== after?.change
  if (compared.length < window && !cutByNextChange) {
    throw new IncompleteScreencastError(`The recording ends ${compared.length} page frames after hold change ${after?.change}`)
  }
  return compared
}

function directionOf(before: PlanImage, after: PlanImage): HandoffDirection {
  if (after.held > before.held) return 'page-to-scene'
  if (after.held < before.held) return 'scene-to-page'
  return 'exchange'
}

export function planHandoffs(readings: readonly HandoffReading[], changes: number, window: number): PlannedHandoff[] {
  if (!Number.isInteger(window) || window < 1) throw new Error('A handoff window covers at least one page frame')
  const images = readImages(readings)
  const planned: PlannedHandoff[] = []
  for (let i = 1; i < images.length; i++) {
    const before = images[i - 1]
    const after = images[i]
    if (!before || !after || after.change === before.change) continue
    if (after.pageFrame !== before.pageFrame + 1) {
      throw new IncompleteScreencastError(`Hold change ${after.change} landed after skipped page frames ${before.pageFrame + 1}-${after.pageFrame - 1}`)
    }
    planned.push({
      firstChange: before.change + 1,
      change: after.change,
      direction: directionOf(before, after),
      reference: before.index,
      compared: framesAfter(images, i, before, window),
    })
  }
  const shown = images.at(-1)?.change ?? 0
  if (shown !== changes) {
    throw new IncompleteScreencastError(`The images show ${shown} hold changes and the page made ${changes}`)
  }
  return planned
}

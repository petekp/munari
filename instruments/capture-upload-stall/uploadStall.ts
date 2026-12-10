// Upload stall arithmetic — what one upload of a capture canvas cost the page,
// and whether a run's uploads can answer the question asked of them.
//
// The law: an upload is judged by two readings taken where it happens. The
// main-thread time of its `copyExternalImageToTexture` call, and the longer of
// two page frame intervals: the one that holds the call and the one after it.
// A readback that the call waits on shows in the first; GPU work it queues
// ahead of the next frame shows in the second. An arm counts only when every
// upload it timed came from a canvas with that arm's storage, read back from
// the context itself, and when each canvas size has enough uploads for a p95.
//
// The fault: decisions.md #74 chose CPU storage on a software adapter from
// 299–564 ms Genie uploads on a hosted SwiftShader runner (Chrome 155,
// 2026-10-09), and no committed probe could reproduce the number. A forced
// storage that silently did not apply would make both arms measure the same
// storage and report no difference.
//
// Ownership: run.mjs drives the page and records the frames and uploads;
// this module does the arithmetic and returns problems for run.mjs to fail on.

export type CaptureStorage = 'gpu' | 'cpu'

export interface UploadReading {
  readonly start: number
  readonly ms: number
  readonly width: number
  readonly height: number
  readonly willReadFrequently: boolean | null
}

export interface Spread {
  readonly n: number
  readonly median: number
  readonly p95: number
  readonly max: number
}

/** Median, nearest-rank 95th percentile and maximum. Null for no values. */
export function summarize(values: readonly number[]): Spread | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const n = sorted.length
  const middle = Math.floor(n / 2)
  const median = n % 2 === 1 ? at(sorted, middle) : (at(sorted, middle - 1) + at(sorted, middle)) / 2
  return { n, median, p95: at(sorted, Math.ceil(0.95 * n) - 1), max: at(sorted, n - 1) }
}

function at(values: readonly number[], index: number): number {
  const value = values[index]
  if (value === undefined) throw new Error(`no value at index ${index} of ${values.length}`)
  return value
}

/**
 * The longer of the frame interval that holds `start` and the one after it,
 * from the page's animation frame times in ascending order. Null when the
 * frames do not reach two intervals past the upload.
 */
export function frameGapAround(frames: readonly number[], start: number): number | null {
  let held = -1
  for (let i = 0; i < frames.length; i++) {
    if (at(frames, i) <= start) held = i
    else break
  }
  if (held < 0 || held + 2 >= frames.length) return null
  return Math.max(at(frames, held + 1) - at(frames, held), at(frames, held + 2) - at(frames, held + 1))
}

/** Problems when an arm timed no upload or timed one from a canvas of the other storage. */
export function storageProblems(arm: CaptureStorage, uploads: readonly UploadReading[]): string[] {
  if (uploads.length === 0) return [`${arm}: no capture canvas upload was timed`]
  const expected = arm === 'cpu'
  const wrong = uploads.filter((upload) => upload.willReadFrequently !== expected)
  if (wrong.length === 0) return []
  return [`${arm}: ${wrong.length} of ${uploads.length} uploads came from a canvas whose willReadFrequently is not ${expected}, so the forced storage did not apply`]
}

export const sizeOf = (upload: Pick<UploadReading, 'width' | 'height'>): string => `${upload.width}x${upload.height}`

/** Problems when a canvas size the run must cover has fewer than `minimum` uploads in an arm. */
export function sampleProblems(arm: CaptureStorage, uploads: readonly UploadReading[], sizes: readonly string[], minimum: number): string[] {
  const counts = new Map<string, number>()
  for (const upload of uploads) counts.set(sizeOf(upload), (counts.get(sizeOf(upload)) ?? 0) + 1)
  return sizes.flatMap((size) => {
    const count = counts.get(size) ?? 0
    return count < minimum ? [`${arm}: ${count} uploads at ${size}, fewer than ${minimum}`] : []
  })
}

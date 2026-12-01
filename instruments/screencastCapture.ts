// Screencast capture — the encoded images one recording delivered.
// A capture keeps every image by its original index and timestamp; the recorder
// drops only the images that predate its own clock, and says how many.
export type ScreencastEncoding = 'png' | 'jpeg'

export interface EncodedScreencastFrame {
  readonly index: number
  readonly t: number
  readonly data: string
}

export interface ScreencastCapture {
  readonly encoding: ScreencastEncoding
  readonly frames: readonly EncodedScreencastFrame[]
  readonly collectionEnd: {
    readonly endpoint: 'time' | 'pageFrame'
    readonly requested: number
    readonly reached: boolean
    readonly timedOut: boolean
  }
  readonly diagnostics: {
    readonly received: number
    readonly acknowledged: number
    readonly pendingAcknowledgements: number
    readonly sessionId: string
    /** Images before the first one that shows this recording's own clock; `frames` omits them. */
    readonly leftoverImages: number
  }
}

export function validateFrames(frames: readonly EncodedScreencastFrame[]): void {
  const indices = new Set<number>()
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]!
    if (!Number.isInteger(frame.index) || frame.index < 0 || indices.has(frame.index)) {
      throw new Error('Recorded images need unique nonnegative original indices')
    }
    indices.add(frame.index)
    if (!Number.isFinite(frame.t) || (i > 0 && frame.t <= frames[i - 1]!.t)) {
      throw new Error('Screencast timestamps must increase')
    }
  }
}

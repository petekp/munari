// Screencast scoring — judges recorded images in the page, in batches.
// Scoring decodes the reference once and keeps scorer state in Chrome across
// batches of at most eight images; gates own what a scorer measures.
import type { FlattenHandle, JSHandle, Page } from 'puppeteer-core'
import { finishCleanup, releaseHandle, type Failure } from './screencastCleanup.ts'
import { validateFrames, type EncodedScreencastFrame, type ScreencastCapture, type ScreencastEncoding } from './screencastCapture.ts'
import { createBrowserDecoder, type BrowserDecoder, type DecodedImage } from './screencastDecoder.ts'

export interface RecordedFrameMetadata {
  index: number
  t: number
  pageFrame: number | null
}

export interface BrowserScorer<Metrics, Summary> {
  inspect(image: DecodedImage, frame: RecordedFrameMetadata): Metrics | null
  summarize(): Summary
}

export type CreateScorer<Context, Metrics, Summary> = (
  referenceImage: DecodedImage | null,
  context: FlattenHandle<Context>,
) => BrowserScorer<Metrics, Summary>

export type ScreencastReference =
  | { kind: 'recorded'; index: number }
  | { kind: 'image'; encoding: ScreencastEncoding; data: string }

export interface ScoreScreencastOptions<Context, Metrics, Summary> {
  reference?: ScreencastReference | null
  selectedIndices?: readonly number[]
  context: Context
  createScorer: CreateScorer<Context, Metrics, Summary>
}

export interface ScoredScreencastRow<Metrics> extends RecordedFrameMetadata {
  value: Metrics | null
}

export interface ScoredScreencast<Metrics, Summary> {
  rows: readonly ScoredScreencastRow<Metrics>[]
  summary: Summary
  diagnostics: {
    batchSizes: readonly number[]
    payloadBytes: readonly number[]
    decodedImages: number
    referenceDecoded: boolean
  }
}

function encodedPayloadBytes(frames: readonly EncodedScreencastFrame[]): number {
  return frames.reduce((bytes, frame) => bytes + Buffer.byteLength(frame.data), 0)
}

export async function scoreScreencast<Context, Metrics, Summary>(
  page: Page,
  capture: ScreencastCapture,
  options: ScoreScreencastOptions<Context, Metrics, Summary>,
): Promise<ScoredScreencast<Metrics, Summary>> {
  validateFrames(capture.frames)
  const selection = options.selectedIndices === undefined ? null : new Set(options.selectedIndices)
  if (selection !== null) {
    if (selection.size !== options.selectedIndices?.length) throw new Error('Screencast selection repeats an original index')
    const known = new Set(capture.frames.map(frame => frame.index))
    if ([...selection].some(index => !known.has(index))) throw new Error('Screencast selection contains an unknown original index')
  }
  const frames = selection === null ? capture.frames : capture.frames.filter(frame => selection.has(frame.index))
  const reference = options.reference
  let referenceSource: { encoding: ScreencastEncoding; data: string } | null = null
  if (reference?.kind === 'recorded') {
    const frame = capture.frames.find(frame => frame.index === reference.index)
    if (!frame) throw new Error('Screencast reference names an unknown original index')
    referenceSource = { encoding: capture.encoding, data: frame.data }
  } else if (reference?.kind === 'image') {
    referenceSource = reference
  }
  let decoder: JSHandle<BrowserDecoder> | null = null
  let referenceImage: JSHandle<DecodedImage> | null = null
  let scorer: JSHandle<BrowserScorer<Metrics, Summary>> | null = null
  let failure: Failure | null = null
  let result: ScoredScreencast<Metrics, Summary> | null = null
  try {
    const browserDecoder = await page.evaluateHandle(createBrowserDecoder)
    decoder = browserDecoder
    if (referenceSource !== null) {
      referenceImage = await browserDecoder.evaluateHandle((worker, source) => worker.decode(source.data, source.encoding), referenceSource)
    }
    const browserScorer = await page.evaluateHandle(options.createScorer, referenceImage, options.context)
    scorer = browserScorer
    const rows: ScoredScreencastRow<Metrics>[] = []
    const batchSizes: number[] = []
    const payloadBytes: number[] = []
    // Eight images preserve the bounded full-viewport payload in decisions.md #2.
    for (let offset = 0; offset < frames.length; offset += 8) {
      const batch = frames.slice(offset, offset + 8)
      const scored = await page.evaluate(async (worker, judge, images, encoding) => {
        const observed: ScoredScreencastRow<Metrics>[] = []
        for (const frame of images) {
          const image = await worker.decode(frame.data, encoding)
          const metadata = Object.freeze({ index: frame.index, t: frame.t, pageFrame: worker.pageFrame(image) })
          const value = judge.inspect(image, metadata)
          observed.push({ ...metadata, value })
        }
        return observed
      }, browserDecoder, browserScorer, batch, capture.encoding)
      rows.push(...scored)
      batchSizes.push(batch.length)
      payloadBytes.push(encodedPayloadBytes(batch))
    }
    const summary = await browserScorer.evaluate(judge => judge.summarize())
    result = { rows, summary, diagnostics: { batchSizes, payloadBytes, decodedImages: rows.length + (referenceImage === null ? 0 : 1), referenceDecoded: referenceImage !== null } }
  } catch (cause) {
    failure = { cause }
  }
  const cleanupErrors: unknown[] = []
  for (const handle of [scorer, referenceImage, decoder]) {
    if (handle === null) continue
    try { await releaseHandle<BrowserScorer<Metrics, Summary> | DecodedImage | BrowserDecoder>(handle) } catch (error) { cleanupErrors.push(error) }
  }
  finishCleanup(failure, cleanupErrors)
  if (result === null) throw new Error('Screencast scoring produced no result')
  return result
}

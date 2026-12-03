// Scroll stripe scoring — the native stripe in each image sets the expectation for the GPU side.
// A blank GPU side used to remove the frame from scoring even when the page clock proved it was recorded.
import type { DecodedImage } from '../screencastDecoder.ts'
import type { BrowserScorer, ScoredScreencastRow } from '../screencastScoring.ts'

type StripeImage = Pick<DecodedImage, 'width' | 'height'> & {
  readonly ctx: { getImageData(x: number, y: number, width: number, height: number): Pick<ImageData, 'data'> }
}

interface Viewport {
  readonly width: number
  readonly height: number
  readonly edgeAllowance: number
}

interface StripeFrame {
  readonly expected: number
  readonly matched: number
  readonly maxDiff: number
}

export function createStripeLagScorer(_reference: DecodedImage | null, viewport: Viewport) {
  // Puppeteer serializes this function into the page without its module scope.
  const findStripes = (image: StripeImage, xCss: number, wCss: number, isReference: boolean) => {
    const sx = image.width / viewport.width
    const sy = image.height / viewport.height
    const x = Math.round(xCss * sx)
    const width = Math.max(4, Math.round(wCss * sx))
    const data = image.ctx.getImageData(x, 0, width, image.height).data
    const guard = Math.round(24 * sy)
    const allowance = Math.ceil(viewport.edgeAllowance * sy)
    const activeRows = []
    for (let y = guard - allowance; y < image.height - guard + allowance; y++) {
      let hits = 0
      for (let col = 0; col < width; col++) {
        const i = (y * width + col) * 4
        const red = data[i] ?? 0
        if (red > 180 && red - (data[i + 1] ?? 0) > 100) hits++
      }
      if (hits >= width * 0.7) activeRows.push(y)
    }

    const centers: number[] = []
    let previous: number | null = null
    let count = 0
    let interior = 0
    let sum = 0
    const finishStripe = () => {
      if ((isReference ? interior : count) >= 10) centers.push(sum / count / sy)
      count = 0
      interior = 0
      sum = 0
    }
    for (const y of activeRows) {
      if (previous !== null && y - previous > 3 * sy) finishStripe()
      if (y >= guard && y < image.height - guard) interior++
      count++
      sum += y
      previous = y
    }
    finishStripe()
    return centers
  }

  return {
    inspect(image: StripeImage) {
      const reference = findStripes(image, 100, 60, true)
      const actual = findStripes(image, 320, 100, false)
      let matched = 0
      let maxDiff = 0
      for (const y of reference) {
        // The fixture spaces stripes 176 CSS pixels apart. An 80 px search
        // radius lets the fixed control drift without reusing a stripe.
        const nearest = Math.min(...actual.map(candidate => Math.abs(candidate - y)))
        if (nearest <= 80) {
          matched++
          maxDiff = Math.max(maxDiff, nearest)
        }
      }
      return { expected: reference.length, matched, maxDiff }
    },
    summarize: () => null,
  } satisfies BrowserScorer<StripeFrame, null>
}

export function verifyStripeFrames(
  rows: readonly ScoredScreencastRow<StripeFrame>[],
  mode: string,
  maxAllowedLag: number,
) {
  const scored: StripeFrame[] = []
  for (const row of rows) {
    const frame = row.value
    if (mode === 'fixed') {
      if (frame && frame.matched >= 2) scored.push(frame)
      continue
    }
    const label = `${mode} image ${row.index} (page frame ${row.pageFrame})`
    if (!frame || frame.expected < 3) {
      throw new Error(`${label}: expected at least 3 visible native reference stripes, found ${frame?.expected ?? 0}`)
    }
    if (frame.matched < frame.expected) {
      throw new Error(`${label}: missing GPU stripes, matched ${frame.matched} of ${frame.expected}`)
    }
    const lag = Number(frame.maxDiff.toFixed(2))
    if (lag > maxAllowedLag) throw new Error(`${label}: lag ${lag}px exceeded ${maxAllowedLag}px`)
    scored.push(frame)
  }
  if (scored.length < 6) throw new Error(`${mode}: expected >= 6 scored mid-scroll frames, got ${scored.length}`)
  return {
    frames: scored.length,
    minMatched: Math.min(...scored.map(frame => frame.matched)),
    maxLagPx: Number(Math.max(...scored.map(frame => frame.maxDiff)).toFixed(2)),
  }
}

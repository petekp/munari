import type { DecodedImage } from '../screencastDecoder.ts'

export function maximumReverseExcursion(scrollOffsets: readonly number[], direction: number): number {
  let reached = -Infinity
  let maximum = 0
  for (const offset of scrollOffsets) {
    const progress = offset * direction
    reached = Math.max(reached, progress)
    maximum = Math.max(maximum, reached - progress)
  }
  return maximum
}

interface Stripe {
  readonly row: number
  readonly y: number
  readonly full: boolean
  readonly phase: number | null
  readonly presenter?: 'scene' | 'native' | 'unknown'
}

export interface ScrollImage {
  readonly reference: readonly Stripe[]
  readonly cards: readonly Stripe[]
  readonly feedback: boolean | null
  readonly movies?: Readonly<Record<number, number | 'blank' | 'unknown'>>
}

interface MovieBox {
  x: number
  fromMark: number
  width: number
  height: number
  visibleHeight: number
}
interface Viewport {
  readonly width: number
  readonly height: number
  movieBoxes?: Record<number, MovieBox>
}

export function createMobileScorer(_reference: DecodedImage | null, viewport: Viewport) {
  const rgb = {
    id: (r: number, g: number, b: number) => {
      const row = Math.round((g - 24) / 10)
      return r >= 215 && b >= 215 && row >= 0 && row < 18 && Math.abs(g - (24 + row * 10)) <= 4 ? row : null
    },
    phase: (r: number, g: number, b: number) => {
      const low = Math.round((g - 24) / 14)
      const high = Math.round((b - 24) / 14)
      const valid = r < 36 && low >= 0 && low < 16 && high >= 0 && high < 16 &&
        Math.abs(g - (24 + 14 * low)) <= 5 && Math.abs(b - (24 + 14 * high)) <= 5
      return valid ? high * 16 + low : null
    },
  }

  function witness(image: DecodedImage, x: number, y: number) {
    const [r = 0, g = 0, b = 0] = image.ctx.getImageData(x, y, 1, 1).data
    if (r < 28 && g > 185 && b > 205) return 'scene'
    if (r < 28 && g < 28 && b > 145 && b < 204) return 'native'
    return 'unknown'
  }

  function marks(image: DecodedImage, x: number, isCard: boolean) {
    const sx = image.width / viewport.width
    const sy = image.height / viewport.height
    const lane = image.ctx.getImageData(Math.round(x * sx), 0, 1, image.height).data
    const phaseLane = image.ctx.getImageData(Math.round((x + 24) * sx), 0, 1, image.height).data
    const top = Math.round((isCard ? 13 : 16) * sy)
    const bottom = image.height - top
    const stripes: Stripe[] = []
    let start = top
    let row: number | null = null
    for (let y = top; y <= bottom; y++) {
      const next = y < bottom ? rgb.id(lane[y * 4] ?? 0, lane[y * 4 + 1] ?? 0, lane[y * 4 + 2] ?? 0) : null
      if (next === row) continue
      if (row !== null && (y - start) / sy >= 10) {
        const center = Math.floor((start + y - 1) / 2)
        stripes.push({
          row,
          y: center / sy,
          full: (y - start) / sy >= 22,
          phase: rgb.phase(phaseLane[center * 4] ?? 0, phaseLane[center * 4 + 1] ?? 0, phaseLane[center * 4 + 2] ?? 0),
          presenter: isCard ? witness(image, Math.round((x + 48) * sx), center) : undefined,
        })
      }
      start = y
      row = next
    }
    return stripes
  }

  function movieFrame(image: DecodedImage, box: MovieBox, center: number) {
    const sx = image.width / viewport.width
    const sy = image.height / viewport.height
    const top = center + box.fromMark
    const y = Math.round((top + box.height * .08) * sy)
    if (y < 0 || y >= image.height) return 'unknown'
    const bits = Array.from({ length: 8 }, (_, i) => {
      const x = Math.round((box.x + box.width * (i + .5) / 8) * sx)
      const rgb = image.ctx.getImageData(x, y, 1, 1).data.subarray(0, 3)
      if (Math.min(...rgb) > 176) return 1
      return Math.max(...rgb) < 72 ? 0 : -1
    })
    if (bits[0] === 1 && bits[7] === 0 && !bits.includes(-1)) {
      return bits.slice(1, 7).reduce<number>((code, bit, i) => code + bit * 2 ** i, 0)
    }
    const left = Math.round((box.x + 4) * sx)
    const width = Math.floor((box.width - 8) * sx)
    const upper = Math.max(0, Math.ceil((top + 4) * sy))
    const lower = Math.min(image.height, Math.floor((top + box.visibleHeight - 4) * sy))
    if (lower - upper < 12 * sy || width <= 0) return 'unknown'
    const area = image.ctx.getImageData(left, upper, width, lower - upper).data
    const reference = area.subarray(0, 3)
    if (Math.max(...reference) > 75) return 'unknown'
    for (let i = 0; i < area.length; i += 4) {
      for (let channel = 0; channel < 3; channel++) {
        if (Math.abs((area[i + channel] ?? 255) - (reference[channel] ?? 0)) > 8) return 'unknown'
      }
    }
    return 'blank'
  }

  function movieRows(image: DecodedImage, reference: Stripe[], cards: Stripe[], boxes: Record<number, MovieBox>) {
    const result: Record<number, number | 'blank' | 'unknown'> = {}
    for (const row of cards) {
      const box = boxes[row.row]
      const expected = reference.find(other => other.row === row.row && other.full)
      if (box && row.full && expected && Math.abs(expected.y - row.y) <= 3) {
        result[row.row] = movieFrame(image, box, row.y)
      }
    }
    return result
  }

  return {
    inspect(image: DecodedImage): ScrollImage {
      const reference = marks(image, 24, false)
      const cards = marks(image, 84, true)
      const first = cards.find(stripe => stripe.row === 0 && stripe.full)
      let feedback = null
      if (first) {
        const x = Math.round(174 * image.width / viewport.width)
        const y = Math.round((first.y + 28) * image.height / viewport.height)
        if (y < image.height) {
          const [r = 0, g = 0, b = 0] = image.ctx.getImageData(x, y, 1, 1).data
          if (g > 195 && r < 60 && b < 130) feedback = true
          if (r > 210 && g < 110 && b < 72) feedback = false
        }
      }
      if (!viewport.movieBoxes) return { reference, cards, feedback }
      return { reference, cards, feedback, movies: movieRows(image, reference, cards, viewport.movieBoxes) }
    },
    summarize: () => null,
  }
}

interface Frame {
  readonly t: number
  readonly pageFrame: number | null
  readonly value: ScrollImage | null
}

function summarizeDelivery(frames: readonly Frame[]) {
  let pageGaps = 0
  let maxImageGapMs = 0
  let previous: Frame | undefined
  for (const frame of frames) {
    if (previous) maxImageGapMs = Math.max(maxImageGapMs, frame.t - previous.t)
    if (previous?.pageFrame != null && frame.pageFrame != null) {
      pageGaps += Math.max(0, frame.pageFrame - previous.pageFrame - 1)
    }
    previous = frame
  }
  return { pageGaps, maxImageGapMs }
}

function classifyPair(reference: Stripe, card: Stripe) {
  return {
    presenter: card.presenter ?? 'unknown',
    drift: reference.full && card.full ? Math.abs(reference.y - card.y) : 0,
    phaseMismatch: reference.phase !== null && reference.phase !== card.phase,
  }
}

export function summarizeTouch(frames: readonly Frame[]) {
  let readable = 0
  let nativeStripes = 0
  let maxDriftPx = 0
  let phaseMismatches = 0
  let maxStaleObservedMs = 0
  let previousTime = frames[0]?.t ?? 0
  const referencePhases = new Set<number>()
  const cardPhases = new Set<number>()
  const presenterPairs = { scene: 0, native: 0, unknown: 0 }
  const missing: { pageFrame: number | null; rows: number[] }[] = []
  const stale = new Map<number, number>()
  for (const frame of frames) {
    const image = frame.value
    if (frame.t - previousTime > 100) stale.clear()
    previousTime = frame.t
    if (!image || frame.pageFrame === null || image.reference.length < 2) {
      stale.clear()
      continue
    }
    readable++
    nativeStripes += image.reference.length
    const missingRows: number[] = []
    const staleHere = new Set<number>()
    for (const stripe of image.reference) {
      const card = image.cards.find(card => card.row === stripe.row)
      if (!card) {
        missingRows.push(stripe.row)
        continue
      }
      const pair = classifyPair(stripe, card)
      presenterPairs[pair.presenter]++
      maxDriftPx = Math.max(maxDriftPx, pair.drift)
      if (stripe.phase !== null) referencePhases.add(stripe.phase)
      if (card.phase !== null) cardPhases.add(card.phase)
      if (!pair.phaseMismatch) continue
      phaseMismatches++
      staleHere.add(stripe.row)
      const since = stale.get(stripe.row) ?? frame.t
      stale.set(stripe.row, since)
      maxStaleObservedMs = Math.max(maxStaleObservedMs, frame.t - since)
    }
    for (const row of stale.keys()) if (!staleHere.has(row)) stale.delete(row)
    if (missingRows.length) missing.push({ pageFrame: frame.pageFrame, rows: missingRows })
  }
  return {
    images: frames.length, readable, nativeStripes, missing, maxDriftPx,
    presenterPairs, markerPhases: { reference: [...referencePhases], cards: [...cardPhases] },
    phaseMismatches, maxStaleObservedMs, ...summarizeDelivery(frames),
  }
}

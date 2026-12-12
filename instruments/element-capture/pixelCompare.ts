// element-capture comparison — probe:capture-copy's method, on a capture
// the page holds: the capture canvas against a page screenshot over the
// target's box.

export interface HeldPixels {
  /** Where the store's top left stands on the page, in whole device px. */
  readonly origin: readonly [number, number]
  /** The page device px the frame covers, left, top, right, bottom: a pixel shows when its centre lies inside. */
  readonly frame: readonly [number, number, number, number]
  readonly pixels: ImageData
  readonly store: readonly [number, number]
  readonly boxStore: readonly [number, number]
  readonly rasterScale: readonly [number, number]
}

interface Truth {
  readonly screen: CanvasRenderingContext2D
  readonly dpr: number
  readonly placements: ReadonlyMap<string, ReturnType<typeof placement>>
}

let truth: Truth | null = null

async function decode(shot: string): Promise<CanvasRenderingContext2D> {
  const image = new Image()
  image.src = `data:image/png;base64,${shot}`
  await image.decode()
  const screen = document.createElement('canvas')
  screen.width = image.width
  screen.height = image.height
  const context = screen.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('No 2D context to read the screenshot')
  context.drawImage(image, 0, 0)
  return context
}

/** The device pixels Chrome paints a box over: each edge snaps to its nearest device pixel. */
function placement(element: HTMLElement, dpr: number) {
  const rect = element.getBoundingClientRect()
  const left = rect.left * dpr
  const top = rect.top * dpr
  const x = Math.round(left)
  const y = Math.round(top)
  return {
    rect: [rect.left, rect.top, rect.width, rect.height],
    x, y, width: Math.round(rect.right * dpr) - x, height: Math.round(rect.bottom * dpr) - y,
    offGrid: [left - x, top - y],
  }
}

export async function storeTruth(shot: string) {
  const screen = await decode(shot)
  const dpr = screen.canvas.width / innerWidth
  const placements = new Map<string, ReturnType<typeof placement>>()
  for (const element of document.querySelectorAll<HTMLElement>('[data-ec-target]')) {
    placements.set(element.getAttribute('data-ec-target') ?? '', placement(element, dpr))
  }
  truth = { screen, dpr, placements }
  return { dpr, offGrid: Object.fromEntries([...placements].map(([id, where]) => [id, where.offGrid])) }
}

/** The width × height window of the held store starting at (padX, padY); rows past the store stay transparent. */
function storeWindow(held: HeldPixels, padX: number, padY: number, width: number, height: number): Uint8ClampedArray<ArrayBuffer> {
  const [storeX, storeY] = held.store
  const window = new Uint8ClampedArray(width * height * 4)
  const rowWidth = Math.min(width, storeX - padX)
  for (let y = 0; y < height && padY + y < storeY; y++) {
    const from = ((padY + y) * storeX + padX) * 4
    window.set(held.pixels.data.subarray(from, from + rowWidth * 4), y * width * 4)
  }
  return window
}

/**
 * Per-pixel comparison. A box edge between device pixels leaves its outer
 * row or column partly covered: the page blends that pixel with what lies
 * behind the box, the capture keeps it translucent. Those pixels count
 * apart as `edge`, with the largest difference once the capture pixel is
 * drawn over the page pixel just outside the box (12 levels at the rounded
 * corners of ancestor-translate-0.25 at DPR 1, 2026-12-12, where the two
 * rasterizers cover a curve differently). Every other capture pixel must be
 * opaque and equal to the page's.
 */
function differences(copy: Uint8ClampedArray, seen: Uint8ClampedArray, behind: (x: number, y: number) => readonly number[] | null, width: number, height: number) {
  let pixels = 0
  let translucent = 0
  let edge = 0
  let edgeMaxDelta = 0
  let maxDelta = 0
  const mask = new ImageData(width, height)
  for (let i = 0; i < width * height; i++) {
    const o = i * 4
    const x = i % width
    const y = Math.floor(i / width)
    const alpha = (copy[o + 3] ?? 0) / 255
    const onEdge = x === 0 || y === 0 || x === width - 1 || y === height - 1
    const under = alpha < 1 && onEdge ? behind(x, y) : null
    let delta = 0
    for (let channel = 0; channel < 3; channel++) {
      const drawn = under ? Math.round((copy[o + channel] ?? 0) * alpha + (under[channel] ?? 0) * (1 - alpha)) : copy[o + channel] ?? 0
      delta = Math.max(delta, Math.abs(drawn - (seen[o + channel] ?? 0)))
    }
    let bad = false
    if (alpha < 1 && onEdge) {
      edge++
      edgeMaxDelta = Math.max(edgeMaxDelta, delta)
    } else if (alpha < 1) {
      translucent++
      bad = true
    } else if (delta > 0) {
      pixels++
      maxDelta = Math.max(maxDelta, delta)
      bad = true
    }
    mask.data.set([255, bad ? 0 : 255, bad ? 0 : 255, 255], o)
  }
  return { pixels, translucent, edge, edgeMaxDelta, maxDelta, mask }
}

/** The page, the capture and the mask of misses side by side, as base64 PNG. */
function evidenceSheet(screen: HTMLCanvasElement, where: { x: number; y: number }, copy: Uint8ClampedArray<ArrayBuffer>, mask: ImageData, width: number, height: number): string {
  const sheet = document.createElement('canvas')
  sheet.width = width * 3
  sheet.height = height
  const ink = sheet.getContext('2d')
  if (!ink) throw new Error('No 2D context for the evidence image')
  ink.drawImage(screen, where.x, where.y, width, height, 0, 0, width, height)
  ink.putImageData(new ImageData(copy, width, height), width, 0)
  ink.putImageData(mask, width * 2, 0)
  return sheet.toDataURL('image/png').slice('data:image/png;base64,'.length)
}

/**
 * Compare the held capture with the page over the target's box. Every
 * fixture target paints an opaque background of its own, so a capture pixel
 * left translucent is counted as a defect rather than skipped.
 */
export function compare(held: HeldPixels | null, id: string) {
  if (!held) throw new Error('Nothing is held to compare')
  const where = truth?.placements.get(id)
  if (!truth || !where) throw new Error(`No screenshot holds ${id}`)
  const { screen, dpr } = truth
  const [boxX, boxY] = held.boxStore
  const [storeX, storeY] = held.store
  // The page's box starts this many device px into the store.
  const phase = [where.x - held.origin[0], where.y - held.origin[1]] as const
  const padX = Math.round((storeX - boxX) / 2) + phase[0]
  const padY = Math.round((storeY - boxY) / 2) + phase[1]
  const expected = [where.width, where.height] as const
  const row = {
    box: where.rect, offGrid: where.offGrid, phase, store: held.store, boxStore: held.boxStore,
    rasterScale: held.rasterScale, expectedBox: expected,
  }
  if (held.rasterScale[0] !== dpr || held.rasterScale[1] !== dpr) return { ...row, otherDensity: true }
  const width = Math.min(expected[0], screen.canvas.width - where.x)
  const height = Math.min(expected[1], screen.canvas.height - where.y)
  // A box the screenshot cuts off is reported, never judged on its visible part.
  const clipped = width < expected[0] || height < expected[1]
  const seen = screen.getImageData(where.x, where.y, width, height).data
  const copy = storeWindow(held, padX, padY, width, height)
  const page = screen.getImageData(0, 0, screen.canvas.width, screen.canvas.height).data
  const behind = (x: number, y: number) => {
    const outX = x === 0 ? -1 : x === width - 1 ? width : x
    const outY = y === 0 ? -1 : y === height - 1 ? height : y
    if (outX === x && outY === y) return null
    const px = where.x + outX
    const py = where.y + outY
    if (px < 0 || py < 0 || px >= screen.canvas.width || py >= screen.canvas.height) return null
    const o = (py * screen.canvas.width + px) * 4
    return [page[o] ?? 0, page[o + 1] ?? 0, page[o + 2] ?? 0]
  }
  const { pixels, translucent, edge, edgeMaxDelta, maxDelta, mask } = differences(copy, seen, behind, width, height)
  const unshown = expected[0] * expected[1] - shownSpan(held.frame[0], held.frame[2], where.x, expected[0]) * shownSpan(held.frame[1], held.frame[3], where.y, expected[1])
  // A store that does not reach past the page's box, or starts after it, is cut short.
  const boxMismatch = phase[0] < 0 || phase[1] < 0 || boxX - phase[0] < expected[0] || boxY - phase[1] < expected[1]
  const result = { ...row, compared: [width, height], clipped, pixels, translucent, edge, edgeMaxDelta, maxDelta, boxMismatch, unshown, evidence: '' }
  if (pixels > 0 || translucent > 0 || boxMismatch || unshown > 0) result.evidence = evidenceSheet(screen.canvas, where, copy, mask, width, height)
  return result
}

/** How many of the `count` device px from `start` have their centre in [from, to): the page pixels a frame spanning that range shows. */
function shownSpan(from: number, to: number, start: number, count: number): number {
  let shown = 0
  for (let i = start; i < start + count; i++) if (i + 0.5 >= from && i + 0.5 < to) shown++
  return shown
}

/** Pixels of the target's box that differ from the plain page while a copy is held: the copy disturbed the page. */
export async function pageChanged(id: string, shot: string) {
  const where = truth?.placements.get(id)
  if (!truth || !where) throw new Error(`No screenshot holds ${id}`)
  const now = await decode(shot)
  const width = Math.min(where.width, now.canvas.width - where.x)
  const height = Math.min(where.height, now.canvas.height - where.y)
  const p = truth.screen.getImageData(where.x, where.y, width, height).data
  const q = now.getImageData(where.x, where.y, width, height).data
  let pixels = 0
  for (let i = 0; i < p.length; i += 4) if (p[i] !== q[i] || p[i + 1] !== q[i + 1] || p[i + 2] !== q[i + 2]) pixels++
  return pixels
}


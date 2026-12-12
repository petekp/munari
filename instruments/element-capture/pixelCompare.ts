// element-capture comparison — probe:capture-copy's method, on a capture
// the page holds: the capture canvas against a page screenshot over the
// target's box, under each page condition the screenshot was taken in.

import { deviceGridOffset } from '@munari/core'

export interface HeldPixels {
  /** For a copy laid out at the page's sub-pixel phase in a store one CSS px larger: device px from the store's box origin to where the page's box starts. */
  readonly phase: readonly [number, number] | null
  readonly pixels: ImageData
  readonly store: readonly [number, number]
  readonly boxStore: readonly [number, number]
  readonly rasterScale: readonly [number, number]
}

export type PageCondition = 'plain' | 'layer' | 'grid'

interface Truth {
  readonly screen: CanvasRenderingContext2D
  readonly dpr: number
  readonly placements: ReadonlyMap<string, ReturnType<typeof placement>>
}

const truths = new Map<PageCondition, Truth>()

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

/** Where a target lies on the page, in device px, and how far off the device grid. */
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

/**
 * The page conditions a truth screenshot is taken under. `layer` is the
 * will-change: transform /gpu puts on a page slot (decisions.md #89);
 * `grid` adds the translate #113 writes, which moves the summed
 * translation of the element's ancestors' transforms onto whole device
 * pixels. Both are writes to the developer's element, which the plan leaves
 * to the owner, so the probe measures whether a copy needs them. The
 * fixture's ancestors carry only `transform` translations; readDeviceGrid
 * in surfacePageSlotDeviceGrid.ts also reads `translate` and refuses turns.
 */
export function setPageCondition(condition: PageCondition): void {
  const targets = [...document.querySelectorAll<HTMLElement>('[data-ec-target]')]
  for (const target of targets) {
    target.style.removeProperty('will-change')
    target.style.removeProperty('translate')
  }
  if (condition === 'plain') return
  const offsets = targets.map((target) => {
    let x = 0
    let y = 0
    for (let element: Element | null = target; element; element = element.parentElement) {
      const { transform } = getComputedStyle(element)
      if (transform === 'none') continue
      const matrix = new DOMMatrix(transform)
      x += matrix.e
      y += matrix.f
    }
    return [deviceGridOffset(x, devicePixelRatio), deviceGridOffset(y, devicePixelRatio)] as const
  })
  // Every offset is read before any is written, as surfacePageSlotDeviceGrid.ts batches them.
  targets.forEach((target, i) => {
    target.style.willChange = 'transform'
    const [dx, dy] = offsets[i] ?? [0, 0]
    if (condition === 'grid' && (dx || dy)) target.style.translate = `${dx}px ${dy}px`
  })
}

export async function storeTruth(condition: PageCondition, shot: string) {
  const screen = await decode(shot)
  const dpr = screen.canvas.width / innerWidth
  const placements = new Map<string, ReturnType<typeof placement>>()
  for (const element of document.querySelectorAll<HTMLElement>('[data-ec-target]')) {
    placements.set(element.getAttribute('data-ec-target') ?? '', placement(element, dpr))
  }
  truths.set(condition, { screen, dpr, placements })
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

/** Per-pixel comparison: a capture pixel that is not opaque, or whose color differs in any channel, is a miss. */
function differences(copy: Uint8ClampedArray, seen: Uint8ClampedArray, width: number, height: number) {
  let pixels = 0
  let translucent = 0
  let maxDelta = 0
  const mask = new ImageData(width, height)
  for (let i = 0; i < width * height; i++) {
    const o = i * 4
    const opaque = copy[o + 3] === 255
    let delta = 0
    for (let channel = 0; channel < 3; channel++) delta = Math.max(delta, Math.abs((copy[o + channel] ?? 0) - (seen[o + channel] ?? 0)))
    if (!opaque) translucent++
    else if (delta) { pixels++; maxDelta = Math.max(maxDelta, delta) }
    const bad = !opaque || delta > 0
    mask.data.set([255, bad ? 0 : 255, bad ? 0 : 255, 255], o)
  }
  return { pixels, translucent, maxDelta, mask }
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
 * Compare the held capture with the page over the target's box, under one
 * page condition. Every fixture target paints an opaque background of its
 * own, so a capture pixel left translucent is counted as a defect rather
 * than skipped.
 */
export function compare(held: HeldPixels | null, id: string, condition: PageCondition) {
  if (!held) throw new Error('Nothing is held to compare')
  const truth = truths.get(condition)
  const where = truth?.placements.get(id)
  if (!truth || !where) throw new Error(`No ${condition} screenshot holds ${id}`)
  const { screen, dpr } = truth
  const [boxX, boxY] = held.boxStore
  const [storeX, storeY] = held.store
  // A phased copy's store origin stands at the floor of the page's box, so the box starts phase px into it.
  const [phaseX, phaseY] = held.phase ?? [0, 0]
  const padX = Math.round((storeX - boxX) / 2) + phaseX
  const padY = Math.round((storeY - boxY) / 2) + phaseY
  const expected = [where.width, where.height] as const
  const row = {
    box: where.rect, offGrid: where.offGrid, store: held.store, boxStore: held.boxStore,
    rasterScale: held.rasterScale, expectedBox: expected,
  }
  if (held.rasterScale[0] !== dpr || held.rasterScale[1] !== dpr) return { ...row, otherDensity: true }
  // The larger of the two boxes is compared, so a copy cut short shows as translucent pixels.
  // A phased store is 2 CSS px larger by construction; only the page's box is compared.
  const wanted = held.phase ? expected : [Math.max(boxX, expected[0]), Math.max(boxY, expected[1])] as const
  const width = Math.min(wanted[0], screen.canvas.width - where.x)
  const height = Math.min(wanted[1], screen.canvas.height - where.y)
  // A box the screenshot cuts off is reported, never judged on its visible part.
  const clipped = width < wanted[0] || height < wanted[1]
  const seen = screen.getImageData(where.x, where.y, width, height).data
  const copy = storeWindow(held, padX, padY, width, height)
  const { pixels, translucent, maxDelta, mask } = differences(copy, seen, width, height)
  const boxMismatch = held.phase ? boxX - phaseX < expected[0] || boxY - phaseY < expected[1] : boxX !== expected[0] || boxY !== expected[1]
  const result = { ...row, compared: [width, height], clipped, pixels, translucent, maxDelta, boxMismatch, evidence: '' }
  if (pixels > 0 || translucent > 0 || boxMismatch) result.evidence = evidenceSheet(screen.canvas, where, copy, mask, width, height)
  return result
}

/** Pixels of the target's box that differ from the plain page while a copy is held: the copy disturbed the page. */
export async function pageChanged(id: string, shot: string) {
  const truth = truths.get('plain')
  const where = truth?.placements.get(id)
  if (!truth || !where) throw new Error(`No plain screenshot holds ${id}`)
  const now = await decode(shot)
  const width = Math.min(where.width, now.canvas.width - where.x)
  const height = Math.min(where.height, now.canvas.height - where.y)
  const p = truth.screen.getImageData(where.x, where.y, width, height).data
  const q = now.getImageData(where.x, where.y, width, height).data
  let pixels = 0
  for (let i = 0; i < p.length; i += 4) if (p[i] !== q[i] || p[i + 1] !== q[i + 1] || p[i + 2] !== q[i + 2]) pixels++
  return pixels
}


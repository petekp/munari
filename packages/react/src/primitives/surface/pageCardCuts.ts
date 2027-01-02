// Page card cuts — where an outer glow must not show, because a card on the
// page lies there and would cover the glow in the scene.
//
// The law: the glow of a card in the scene stops at the face of every page
// card that would cover it once lifted, so the face looks the same on the page
// and in the scene. The canvas is above the page, so without the cut the glow
// also lights that face, and leaves it in one frame at the lift: 40.5 to 27 of
// 255, 8 px in from a 14 px corner, and back at the landing (three.js and
// /gpu, m2, 2026-12-25). Fading the glow there instead would only slow the
// change down.
//
// A card is not cut while its page copy is hidden, nor on the submission that
// first draws it, because the draw covers the glow itself from then on. A card
// that contains the lit one is its ground and stays lit.
//
// Ownership: both entries' lights call `read` for each draw of a glow and
// `rest` once it is out; pageCardPaint.ts reads the page, pageCardWatch.ts asks
// for a draw when it changes, and the two glow shaders apply the cuts.

import { isUnderPageHold, type LandingRect } from '@munari/core'
import { pageCards, pageCardsVersion, type PageCard } from '../../lib/pageCards'
import { createPaintPass, type PaintPass, type PaintedBox } from './pageCardPaint'
import { addPageCardWatcher, followPageCardBoxes, type PageCardWatcher } from './pageCardWatch'

/** Floats per cut: the box's center and half size, its radii, its clip's edges, then its alpha and three spare. */
export const CUT_FLOATS = 16

/** Per-draw identity token (such as a frame's draw list) scoped so glows in one draw share rects without leaking across draws. */
export interface PageCardDrawFrame {
  readonly length: number
}

export interface GlowDraw {
  /** The lit card's Surface. */
  readonly owner: unknown
  /** The lit card's page element. */
  readonly element: Element | null | undefined
  readonly renderOrder: number
  readonly canvas: HTMLCanvasElement
  /** The size of what the draw renders into, in its own pixels. */
  readonly target: readonly [number, number]
  /** Where the glow reaches on a canvas of this CSS size, in canvas CSS px, or null when it is off it. */
  readonly reach: (width: number, height: number) => LandingRect | null
  /** Whether this draw is the first to show `card` in the scene. */
  readonly isLifting: (card: PageCard) => boolean
  /** Optional per-draw token allowing multiple glows in the same draw to share rect reads without leaking across synchronous draws. */
  readonly frame?: PageCardDrawFrame
}

export interface PageCardCuts {
  /** The cuts for one draw of the glow, `CUT_FLOATS` each, in the target's pixels. */
  read(draw: GlowDraw): Float32Array<ArrayBuffer>
  /** The glow is out, so a change on the page asks for no draw. */
  rest(): void
}

interface DrawPassCache {
  readonly canvas: HTMLCanvasElement
  readonly frame: PageCardDrawFrame | null
  readonly version: number
  readonly pass: PaintPass
  readonly cards: readonly PageCard[]
  readonly rects: WeakMap<Element, DOMRect>
}

let latest: DrawPassCache | null = null
/** One read of the page and element rects serves every glow sharing a draw `frame` token. */
function currentPass(canvas: HTMLCanvasElement, frame?: PageCardDrawFrame): DrawPassCache {
  if (frame === undefined) {
    return { canvas, frame: null, version: pageCardsVersion, pass: createPaintPass(), cards: [...pageCards], rects: new WeakMap() }
  }
  if (latest?.canvas !== canvas || latest.frame !== frame || latest.version !== pageCardsVersion) {
    latest = { canvas, frame, version: pageCardsVersion, pass: createPaintPass(), cards: [...pageCards], rects: new WeakMap() }
    queueMicrotask(() => { latest = null })
  }
  return latest
}

function rectOf(cache: DrawPassCache, element: Element): DOMRect {
  let rect = cache.rects.get(element)
  if (!rect) {
    rect = element.getBoundingClientRect()
    cache.rects.set(element, rect)
  }
  return rect
}

const overlaps = (a: LandingRect, b: LandingRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
const contains = (outer: LandingRect, inner: LandingRect) =>
  outer.left <= inner.left && outer.top <= inner.top && outer.right >= inner.right && outer.bottom >= inner.bottom

/** The lit card's page box, or the middle of its glow while the card holds no place on the page. */
function litBoxOf(cache: DrawPassCache, element: GlowDraw['element'], { left, top, right, bottom }: LandingRect): LandingRect {
  const box = element ? rectOf(cache, element) : undefined
  if (box && box.width > 0 && box.height > 0) return box
  const [x, y] = [(left + right) / 2, (top + bottom) / 2]
  return { left: x, top: y, right: x, bottom: y }
}

/** The cards that stop the glow within `reach`, client CSS px. */
function cutCards({ owner, element, renderOrder, canvas, isLifting }: GlowDraw, reach: LandingRect, cache: DrawPassCache): readonly PageCard[] {
  // The scene draws nothing of a card outside its box, so what it paints out there stops no glow.
  const { pass: paint, cards } = cache
  const near = cards.filter((card) => card.owner !== owner && overlaps(rectOf(cache, card.element), reach))
  const lifting = cards.filter(isLifting)
  const litBox = litBoxOf(cache, element, reach)
  return near.filter((card) => {
    // Read even when it is hidden, so the watch sees it come back.
    paint.read(card.element)
    const isHidden = isUnderPageHold(card.element) || lifting.some((other) => other.element.contains(card.element))
    if (isHidden) return false
    const wouldCover = card.canvas() !== canvas || card.covers(renderOrder)
    const isGround = (element && card.element.contains(element)) || contains(rectOf(cache, card.element), litBox)
    return wouldCover && !isGround
  })
}

/** Chrome paints a box on whole device pixels. */
const onDevicePixels = ({ left, top, right, bottom }: LandingRect): LandingRect => {
  const ratio = window.devicePixelRatio || 1
  const snap = (edge: number) => Math.round(edge * ratio) / ratio
  return { left: snap(left), top: snap(top), right: snap(right), bottom: snap(bottom) }
}

function cutsOf(draw: GlowDraw, cache: DrawPassCache): Float32Array<ArrayBuffer> {
  const origin = rectOf(cache, draw.canvas)
  const local = draw.reach(origin.width, origin.height)
  if (!local || origin.width <= 0 || origin.height <= 0) return new Float32Array(0)
  const reach: LandingRect = {
    left: local.left + origin.left, top: local.top + origin.top, right: local.right + origin.left, bottom: local.bottom + origin.top,
  }
  const boxes: PaintedBox[] = []
  for (const card of cutCards(draw, reach, cache)) {
    for (const box of cache.pass.paintedBy(card.element)) if (overlaps(box.rect, reach) && overlaps(box.clip, reach)) boxes.push(box)
  }
  const scaleX = draw.target[0] / origin.width
  const scaleY = draw.target[1] / origin.height
  const inTarget = (box: LandingRect): LandingRect => {
    const { left, top, right, bottom } = onDevicePixels(box)
    return { left: (left - origin.left) * scaleX, top: (top - origin.top) * scaleY, right: (right - origin.left) * scaleX, bottom: (bottom - origin.top) * scaleY }
  }
  const cuts = new Float32Array(boxes.length * CUT_FLOATS)
  boxes.forEach(({ rect, radii, clip, alpha }, i) => {
    const box = inTarget(rect)
    const shown = inTarget(clip)
    const scale = Math.min(scaleX, scaleY)
    cuts.set([
      (box.left + box.right) / 2, (box.top + box.bottom) / 2, (box.right - box.left) / 2, (box.bottom - box.top) / 2,
      ...radii.map((radius) => radius * scale),
      shown.left, shown.top, shown.right, shown.bottom,
      alpha,
    ], i * CUT_FLOATS)
  })
  return cuts
}

// A draw asked for this long ago is not coming to this glow: its card left the
// canvas's view, say, with the glow still on. The next read watches again.
const UNREAD_MS = 1000

/** The cuts of one glow. `redraw` draws its canvas before the browser next paints. */
export function createPageCardCuts(redraw: () => void): PageCardCuts {
  let askedAt: number | null = null
  let stop: (() => void) | null = null
  const rest = () => {
    stop?.()
    stop = null
  }
  const watcher: PageCardWatcher = {
    redraw() {
      const now = performance.now()
      askedAt ??= now
      if (now - askedAt > UNREAD_MS) rest()
      else redraw()
    },
    readings: new Map(),
  }
  return {
    read(draw) {
      askedAt = null
      const cache = currentPass(draw.canvas, draw.frame)
      watcher.readings = cache.pass.readings
      stop ??= addPageCardWatcher(watcher)
      followPageCardBoxes(cache.pass)
      return cutsOf(draw, cache)
    },
    rest,
  }
}

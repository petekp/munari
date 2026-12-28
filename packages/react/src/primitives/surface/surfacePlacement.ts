// Surface placement observation — a Surface's box can move with no event
// that names it: a layout shift, an ancestor's transform, a Web Animation.
// ResizeObserver sees sizes only (decision #42). One shared observer reads the
// watched boxes every frame while anything moves and wakes only the watches
// whose boxes changed. After SETTLE_FRAMES unchanged frames it rests: it
// requests no frame and leaves browser observers armed to wake it.
// A frame callback on every display frame kept Chrome producing frames on a
// page that drew nothing: the idle tear-planner and fisheye /gpu pages spent
// 9.2-12.2 ms/s of main thread with it and 1.2-1.8 ms/s without it, as much
// as a blank page (probe:idle-render cost mode, m2, Chrome 159, three rounds,
// 2026-12-13).
// Owners keep projection and holds; this observer only reports changes. A
// watch that throws is reported each time it throws, and the others still
// run: one throw used to end the frame loop for every watch on the page
// (m2, Chrome 159, 2026-12-10).
//
// At rest a sized box is held by two IntersectionObservers whose root boxes
// sit one CSS px inside it at one corner and one px past it at the opposite
// corner. Any move or resize changes the share of the box inside at least
// one of them. Chrome truncates a fractional rootMargin to a whole CSS px,
// so a root box equal to a box that starts at 100.3 px misses a 0.25 px move;
// the whole-pixel pair sees 1/64 px moves from any fractional start
// (gate:idle-zero placement page, m2, Chrome 159, 2026-12-13). A box that
// overflow clips on both sides of one axis, or clips entirely, cannot be
// held this way: a page with one keeps sampling every frame, as before.

interface Box { readonly element: Element; readonly left: number; readonly top: number; readonly width: number; readonly height: number }
interface Watch { readonly opacity: boolean; readonly elements: readonly (() => Element | null | undefined)[]; readonly changed: () => void; readonly readClip?: () => string; clip?: string; boxes: readonly (Box | null)[] }

/** Unchanged frames before the observer rests. A script animation at 30 fps on a 120 Hz display moves a box every fourth frame. */
const SETTLE_FRAMES = 4
/** Properties whose animation cannot move or clip a box, so a running animation of only these lets the observer rest. */
const PAINT_ONLY = new Set(['opacity', 'color', 'backgroundColor', 'filter', 'boxShadow', 'outlineColor', 'fill', 'stroke'])
/** An overflow clip narrower than this on an edge is treated as no clip: box and clip edges come from different roundings. */
const CLIP_EDGE = 1 / 32

const watches = new Set<Watch>()
let frame: number | null = null
let unchangedFrames = 0
/** Disarms the rest observers; null while sampling every frame. */
let disarm: (() => void) | null = null
/** Set when a watched box cannot be held at rest; cleared by the next change. */
let unholdable = false

function sample(): boolean {
  const cache = new Map<Element, Box>()
  let moved = false
  for (const watch of [...watches]) try {
    const boxes = watch.elements.map(read => {
      const element = read()
      if (!element) return null
      const existing = cache.get(element)
      if (existing) return existing
      const { left, top, width, height } = element.getBoundingClientRect()
      const box = { element, left, top, width, height }
      cache.set(element, box)
      return box
    })
    const clip = watch.readClip?.()
    const changed = clip !== watch.clip || boxes.some((box, index) => {
      const before = watch.boxes[index]
      return box?.element !== before?.element || box?.left !== before?.left || box?.top !== before?.top || box?.width !== before?.width || box?.height !== before?.height
    })
    watch.boxes = boxes
    watch.clip = clip
    if (changed) { moved = true; watch.changed() }
  } catch (error) { reportError(error) }
  if (moved) unholdable = false
  return moved
}

function tick() {
  frame = null
  unchangedFrames = sample() ? 0 : unchangedFrames + 1
  // A callback may already have scheduled a frame while registering a watch.
  if (watches.size === 0 || frame !== null) return
  if (unchangedFrames < SETTLE_FRAMES || unholdable || animating()) frame = requestAnimationFrame(tick)
  else rest()
}

/** Leaves rest. `now` samples at once, for wakes that arrive after this frame's animation-frame callbacks have run. */
function wake(now: boolean) {
  if (watches.size === 0) return
  unchangedFrames = 0
  if (disarm) {
    disarm()
    disarm = null
    if (now) sample()
  }
  frame ??= requestAnimationFrame(tick)
}

/** Each watched element with its box from the last sample. */
function watchedBoxes(): Map<Element, Box> {
  const boxes = new Map<Element, Box>()
  for (const watch of watches) for (const box of watch.boxes) if (box) boxes.set(box.element, box)
  return boxes
}

/** Whether a running, time-driven animation that can move or clip a box targets a watched element or its ancestor. */
function animating(): boolean {
  const elements = [...watchedBoxes().keys()]
  for (const document of new Set(elements.map(element => element.ownerDocument))) {
    for (const animation of document.getAnimations()) {
      if (animation.playState !== 'running' || animation.timeline !== document.timeline) continue
      const effect = animation.effect
      if (!(effect instanceof KeyframeEffect) || !effect.target) continue
      const properties = effect.getKeyframes().flatMap(keyframe => Object.keys(keyframe)).filter(key => !['offset', 'computedOffset', 'easing', 'composite'].includes(key))
      const target = effect.target
      if (properties.every(property => PAINT_ONLY.has(property))) {
        if (properties.includes('opacity') && [...watches].some(w => w.opacity && w.boxes.some(box => box && target.contains(box.element)))) return true
        continue
      }
      if (elements.some(element => target.contains(element))) return true
    }
  }
  return false
}

/** The next float32 above `ratio`: Chrome compares intersection ratios against thresholds in single precision. */
function nextRatio(ratio: number): number {
  const view = new DataView(new ArrayBuffer(4))
  view.setFloat32(0, ratio)
  view.setUint32(0, view.getUint32(0) + 1)
  return view.getFloat32(0)
}

/**
 * Arms one root box at the box's current position. The first report gives the
 * share inside; the trap then fires on any other share. `onFirst` sees the
 * first report, to find boxes the pair cannot hold.
 */
function trapBox(element: Element, [left, top, right, bottom]: readonly [number, number, number, number], onMove: () => void, onFirst: (entry: IntersectionObserverEntry) => void): () => void {
  const document = element.ownerDocument
  const viewport = document.documentElement
  const rootMargin = `${-top}px ${right - viewport.clientWidth}px ${bottom - viewport.clientHeight}px ${-left}px`
  let observer: IntersectionObserver
  const arm = (threshold: number[], ratio: number | null) => {
    observer = new IntersectionObserver(entries => {
      const entry = entries.at(-1)
      if (!entry) return
      if (ratio === null) {
        observer.disconnect()
        onFirst(entry)
        const share = entry.intersectionRatio
        arm(share >= 1 ? [1] : [share, nextRatio(share)], share)
      } else if (entry.intersectionRatio !== ratio) onMove()
    }, { root: document, rootMargin, threshold })
    observer.observe(element)
  }
  arm([0], null)
  return () => observer.disconnect()
}

/** Whether overflow clips the box on both sides of one axis, so no root box sees a move along it. */
function clippedAcross(entry: IntersectionObserverEntry): boolean {
  const box = entry.boundingClientRect, seen = entry.intersectionRect, root = entry.rootBounds
  if (!root) return false
  const clippedAt = (seenEdge: number, boxEdge: number, rootEdge: number, inward: number) => (seenEdge - (inward > 0 ? Math.max(boxEdge, rootEdge) : Math.min(boxEdge, rootEdge))) * inward > CLIP_EDGE
  const clippedX = clippedAt(seen.left, box.left, root.left, 1) && clippedAt(seen.right, box.right, root.right, -1)
  const clippedY = clippedAt(seen.top, box.top, root.top, 1) && clippedAt(seen.bottom, box.bottom, root.bottom, -1)
  return clippedX || clippedY
}

/** Fires once a box that overflow clips entirely shows in the viewport. Until then its moves cannot be seen, on the page or in a copy. */
function trapShown(element: Element, onShown: () => void): () => void {
  const observer = new IntersectionObserver(entries => { if (entries.at(-1)?.isIntersecting) onShown() }, { root: element.ownerDocument, threshold: [0] })
  observer.observe(element)
  return () => observer.disconnect()
}

function rest() {
  const disposers: (() => void)[] = []
  let first = true
  // The first report of each observer describes the armed state; a change
  // between the last sample and arming shows up only there.
  const settle = () => { if (first) { first = false; if (sample()) wake(false) } }
  const moved = () => wake(true)
  const boxes = watchedBoxes()
  const elements = [...boxes.keys()]
  const documents = new Set(elements.map(element => element.ownerDocument))

  const resize = new ResizeObserver(() => { if (first) settle(); else moved() })
  for (const element of elements) resize.observe(element)
  // The root boxes are set from the viewport's size: a resize or a scrollbar that comes or goes moves their edges.
  for (const document of documents) resize.observe(document.documentElement)
  disposers.push(() => resize.disconnect())

  for (const [element, { left, top, width, height }] of boxes) {
    if (width <= 1 || height <= 1) continue
    const right = left + width, bottom = top + height
    const onFirst = (entry: IntersectionObserverEntry) => {
      if (!entry.isIntersecting) disposers.push(trapShown(element, moved))
      else if (clippedAcross(entry)) { unholdable = true; wake(false) }
    }
    disposers.push(trapBox(element, [Math.floor(left) + 1, Math.floor(top) + 1, Math.floor(right) + 1, Math.floor(bottom) + 1], moved, onFirst))
    disposers.push(trapBox(element, [Math.ceil(left) - 1, Math.ceil(top) - 1, Math.ceil(right) - 1, Math.ceil(bottom) - 1], moved, () => {}))
  }

  // A style or class change on a box or its ancestors can move or clip it
  // without moving its corner past a root box edge: a transform that shrinks
  // it about its center, or a new border radius. Removing a watched element
  // changes its parent's children.
  const ancestors = new Set<Element>()
  for (const element of elements) for (let node: Element | null = element; node; node = node.parentElement) ancestors.add(node)
  const mutations = new MutationObserver(() => wake(false))
  for (const node of ancestors) mutations.observe(node, { attributes: true, attributeFilter: ['style', 'class'], childList: true })
  // A watch whose element is missing waits for one to be added anywhere.
  const missing = [...watches].some(watch => watch.boxes.includes(null))
  if (missing) for (const document of documents.size > 0 ? documents : [globalThis.document]) mutations.observe(document.documentElement, { childList: true, subtree: true })
  disposers.push(() => mutations.disconnect())

  // Scrolls and resizes arrive before this frame's animation-frame callbacks,
  // so waking for them samples in the frame they show.
  const wakeForEvent = () => wake(false)
  for (const document of documents) {
    for (const type of ['scroll', 'transitionrun', 'animationstart'] as const) document.addEventListener(type, wakeForEvent, { capture: true, passive: true })
    document.defaultView?.addEventListener('resize', wakeForEvent)
    disposers.push(() => {
      for (const type of ['scroll', 'transitionrun', 'animationstart'] as const) document.removeEventListener(type, wakeForEvent, { capture: true })
      document.defaultView?.removeEventListener('resize', wakeForEvent)
    })
  }
  disarm = () => { for (const dispose of disposers) dispose() }
}

export function watchSurfacePlacement(elements: Watch['elements'], changed: () => void, readClip?: () => string, opacity = false): () => void {
  const watch: Watch = { elements, changed, readClip, opacity, boxes: [] }
  watches.add(watch)
  wake(false)
  return () => {
    watches.delete(watch)
    if (watches.size > 0) return
    if (frame !== null) { cancelAnimationFrame(frame); frame = null }
    disarm?.()
    disarm = null
  }
}

// Hold marker — writes into every page frame how many Surfaces the scene holds,
// and records the page region each handoff must keep unchanged.
//
// The law: a recorded image names the hold state it shows. The marker repaints
// in a MutationObserver callback, a microtask of the task that wrote the
// library's hold, so the strip and the hold land in the same composited frame.
// A change counter beside the count lets the gate match the n-th hold change
// in the images to the n-th region recorded here; a recording that misses a
// change, or shows two in one frame, cannot be matched and is refused.
//
// A Surface counts as held by the scene while the library hides its page
// holder: the /gpu page slot ([data-gpu-page-slot], surfaceDom.ts), the root
// entry's page root ([data-munari-page]), which SurfacePageBinding.tsx makes
// hidden, inert and aria-hidden together, or the element an exclusive
// ElementSurface hides ([data-munari-held], pageHold.ts). The placeholder copy the root entry
// leaves on the page (surfacePageSnapshot.ts) is hidden, inert and
// aria-hidden too, and is rebuilt whenever the held content changes. Counted
// as a holder, each rebuild read as a hold change: a gallery card's clock
// recorded one every 100 ms of a crossing, and a resize while held recorded
// one mid-resize (gate:handoff-fidelity, 2026-12-07). Neither counts inside a
// capture's parked host ([data-munari-parked], parking.ts), which holds copies
// of page content, never a holder. The light scenes' lamp clones the whole
// page into one, so a held postcard's page root had a copy there. Counted, the
// copy's arrival read as a second lift, and its rebuild 233 ms into the
// landing as a hold change compared across the card's flight: 8,542–32,156 px
// at Δ39–59 (gate:handoff-fidelity, 2026-12-08).
//
// The region of a change is the union of every holder's ink box: each element
// in the holder, widened by its outline and its outer box-shadows, so a focus
// ring or a shadow the page paints is compared too. A change's region also
// keeps the ink each holder had when last measured, because a lift moves the
// holder's content into the scene before the change is recorded, while the
// page frame it is compared against still shows that ink. Measured at the lift
// alone, gpu-studio's region was the empty slot and left out the card's
// 40 px shadow (gate:handoff-fidelity, 2026-12-06). A root entry's page root
// is measured from page load, as a /gpu page slot is; measured only once
// hidden, its first lift kept none of that ink (review, 2026-12-10). It joins
// the region once hidden. Joined at load, genie's film window, never
// minimized, put its video in every region (2026-12-11). Each change also records
// every rounded edge the page paints inside each holder, so the gate can find
// the corner ramps (cornerRamp.ts): border boxes, the inner edges of borders,
// outline edges, and unblurred shadow edges. They are measured from the
// page's own CSS (pageInk.ts), independently of the library, at each change and whenever
// a holder changes size. A transformed element is not measured, so its
// corners get no exception. A holder the library removes from layout keeps
// the region and edges it last had. Page content a case names
// in `include` joins the region, so a holder whose height is wrong at a
// handoff shows as the content below it moving.
//
// While a text field has focus, each change also records the boxes Chrome's
// caret overlap layer can cover, and always the boxes of scaled images, of
// rotated or scaled content that holds or sits in a holder, and of content a
// linear translation moves, as a case names them (pageInk.ts, movingInk.ts,
// #93, #100, #101, #104).
//
// installHoldMarker runs in the page: it is serialized and reads no module
// scope. The ink measurements it shares with the caret boxes come from the
// page globals installPageInk and installMovingInk set, which must run first.

import type { RoundedBox } from './cornerRamp.ts'
import type { MovingBox } from './movingInk.ts'

export interface HoldRect { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

export interface HoldChange {
  readonly held: number
  readonly sequence: number
  readonly region: HoldRect | null
  readonly excluded: readonly HoldRect[]
  readonly rounded: readonly RoundedBox[]
  readonly afterCaret: readonly HoldRect[]
  readonly selected: readonly HoldRect[]
  readonly scaled: readonly HoldRect[]
  readonly transformed: readonly HoldRect[]
  readonly moving: readonly MovingBox[]
}

export interface HoldMarkerScope {
  /** Surfaces the scene holds now. */
  held(): number
  /** Holds frame timestamps at the last frame's until the window after the next hold change ends. */
  press(): void
  /** Every hold change since install, oldest first. */
  readonly changes: HoldChange[]
  /** The [held, sequence] an image shows, or null when the strip is unreadable. */
  read(context: CanvasRenderingContext2D, scaleX: number, scaleY: number): readonly [number, number] | null
  dispose(): void
}

declare global {
  interface Window {
    __handoffHoldMarker?: HoldMarkerScope
  }
}

export interface HoldMarkerOptions {
  /** Animation frames performance.now and frame timestamps stay still after each hold change. */
  readonly freezeFrames: number
  /** Selectors for page UI the scene's own controls change during a handoff. */
  readonly exclude: readonly string[]
  /** Selectors for page content outside the Surface that a handoff must not move. */
  readonly include: readonly string[]
  /** Selectors for images that may draw one level off where scaled (decisions.md #100). */
  readonly scaled?: readonly string[]
  /** Selectors for content that may draw two levels off where rotated or scaled (decisions.md #104). */
  readonly transformed?: readonly string[]
}

export function installHoldMarker({ freezeFrames, exclude, include, scaled = [], transformed = [] }: HoldMarkerOptions): HoldMarkerScope {
  if (Object.hasOwn(window, '__handoffHoldMarker')) throw new Error('A hold marker already owns this page')
  const pageInk = window.__handoffPageInk
  if (!pageInk) throw new Error('installPageInk must run in the page before the hold marker')
  const movingInk = window.__handoffMovingInk
  if (!movingInk) throw new Error('installMovingInk must run in the page before the hold marker')
  const { inkReach, untransformed, elementEdges } = pageInk
  const cell = 4
  const left = 2
  const top = 18
  const preamble = [1, 1, 0, 1, 0, 0, 1, 0]
  const payloadBits = 8
  const strip = document.createElement('canvas')
  strip.width = (preamble.length + payloadBits * 2) * cell
  strip.height = cell
  strip.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:${strip.width}px;height:${cell}px;z-index:2147483647;pointer-events:none`
  strip.dataset.handoffHoldMarker = ''
  const ink = strip.getContext('2d')
  if (!ink) throw new Error('The hold marker needs a 2D context')

  const known = new Set<HTMLElement>()
  // Edges are otherwise measured only at a hold change, so a Surface resized
  // on the page would be held with the edges of its old size.
  const resized = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      if (!(target instanceof HTMLElement)) continue
      holderEdges(target)
      const measured = isHeld(target) ? null : inkBox(target)
      if (measured) lastRegion.set(target, measured)
    }
  })
  const isHeld = (element: HTMLElement) => element.style.visibility === 'hidden' &&
    (element.hasAttribute('data-gpu-page-slot') || (element.inert && element.getAttribute('aria-hidden') === 'true'))
  const heldOnce = new WeakSet<HTMLElement>()
  const measured = () => {
    for (const element of document.querySelectorAll('[data-gpu-page-slot], [data-munari-page], [data-munari-held]')) {
      if (!(element instanceof HTMLElement) || known.has(element) || element.closest('[data-munari-parked]')) continue
      known.add(element)
      resized.observe(element)
    }
    for (const element of known) {
      if (element.isConnected) continue
      known.delete(element)
      resized.unobserve(element)
    }
    return [...known]
  }
  const holders = () => measured().filter((element) => {
    if (isHeld(element)) heldOnce.add(element)
    return element.hasAttribute('data-gpu-page-slot') || heldOnce.has(element)
  })
  const count = () => holders().filter(isHeld).length

  const lastRegion = new WeakMap<HTMLElement, HoldRect>()
  const union = (a: HoldRect | null, b: HoldRect) => a
    ? { left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) }
    : b
  const inkBox = (holder: HTMLElement): HoldRect | null => {
    let box: HoldRect | null = null
    for (const element of [holder, ...holder.querySelectorAll('*')]) {
      const rect = element.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) continue
      const reach = inkReach(element)
      box = union(box, { left: rect.left - reach, top: rect.top - reach, right: rect.right + reach, bottom: rect.bottom + reach })
    }
    return box
  }
  const region = () => {
    let box: HoldRect | null = null
    const inRegion = new Set(holders())
    for (const element of measured()) {
      const now = inkBox(element)
      const before = lastRegion.get(element)
      if (now) lastRegion.set(element, now)
      const kept = now && before ? union(before, now) : now ?? before
      if (kept && inRegion.has(element)) box = union(box, kept)
    }
    for (const element of include.flatMap(selector => [...document.querySelectorAll(selector)])) {
      const rect = element.getBoundingClientRect()
      box = union(box, { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom })
    }
    return box
  }
  const lastRounded = new WeakMap<HTMLElement, RoundedBox[]>()
  // Content the scene took is the same retained nodes, standing elsewhere;
  // it is measured there and moved back by where it stood in its holder.
  const lastContent = new WeakMap<HTMLElement, { children: Element[]; dx: number; dy: number }>()
  const holderEdges = (holder: HTMLElement) => {
    const content = [...holder.querySelectorAll('*')]
    const painting = content.some((element) => {
      const rect = element.getBoundingClientRect()
      return rect.width > 0 || rect.height > 0
    })
    const at = holder.getBoundingClientRect()
    const first = holder.firstElementChild
    if (painting && first) {
      const stood = first.getBoundingClientRect()
      lastContent.set(holder, { children: [...holder.children], dx: stood.left - at.left, dy: stood.top - at.top })
    }
    const away = painting ? undefined : lastContent.get(holder)
    const awayFirst = away?.children[0]
    const laidOut = at.width > 0 || at.height > 0
    if (away && awayFirst?.isConnected && !holder.contains(awayFirst) && laidOut && untransformed(holder) && untransformed(awayFirst)) {
      const stands = awayFirst.getBoundingClientRect()
      const x = at.left + away.dx - stands.left
      const y = at.top + away.dy - stands.top
      const moved = away.children.flatMap((child) => [child, ...child.querySelectorAll('*')]).flatMap(elementEdges)
        .map((edge) => ({ ...edge, left: edge.left + x, top: edge.top + y, right: edge.right + x, bottom: edge.bottom + y }))
      lastRounded.set(holder, [...elementEdges(holder), ...moved])
    } else if (painting || !lastRounded.has(holder)) lastRounded.set(holder, [holder, ...content].flatMap(elementEdges))
    return lastRounded.get(holder) ?? []
  }
  const rounded = () => holders().flatMap(holderEdges)

  // The document selection's boxes inside the holders, from the page's own
  // Range geometry (selectionEdge.ts). Selected content the scene took keeps
  // the boxes it had on the page; a collapsed selection has none.
  let lastSelected: HoldRect[] = []
  const selected = () => {
    const selection = document.getSelection()
    if (!selection || selection.isCollapsed) {
      lastSelected = []
      return lastSelected
    }
    const shown = holders().filter((holder) => !isHeld(holder))
    const boxes: HoldRect[] = []
    for (let index = 0; index < selection.rangeCount; index++) {
      const range = selection.getRangeAt(index)
      if (!shown.some((holder) => holder.contains(range.startContainer) || holder.contains(range.endContainer))) continue
      for (const rect of range.getClientRects()) {
        if (rect.width > 0 && rect.height > 0) boxes.push({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom })
      }
    }
    if (boxes.length > 0) lastSelected = boxes
    return lastSelected
  }
  const onSelection = () => void selected()

  const isInHolder = (field: Element) => holders().some((holder) => holder.contains(field))
  const afterCaret = () => pageInk.afterCaret(isInHolder)
  const onFocus = () => void afterCaret()
  const scaledBoxes = () => pageInk.scaled(scaled, isInHolder)
  const holdsOrIsHeld = (element: Element) => holders().some((holder) => holder.contains(element) || element.contains(holder))
  const transformedBoxes = () => pageInk.transformed(transformed, holdsOrIsHeld)
  const moving = () => movingInk.moving(isInHolder)

  // The gate's own strips change at every handoff by design.
  const ownStrips = ['[data-screencast-clock]', '[data-handoff-hold-marker]']
  const excluded = () => [...exclude, ...ownStrips].flatMap(selector => [...document.querySelectorAll(selector)].map(element => {
    const rect = element.getBoundingClientRect()
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
  }))

  // Scenes time their motion by performance.now or by the timestamp an
  // animation frame callback receives; both stand still while frozen.
  // Frame timestamps stand still from a press, so motion timed by them shows
  // the same pose in the last page frame before the change and in the window
  // after it. The logo's idle float moved between them, and its rows read
  // Δ28–70; stilled from the press, Δ1–2 (gate:handoff-fidelity, 2026-12-08).
  // performance.now runs until the change: frozen from the press too,
  // scene/logo-still made no hold change in 8 of 8 recordings. It stands
  // still at the first reading in the animation-frame callback that changed
  // the hold, so a clock that callback reads measures no time on the next
  // frame. Frozen when the marker saw the change, after that frame's render,
  // R3F's next delta stepped the logo's lift ramp, and frame 2 differed from
  // frame 1 by 373–1,246 px (Δ2–4) in 14 of 14 DPR 2 lifts; frozen at the
  // first reading, frames 2–6 equal frame 1 in 6 of 6 (2026-12-08). Later
  // readers in that callback see time step back once, by at most its run time.
  const realNow = performance.now.bind(performance)
  const pageRaf = window.requestAnimationFrame
  const realRaf = pageRaf.bind(window)
  let frozenAt: number | null = null
  let pressedAt: number | null = null
  let lastFrame = 0
  let thaw = 0
  let firstRead: number | null = null
  let reading = false
  let callbackRead: number | null = null
  Object.defineProperty(performance, 'now', { configurable: true, value: () => {
    if (frozenAt !== null) return frozenAt
    const now = realNow()
    if (reading && firstRead === null) firstRead = now
    return now
  } })
  window.requestAnimationFrame = (callback) => realRaf((time) => {
    lastFrame = pressedAt ?? frozenAt ?? time
    reading = true
    firstRead = null
    try {
      callback(lastFrame)
    } finally {
      reading = false
      callbackRead = firstRead
      queueMicrotask(() => {
        callbackRead = null
      })
    }
  })
  // A lift can take moving or transformed content out of its holder before
  // the change is recorded, and a hold can blur the focused field, so the
  // boxes kept for them are measured at every page frame. Kept from the last
  // change alone, fixture/gpu/motion-live's bar was measured 106 px from
  // where the frames showed it (2026-12-08).
  let tracking = true
  const track = () => {
    if (!tracking) return
    moving()
    transformedBoxes()
    scaledBoxes()
    afterCaret()
    realRaf(track)
  }
  realRaf(track)
  const freeze = () => {
    frozenAt ??= callbackRead ?? realNow()
    const id = ++thaw
    let remaining = freezeFrames
    const step = () => {
      if (id !== thaw) return
      if (--remaining > 0) {
        realRaf(step)
        return
      }
      frozenAt = null
      pressedAt = null
    }
    realRaf(step)
  }

  const changes: HoldChange[] = []
  // A change is any change in which holders are held, so one Surface lifting
  // while another lands in the same task is a change with the same count.
  let shown: ReadonlySet<HTMLElement> | null = null
  const paint = () => {
    const heldNow = holders().filter(isHeld)
    if (shown && heldNow.length === shown.size && heldNow.every((holder) => shown?.has(holder))) return
    const held = Math.min(heldNow.length, 15)
    if (shown) {
      if (freezeFrames > 0) freeze()
      changes.push({ held, sequence: changes.length + 1, region: region(), excluded: excluded(), rounded: rounded(), afterCaret: afterCaret(), selected: selected(), scaled: scaledBoxes(), transformed: transformedBoxes(), moving: moving() })
    } else {
      region()
      rounded()
      afterCaret()
      selected()
      scaledBoxes()
      transformedBoxes()
      moving()
    }
    shown = new Set(heldNow)
    const sequence = changes.length % 16
    const payload: number[] = []
    for (let i = 0; i < 4; i++) payload.push((held >>> i) & 1)
    for (let i = 0; i < 4; i++) payload.push((sequence >>> i) & 1)
    const bits = [...preamble, ...payload, ...payload.map(bit => bit ^ 1)]
    bits.forEach((bit, i) => {
      ink.fillStyle = bit ? '#fff' : '#000'
      ink.fillRect(i * cell, 0, cell, cell)
    })
  }
  const observer = new MutationObserver(paint)
  const read = (context: CanvasRenderingContext2D, scaleX: number, scaleY: number) => {
    const bits: number[] = []
    for (let i = 0; i < preamble.length + payloadBits * 2; i++) {
      const x = Math.round((left + i * cell + cell / 2) * scaleX)
      const y = Math.round((top + cell / 2) * scaleY)
      const red = context.getImageData(x, y, 1, 1).data[0]
      if (red === undefined) return null
      bits.push(red > 127 ? 1 : 0)
    }
    if (preamble.some((bit, i) => bits[i] !== bit)) return null
    const payload = bits.slice(preamble.length, preamble.length + payloadBits)
    const check = bits.slice(preamble.length + payloadBits)
    if (payload.some((bit, i) => bit === check[i])) return null
    const value = (from: number) => payload.slice(from, from + 4).reduce((sum, bit, i) => sum | (bit << i), 0)
    return [value(0), value(4)] as const
  }
  const scope: HoldMarkerScope = {
    press() {
      pressedAt = lastFrame
    },
    held: count,
    changes,
    read,
    dispose() {
      observer.disconnect()
      resized.disconnect()
      tracking = false
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('selectionchange', onSelection)
      thaw++
      frozenAt = null
      pressedAt = null
      Reflect.deleteProperty(performance, 'now')
      window.requestAnimationFrame = pageRaf
      strip.remove()
      if (window.__handoffHoldMarker === scope) Reflect.deleteProperty(window, '__handoffHoldMarker')
    },
  }
  document.body.append(strip)
  document.addEventListener('focusin', onFocus)
  document.addEventListener('selectionchange', onSelection)
  paint()
  observer.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['style', 'inert', 'aria-hidden'], childList: true })
  Object.defineProperty(window, '__handoffHoldMarker', { value: scope, configurable: true })
  return scope
}

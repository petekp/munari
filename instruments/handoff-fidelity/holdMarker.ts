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
// holder: the /gpu page slot ([data-gpu-page-slot], surfaceDom.ts) or the root
// entry's page root ([data-munari-page]), which SurfacePageBinding.tsx makes
// hidden, inert and aria-hidden together. The placeholder copy the root entry
// leaves on the page (surfacePageSnapshot.ts) is hidden, inert and
// aria-hidden too, and is rebuilt whenever the held content changes. Counted
// as a holder, each rebuild read as a hold change: a gallery card's clock
// recorded one every 100 ms of a crossing, and a resize while held recorded
// one mid-resize (gate:handoff-fidelity, 2026-12-07).
//
// The region of a change is the union of every holder's ink box: each element
// in the holder, widened by its outline and its outer box-shadows, so a focus
// ring or a shadow the page paints is compared too. A change's region also
// keeps the ink each holder had when last measured, because a lift moves the
// holder's content into the scene before the change is recorded, while the
// page frame it is compared against still shows that ink. Measured at the lift
// alone, gpu-studio's region was the empty slot and left out the card's
// 40 px shadow (gate:handoff-fidelity, 2026-12-06). Each change also records
// every rounded edge the page paints inside each holder, so the gate can find
// the corner ramps (cornerRamp.ts): border boxes, the inner edges of borders,
// outline edges, and unblurred shadow edges. They are measured from the
// page's own CSS, independently of the library, at each change and whenever
// a holder changes size. A transformed element is not measured, so its
// corners get no exception. A holder the library removes from layout keeps
// the region and edges it last had. Page content a case names
// in `include` joins the region, so a holder whose height is wrong at a
// handoff shows as the content below it moving.
//
// While a text field has focus, each change also records the boxes Chrome's
// caret overlap layer can cover (pageInk.ts, decisions.md #93).
//
// installHoldMarker runs in the page: it is serialized and reads no module
// scope. The ink measurements it shares with the caret boxes come from the
// page global installPageInk sets, which must run first.

import type { RoundedBox } from './cornerRamp.ts'

export interface HoldRect { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

export interface HoldChange {
  readonly held: number
  readonly sequence: number
  readonly region: HoldRect | null
  readonly excluded: readonly HoldRect[]
  readonly rounded: readonly RoundedBox[]
  readonly afterCaret: readonly HoldRect[]
  readonly selected: readonly HoldRect[]
}

export interface HoldMarkerScope {
  /** Surfaces the scene holds now. */
  held(): number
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
}

/**
 * The page's real time, as performance.timeOrigin + performance.now() reads it
 * outside a hold change. The marker freezes performance.now on the page's
 * performance object only, so its prototype's method still reads the clock.
 */
export function pageClockNow(): number {
  const unfrozen: Performance = Object.getPrototypeOf(performance)
  return performance.timeOrigin + unfrozen.now.call(performance)
}

export function installHoldMarker({ freezeFrames, exclude, include }: HoldMarkerOptions): HoldMarkerScope {
  if (Object.hasOwn(window, '__handoffHoldMarker')) throw new Error('A hold marker already owns this page')
  const pageInk = window.__handoffPageInk
  if (!pageInk) throw new Error('installPageInk must run in the page before the hold marker')
  const { px, inkReach } = pageInk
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

  // A root page root carries no mark of its own while the page shows it, so
  // each holder found hidden stays known while it is connected.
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
  const holders = () => {
    for (const element of document.querySelectorAll('[data-gpu-page-slot], [data-munari-page][inert][aria-hidden="true"]')) {
      if (!(element instanceof HTMLElement) || known.has(element)) continue
      if (!element.hasAttribute('data-gpu-page-slot') && !isHeld(element)) continue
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
    for (const holder of holders()) {
      const measured = inkBox(holder)
      const before = lastRegion.get(holder)
      if (measured) lastRegion.set(holder, measured)
      const known = measured && before ? union(before, measured) : measured ?? before
      if (known) box = union(box, known)
    }
    for (const element of include.flatMap(selector => [...document.querySelectorAll(selector)])) {
      const rect = element.getBoundingClientRect()
      box = union(box, { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom })
    }
    return box
  }
  // A transform moves getBoundingClientRect off the box the computed radii
  // describe. A translation keeps the shape, so only that is measured.
  const untransformed = (element: Element) => {
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (style.scale !== 'none' || style.rotate !== 'none') return false
      if (style.transform === 'none') continue
      const matrix = new DOMMatrix(style.transform)
      const translationOnly = matrix.is2D && matrix.a === 1 && matrix.b === 0 && matrix.c === 0 && matrix.d === 1
      if (!translationOnly) return false
    }
    return true
  }
  // Every rounded edge CSS paints inside a holder: each element's border box,
  // the inner edge of its border, both edges of its outline, and the edge of
  // each unblurred outer shadow. A corner's radius grows or shrinks with its
  // edge's offset from the border box, as CSS draws it, except that the
  // spread rule's correction for radii smaller than the spread is left out.
  const lastRounded = new WeakMap<HTMLElement, RoundedBox[]>()
  const cornerRadii = (style: CSSStyleDeclaration, width: number, height: number) => {
    const corners = [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius]
      .map((value) => {
        const [x = '0', y = x] = value.split(' ')
        const length = (part: string, basis: number) => (part.endsWith('%') ? (px(part) / 100) * basis : px(part))
        return [length(x, width), length(y, height)] as const
      })
    // CSS shrinks every radius by one factor when adjacent radii overlap.
    const [tl = [0, 0], tr = [0, 0], br = [0, 0], bl = [0, 0]] = corners
    const factor = Math.min(1, width / (tl[0] + tr[0]), width / (bl[0] + br[0]), height / (tl[1] + bl[1]), height / (tr[1] + br[1]))
    return corners.map(([x, y]) => [x * factor, y * factor] as const)
  }
  const grown = (box: HoldRect, radii: readonly (readonly [number, number])[], by: number): RoundedBox => ({
    left: box.left - by, top: box.top - by, right: box.right + by, bottom: box.bottom + by,
    radii: radii.map(([x, y]) => (x > 0 && y > 0 ? [Math.max(x + by, 0), Math.max(y + by, 0)] as const : [0, 0] as const)),
  })
  type Radii = readonly (readonly [number, number])[]
  const innerBorderEdge = (style: CSSStyleDeclaration, box: HoldRect, radii: Radii): RoundedBox[] => {
    const top = px(style.borderTopWidth)
    const right = px(style.borderRightWidth)
    const bottom = px(style.borderBottomWidth)
    const left = px(style.borderLeftWidth)
    if (!(top || right || bottom || left)) return []
    const inset = [[left, top], [right, top], [right, bottom], [left, bottom]] as const
    return [{ left: box.left + left, top: box.top + top, right: box.right - right, bottom: box.bottom - bottom,
      radii: radii.map(([x, y], corner) => [Math.max(x - (inset[corner]?.[0] ?? 0), 0), Math.max(y - (inset[corner]?.[1] ?? 0), 0)] as const) }]
  }
  const outlineEdges = (style: CSSStyleDeclaration, box: HoldRect, radii: Radii): RoundedBox[] => {
    const width = style.outlineStyle === 'none' ? 0 : px(style.outlineWidth)
    if (width <= 0) return []
    const offset = px(style.outlineOffset)
    return [grown(box, radii, offset), grown(box, radii, offset + width)]
  }
  const shadowEdges = (style: CSSStyleDeclaration, box: HoldRect, radii: Radii): RoundedBox[] =>
    (style.boxShadow === 'none' ? [] : style.boxShadow.split(/,(?![^(]*\))/)).flatMap((layer) => {
      if (/\binset\b/.test(layer)) return []
      const [x = 0, y = 0, blur = 0, spread = 0] = layer.replace(/rgba?\([^)]*\)|#[0-9a-f]+|[a-z-]+\([^)]*\)/gi, '').match(/-?[\d.]+px/g)?.map(px) ?? []
      if (blur > 0) return []
      return [grown({ left: box.left + x, top: box.top + y, right: box.right + x, bottom: box.bottom + y }, radii, spread)]
    })
  const elementEdges = (element: Element): RoundedBox[] => {
    const rect = element.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) return []
    const style = getComputedStyle(element)
    const radii = cornerRadii(style, rect.width, rect.height)
    if (!radii.some(([x, y]) => x > 0 && y > 0) || !untransformed(element)) return []
    const box = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
    return [grown(box, radii, 0), ...innerBorderEdge(style, box, radii), ...outlineEdges(style, box, radii), ...shadowEdges(style, box, radii)]
  }
  // A holder whose content the library moved out, or removed from layout,
  // keeps the edges it last painted.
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

  // The gate's own strips change at every handoff by design.
  const ownStrips = ['[data-screencast-clock]', '[data-handoff-hold-marker]']
  const excluded = () => [...exclude, ...ownStrips].flatMap(selector => [...document.querySelectorAll(selector)].map(element => {
    const rect = element.getBoundingClientRect()
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
  }))

  // Scenes time their motion by performance.now or by the timestamp an
  // animation frame callback receives; both stand still while frozen.
  const realNow = performance.now.bind(performance)
  const pageRaf = window.requestAnimationFrame
  const realRaf = pageRaf.bind(window)
  let frozenAt: number | null = null
  let thaw = 0
  Object.defineProperty(performance, 'now', { configurable: true, value: () => frozenAt ?? realNow() })
  window.requestAnimationFrame = (callback) => realRaf((time) => callback(frozenAt ?? time))
  const freeze = () => {
    frozenAt ??= realNow()
    const id = ++thaw
    let remaining = freezeFrames
    const step = () => {
      if (id !== thaw) return
      if (--remaining <= 0) frozenAt = null
      else realRaf(step)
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
      changes.push({ held, sequence: changes.length + 1, region: region(), excluded: excluded(), rounded: rounded(), afterCaret: afterCaret(), selected: selected() })
    } else {
      region()
      rounded()
      afterCaret()
      selected()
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
    held: count,
    changes,
    read,
    dispose() {
      observer.disconnect()
      resized.disconnect()
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('selectionchange', onSelection)
      thaw++
      frozenAt = null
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

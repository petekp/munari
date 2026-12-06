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
// entry's page root, which SurfacePageBinding.tsx makes hidden, inert and
// aria-hidden together.
//
// The region of a change is the union of every holder's ink box: each element
// in the holder, widened by its outline and its outer box-shadows, so a focus
// ring or a shadow the page paints is compared too. Each change also records
// the rounded border box the page paints for each Surface, so the gate can
// find its corner ramp (cornerRamp.ts): the first element with a radius on
// the holder's only-child chain, at the depth measureSurfaceChrome reaches.
// It is measured from the page's own CSS, independently of the library, so a
// library that masks other corners still fails. A transformed box is not
// measured, so its corners get no exception. A holder the library removes
// from layout keeps the region and box it last had. Page content a case names
// in `include` joins the region, so a holder whose height is wrong at a
// handoff shows as the content below it moving.
//
// installHoldMarker runs in the page: it is serialized and reads no module scope.

import type { RoundedBox } from './cornerRamp.ts'

export interface HoldRect { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

export interface HoldChange {
  readonly held: number
  readonly sequence: number
  readonly region: HoldRect | null
  readonly excluded: readonly HoldRect[]
  readonly rounded: readonly RoundedBox[]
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

export function installHoldMarker({ freezeFrames, exclude, include }: HoldMarkerOptions): HoldMarkerScope {
  if (Object.hasOwn(window, '__handoffHoldMarker')) throw new Error('A hold marker already owns this page')
  // The holder, the content root the library moves into it, the root entry's
  // chrome element below that, and the five levels measureSurfaceChrome walks.
  const ROUNDED_DEPTH = 7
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
  const isHeld = (element: HTMLElement) => element.style.visibility === 'hidden' &&
    (element.hasAttribute('data-gpu-page-slot') || (element.inert && element.getAttribute('aria-hidden') === 'true'))
  const holders = () => {
    for (const element of document.querySelectorAll('[data-gpu-page-slot], [inert][aria-hidden="true"]'))
      if (element instanceof HTMLElement && (element.hasAttribute('data-gpu-page-slot') || isHeld(element))) known.add(element)
    for (const element of known) if (!element.isConnected) known.delete(element)
    return [...known]
  }
  const count = () => holders().filter(isHeld).length

  const lastRegion = new WeakMap<HTMLElement, HoldRect>()
  const px = (value: string) => Number.parseFloat(value) || 0
  const shadowReach = (shadow: string) => {
    if (shadow === 'none') return 0
    let reach = 0
    for (const layer of shadow.split(/,(?![^(]*\))/)) {
      if (/\binset\b/.test(layer)) continue
      const lengths = layer.replace(/rgba?\([^)]*\)|#[0-9a-f]+|[a-z-]+\([^)]*\)/gi, '').match(/-?[\d.]+px/g)?.map(px) ?? []
      const [x = 0, y = 0, blur = 0, spread = 0] = lengths
      reach = Math.max(reach, Math.max(Math.abs(x), Math.abs(y)) + blur + Math.max(spread, 0))
    }
    return reach
  }
  const union = (a: HoldRect | null, b: HoldRect) => a
    ? { left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) }
    : b
  const inkBox = (holder: HTMLElement): HoldRect | null => {
    let box: HoldRect | null = null
    for (const element of [holder, ...holder.querySelectorAll('*')]) {
      const rect = element.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) continue
      const style = getComputedStyle(element)
      const outline = style.outlineStyle === 'none' ? 0 : Math.max(px(style.outlineWidth) + px(style.outlineOffset), 0)
      const reach = Math.max(outline, shadowReach(style.boxShadow))
      box = union(box, { left: rect.left - reach, top: rect.top - reach, right: rect.right + reach, bottom: rect.bottom + reach })
    }
    return box
  }
  const region = () => {
    let box: HoldRect | null = null
    for (const holder of holders()) {
      const measured = inkBox(holder)
      if (measured) lastRegion.set(holder, measured)
      const known = measured ?? lastRegion.get(holder)
      if (known) box = union(box, known)
    }
    for (const element of include.flatMap(selector => [...document.querySelectorAll(selector)])) {
      const rect = element.getBoundingClientRect()
      box = union(box, { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom })
    }
    return box
  }
  const lastRounded = new WeakMap<HTMLElement, RoundedBox | null>()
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
  const roundedBox = (holder: HTMLElement): RoundedBox | null => {
    let element: Element | null = holder
    for (let depth = 0; element instanceof HTMLElement && depth < ROUNDED_DEPTH; depth++) {
      const rect = element.getBoundingClientRect()
      const style = getComputedStyle(element)
      const corners = [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius]
        .map((value) => {
          const [x = '0', y = x] = value.split(' ')
          const length = (part: string, basis: number) => (part.endsWith('%') ? (px(part) / 100) * basis : px(part))
          return [length(x, rect.width), length(y, rect.height)] as const
        })
      if (corners.some(([x, y]) => x > 0 && y > 0)) {
        if (!untransformed(element)) return null
        const [tl, tr, br, bl] = corners
        if (!tl || !tr || !br || !bl) throw new Error('A border box has four corners')
        // CSS shrinks every radius by one factor when adjacent radii overlap.
        const factor = Math.min(1, rect.width / (tl[0] + tr[0]), rect.width / (bl[0] + br[0]), rect.height / (tl[1] + bl[1]), rect.height / (tr[1] + br[1]))
        return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, radii: corners.map(([x, y]) => [x * factor, y * factor] as const) }
      }
      element = element.childElementCount === 1 ? element.firstElementChild : null
    }
    return null
  }
  const rounded = () => holders().flatMap((holder) => {
    const rect = holder.getBoundingClientRect()
    const laidOut = rect.width > 0 || rect.height > 0
    if (laidOut || !lastRounded.has(holder)) lastRounded.set(holder, roundedBox(holder))
    return lastRounded.get(holder) ?? []
  })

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
  let shown = -1
  const paint = () => {
    const held = Math.min(count(), 15)
    if (held === shown) return
    if (shown !== -1) {
      if (freezeFrames > 0) freeze()
      changes.push({ held, sequence: changes.length + 1, region: region(), excluded: excluded(), rounded: rounded() })
    } else {
      region()
      rounded()
    }
    shown = held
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
      thaw++
      frozenAt = null
      Reflect.deleteProperty(performance, 'now')
      window.requestAnimationFrame = pageRaf
      strip.remove()
      if (window.__handoffHoldMarker === scope) Reflect.deleteProperty(window, '__handoffHoldMarker')
    },
  }
  document.body.append(strip)
  paint()
  observer.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['style', 'inert', 'aria-hidden'], childList: true })
  Object.defineProperty(window, '__handoffHoldMarker', { value: scope, configurable: true })
  return scope
}

// element-capture copy laws — the shipped kept copy of a page element
// (elementCopy.ts buildElementCopy), and deliberate faults on it, each
// returning the root a capture source adopts, the store's size, and where
// the element's box lies in it.

import { buildElementCopy, type ElementCopy } from '../../packages/react/src/primitives/elementCopy'
import { copyFootprint } from '../../packages/react/src/primitives/elementFootprint'
import type { SurfaceContentBox } from '../../packages/react/src/primitives/surface/surfaceContentBoxes'

/**
 * `shipped` is buildElementCopy as useElementCapture adopts it. Each fault
 * breaks one property the law depends on and must differ from the page:
 * `fault-drop-property` drops the inlined letter-spacing, `fault-shift-1px`
 * moves the copy 1 CSS px right in its store, `fault-rounded-width` rounds
 * the box's width to whole px, `fault-precision` inlines getComputedStyle's
 * resolved values, whose lengths it rounds to 6 significant digits, and
 * `fault-held-inner` shows a held inner element as hidden, as a copy that
 * read it without lifting the hold would. `fault-frame-at-box` cuts the frame
 * at the element's box instead of its footprint (elementFootprint.ts).
 * `fault-layer-phase` lays the copy out at the element's layout phase, as if
 * no layer rounded where the page paints it (platform.md #51).
 */
export type Law = 'shipped' | 'fault-drop-property' | 'fault-shift-1px' | 'fault-rounded-width' | 'fault-precision' | 'fault-held-inner' | 'fault-frame-at-box' | 'fault-layer-phase'

export interface Built extends ElementCopy {
  /** The wrapper useElementCapture adopts: the store's size, the copy inside. */
  readonly wrapper: HTMLElement
  /** The store region a frame shows, as both bindings size it: the box's footprint. */
  readonly frame: SurfaceContentBox
}

const copies = (root: HTMLElement) => [root, ...root.querySelectorAll<HTMLElement>('[data-api-snapshot]')]

/** The target's elements in the order buildElementCopy numbers its copies: breadth first. */
function breadthFirst(target: Element): Element[] {
  const order = [target]
  for (let i = 0; i < order.length; i++) order.push(...(order[i]?.children ?? []))
  return order
}

/**
 * Restyles each copied element below the root from its page element's
 * getComputedStyle declarations, the law before Typed OM: resolved values,
 * each length rounded to 6 significant digits.
 */
function restyleFromResolvedValues(target: Element, root: HTMLElement): void {
  const sources = breadthFirst(target)
  for (const element of copies(root).slice(1)) {
    const index = Number(element.getAttribute('data-api-snapshot')?.split('-').at(-1))
    const source = sources[index]
    if (!source) throw new Error(`No page element for copy ${index}`)
    const css = getComputedStyle(source)
    element.setAttribute('style', `${Array.from(css, name => `${name}:${css.getPropertyValue(name)};`).join('')}animation:none!important;transition:none!important;`)
  }
}

export async function build(target: HTMLElement, law: Law): Promise<Built> {
  const copied = await buildElementCopy(target)
  let { size, box, paintShift } = copied
  const { root } = copied
  if (law === 'fault-drop-property') for (const element of copies(root)) element.style.removeProperty('letter-spacing')
  if (law === 'fault-shift-1px') root.style.left = `${Number.parseFloat(root.style.left) + 1}px`
  if (law === 'fault-rounded-width') {
    const width = Math.round(box.width)
    root.style.width = `${width}px`
    box = { ...box, width }
    size = [width + (size[0] - copied.box.width), size[1]]
  }
  if (law === 'fault-precision') restyleFromResolvedValues(target, root)
  if (law === 'fault-held-inner') root.querySelector<HTMLElement>('.inner')?.style.setProperty('visibility', 'hidden')
  if (law === 'fault-layer-phase') {
    const dpr = devicePixelRatio
    const phase = (value: number) => (((value * dpr) % 1) + 1) % 1 / dpr
    const x = phase(box.x - paintShift[0])
    const y = phase(box.y - paintShift[1])
    root.style.left = `${Number.parseFloat(root.style.left) + x - box.x}px`
    root.style.top = `${Number.parseFloat(root.style.top) + y - box.y}px`
    box = { ...box, x, y }
    paintShift = [0, 0]
  }
  const wrapper = document.createElement('div')
  wrapper.style.cssText = 'display:block;position:relative;margin:0;padding:0;border:0;overflow:hidden;'
  wrapper.style.width = `${size[0]}px`
  wrapper.style.height = `${size[1]}px`
  wrapper.append(root)
  const frame = law === 'fault-frame-at-box' ? box : copyFootprint({ box, paintShift }, devicePixelRatio)
  return { ...copied, root, size, box, paintShift, wrapper, frame }
}

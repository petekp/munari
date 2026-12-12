// element-capture copy laws — the candidate ways to build a kept copy of a
// page element, each returning the root a capture source adopts, its box,
// and where its host docks. Holds are what /gpu's slot path writes on
// content it draws elsewhere; a nested target's copy must not show them.

import { copyElementForCapture } from '../../packages/react/src/primitives/elementCapture'
import { applyCopyScrolls, cloneVisualSnapshot } from '../../packages/react/src/primitives/domSnapshot'
import { untransformedBox } from '../../packages/react/src/primitives/surface/untransformedBox'
import { makeCaptureRoot } from '../../packages/react/src/gpu/surfaceDom'

/**
 * `copy` is the root binding's law with its box taken from untransformedBox.
 * `copy-integer` is that law as it ships, boxed by offsetWidth/offsetHeight.
 * `copy-phased` lays the copy out at the page box's sub-pixel offset from the
 * device pixel below it, in a store one CSS px larger, so a scene that draws
 * the store at that whole device pixel shows the page's own text phase
 * without writing to the page element.
 * `clone` is the /gpu structural clone, docked beside the element.
 * The `fault-*` laws are deliberate faults that must fail.
 * A `+strip` suffix lifts holds in the subtree while the copy is read.
 */
export type Law = 'copy' | 'copy-integer' | 'copy-phased' | 'clone' | 'fault-drop-letter-spacing' | 'fault-shift-1px'

export interface Built {
  readonly root: HTMLElement
  readonly size: readonly [number, number]
  readonly scrolls: Parameters<typeof applyCopyScrolls>[0]
  readonly dockBeside: HTMLElement | null
  readonly buildMs: number
  /** The copy of the target itself, for comparing its layout with the page's. */
  readonly copyRoot: Element
  /** Device px from the store's box origin to the page box's rounded origin; null for a copy laid out at the store's origin. */
  readonly phase: readonly [number, number] | null
}

const HOLD = 'data-ec-hold'

/** What /gpu's slot path writes on content it is drawing elsewhere (surfaceDom.ts updatePageVisibility). */
export function applyHold(element: HTMLElement): void {
  element.setAttribute(HOLD, '')
  element.style.visibility = 'hidden'
  element.inert = true
  element.setAttribute('aria-hidden', 'true')
}

export function releaseHold(element: HTMLElement): void {
  element.removeAttribute(HOLD)
  element.style.removeProperty('visibility')
  element.inert = false
  element.removeAttribute('aria-hidden')
}

/** Reads the subtree as the page shows it without holds, inside one task, so no frame sees the holds lifted. */
function withHoldsLifted<T>(root: HTMLElement, read: () => T): T {
  const held = [...root.querySelectorAll<HTMLElement>(`[${HOLD}]`)]
  for (const element of held) releaseHold(element)
  try {
    return read()
  } finally {
    for (const element of held) applyHold(element)
  }
}

function buildCopy(target: HTMLElement, law: Law): Built {
  const t0 = performance.now()
  const copied = copyElementForCapture(target)
  const size: readonly [number, number] = law === 'copy-integer' ? copied.size : untransformedBox(target)
  const root = copied.element
  root.style.width = `${size[0]}px`
  root.style.height = `${size[1]}px`
  // copyElementForCapture resets transform but not the individual transform
  // properties, so a translate the page writes (#113) would move the copy.
  Object.assign(root.style, { translate: 'none', rotate: 'none', scale: 'none' })
  if (law === 'fault-shift-1px') root.style.left = '1px'
  let phase: readonly [number, number] | null = null
  let box = size
  if (law === 'copy-phased') {
    // The page paints the box at its layout offset, then moves it by its
    // ancestors' transforms; Chrome snaps the two differently, so the copy
    // takes each fraction the way the page does.
    const dpr = devicePixelRatio
    const rect = target.getBoundingClientRect()
    let transformX = 0
    let transformY = 0
    for (let element = target.parentElement; element; element = element.parentElement) {
      const { transform } = getComputedStyle(element)
      if (transform === 'none') continue
      const matrix = new DOMMatrix(transform)
      transformX += matrix.e
      transformY += matrix.f
    }
    const fraction = (device: number) => device - Math.floor(device)
    const split = (edge: number, moved: number) => {
      const total = fraction(edge * dpr)
      const byTransform = fraction(moved * dpr)
      const byLayout = fraction(total - byTransform)
      // Both fractions together may pass one device pixel; the store's origin then sits one further left.
      return { byLayout, byTransform, carry: byLayout + byTransform >= 1 ? 1 : 0, origin: Math.floor(edge * dpr) }
    }
    const x = split(rect.left, transformX)
    const y = split(rect.top, transformY)
    root.style.left = `${x.byLayout / dpr}px`
    root.style.top = `${y.byLayout / dpr}px`
    root.style.translate = `${x.byTransform / dpr}px ${y.byTransform / dpr}px`
    phase = [Math.round(rect.left * dpr) - x.origin + x.carry, Math.round(rect.top * dpr) - y.origin + y.carry]
    box = [size[0] + 2, size[1] + 2]
  }
  if (law === 'fault-drop-letter-spacing') {
    for (const element of [root, ...root.querySelectorAll<HTMLElement>('[data-api-snapshot]')]) element.style.removeProperty('letter-spacing')
  }
  // useElementCapture's wrapper, as it builds it.
  const wrapper = document.createElement('div')
  wrapper.style.cssText = 'display:block;position:relative;margin:0;padding:0;border:0;overflow:hidden;'
  wrapper.style.width = `${box[0]}px`
  wrapper.style.height = `${box[1]}px`
  wrapper.append(root)
  return { root: wrapper, size: box, scrolls: copied.scrolls, dockBeside: null, buildMs: performance.now() - t0, phase, copyRoot: root }
}

function buildClone(target: HTMLElement): Built {
  const t0 = performance.now()
  const size = untransformedBox(target)
  const snap = cloneVisualSnapshot(target)
  if (!snap) throw new Error('cloneVisualSnapshot returned nothing')
  const captureRoot = makeCaptureRoot()
  captureRoot.style.width = `${size[0]}px`
  captureRoot.style.height = `${size[1]}px`
  // The resets copyElementForCapture puts on its root: author placement
  // would otherwise move the clone inside the capture root.
  if (snap.node instanceof HTMLElement) {
    Object.assign(snap.node.style, { position: 'relative', inset: 'auto', margin: '0', transform: 'none', translate: 'none', rotate: 'none', scale: 'none', boxSizing: 'border-box', width: `${size[0]}px`, height: `${size[1]}px` })
  }
  captureRoot.replaceChildren(snap.node)
  return { root: captureRoot, size, scrolls: snap.scrolls, dockBeside: target, buildMs: performance.now() - t0, phase: null, copyRoot: snap.node }
}

export function build(target: HTMLElement, law: Law, strip: boolean): Built {
  const make = () => law === 'clone' ? buildClone(target) : buildCopy(target, law)
  const built = strip ? withHoldsLifted(target, make) : make()
  if (strip && law === 'clone') {
    // A structural clone carries the hold as markup; take it off the copy.
    for (const element of [built.root, ...built.root.querySelectorAll<HTMLElement>(`[${HOLD}]`)]) {
      if (!element.hasAttribute(HOLD)) continue
      element.removeAttribute(HOLD)
      element.style.removeProperty('visibility')
    }
  }
  return built
}


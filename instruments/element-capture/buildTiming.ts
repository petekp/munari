// element-capture build time — how long each copy law takes to build a
// copy of every target, the CMS articles included.

import { copyElementForCapture } from '../../packages/react/src/primitives/elementCapture'
import { cloneVisualSnapshot } from '../../packages/react/src/primitives/domSnapshot'
import { untransformedBox } from '../../packages/react/src/primitives/surface/untransformedBox'

const quantile = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? NaN

/**
 * Each sample follows a style change on the target (a custom property it
 * inherits), so it includes the style recalculation a rebuild after a
 * mutation pays; a warm read of unchanged styles would understate it. A
 * built copy is attached to a parked host and laid out inside the sample,
 * since a structural clone defers its style and layout work to that point.
 */
const parked = () => {
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-100000px;top:0;contain:layout paint'
  document.body.append(host)
  return host
}

function timeLaw(target: HTMLElement, law: 'copy' | 'clone' | 'read', samples: number) {
  const times: number[] = []
  const host = parked()
  for (let i = -2; i < samples; i++) {
    target.style.setProperty('--ec-rev', String(i))
    const t0 = performance.now()
    if (law === 'copy') {
      const copied = copyElementForCapture(target)
      untransformedBox(target)
      host.replaceChildren(copied.element)
      void copied.element.offsetHeight
    } else if (law === 'read') {
      // The computed-style reads alone: the floor of a law that reads every computed property.
      let length = 0
      for (const element of [target, ...target.querySelectorAll('*')]) {
        const css = getComputedStyle(element)
        length += Array.from(css, (name) => css.getPropertyValue(name)).join('').length
      }
      void length
    } else {
      const snap = cloneVisualSnapshot(target)
      if (snap) host.replaceChildren(snap.node)
      if (snap?.node instanceof HTMLElement) void snap.node.offsetHeight
    }
    const ms = performance.now() - t0
    if (i >= 0) times.push(ms)
  }
  target.style.removeProperty('--ec-rev')
  host.remove()
  times.sort((a, b) => a - b)
  return { p50: quantile(times, 0.5), p95: quantile(times, 0.95), max: times[times.length - 1] ?? NaN, samples }
}

export function timing() {
  const rows = []
  for (const element of document.querySelectorAll<HTMLElement>('[data-ec-target]')) {
    const id = element.getAttribute('data-ec-target') ?? ''
    const elements = element.querySelectorAll('*').length + 1
    const samples = elements > 4000 ? 12 : elements > 1000 ? 20 : 40
    rows.push({ id, elements, copy: timeLaw(element, 'copy', samples), read: timeLaw(element, 'read', samples), clone: timeLaw(element, 'clone', samples) })
  }
  return rows
}


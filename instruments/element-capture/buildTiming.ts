// element-capture build time — how long the shipped copy takes to build,
// how long the frames it builds across get, and what reading every computed
// property costs through getComputedStyle and through Typed OM.

import { buildElementCopy } from '../../packages/react/src/primitives/elementCopy'
import { ELEMENT_COPY_LIMIT } from '../../packages/react/src/primitives/elementCopyContract'

const quantile = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? Number.NaN
const summary = (times: number[]) => {
  const sorted = [...times].sort((a, b) => a - b)
  return { p50: quantile(sorted, 0.5), p95: quantile(sorted, 0.95), max: sorted.at(-1) ?? Number.NaN }
}

/** The longest gap between animation frames while `work` runs: the frame the build held up most. */
async function withFrameGaps<T>(work: () => Promise<T>): Promise<{ result: T; ms: number; longestFrame: number }> {
  let last = 0
  let longest = 0
  let running = true
  const tick = (now: number) => {
    if (last) longest = Math.max(longest, now - last)
    last = now
    if (running) requestAnimationFrame(tick)
  }
  await new Promise(requestAnimationFrame)
  requestAnimationFrame(tick)
  try {
    const started = performance.now()
    const result = await work()
    const ms = performance.now() - started
    await new Promise(requestAnimationFrame)
    return { result, ms, longestFrame: longest }
  } finally {
    running = false
  }
}

/**
 * Each sample follows a style change on the target (a custom property it
 * inherits), so it includes the style recalculation a rebuild after a
 * mutation pays; a warm read of unchanged styles would understate it.
 */
async function timeBuild(target: HTMLElement, samples: number) {
  const builds: number[] = []
  const frames: number[] = []
  for (let i = -2; i < samples; i++) {
    target.style.setProperty('--ec-rev', String(i))
    const { ms, longestFrame } = await withFrameGaps(() => buildElementCopy(target))
    if (i >= 0) {
      builds.push(ms)
      frames.push(longestFrame)
    }
  }
  target.style.removeProperty('--ec-rev')
  return { build: summary(builds), longestFrame: summary(frames) }
}

function timeReads(target: HTMLElement, samples: number) {
  const elements = [target, ...target.querySelectorAll('*')]
  const resolved: number[] = []
  const typed: number[] = []
  let length = 0
  for (let i = -2; i < samples; i++) {
    target.style.setProperty('--ec-rev', String(i))
    let started = performance.now()
    for (const element of elements) {
      const css = getComputedStyle(element)
      length += Array.from(css, name => css.getPropertyValue(name)).join('').length
    }
    const resolvedMs = performance.now() - started
    target.style.setProperty('--ec-rev', `${i}b`)
    started = performance.now()
    for (const element of elements) {
      for (const [name, values] of element.computedStyleMap()) length += name.length + Array.from(values, String).join('').length
    }
    const typedMs = performance.now() - started
    if (i >= 0) {
      resolved.push(resolvedMs)
      typed.push(typedMs)
    }
  }
  target.style.removeProperty('--ec-rev')
  void length
  return { resolved: summary(resolved), typed: summary(typed) }
}

export async function timing() {
  const rows = []
  for (const element of document.querySelectorAll<HTMLElement>('[data-ec-target]')) {
    const id = element.getAttribute('data-ec-target') ?? ''
    const elements = element.querySelectorAll('*').length + 1
    if (elements > ELEMENT_COPY_LIMIT) {
      rows.push({ id, elements, reads: timeReads(element, 4) })
      continue
    }
    const samples = elements > 1000 ? 8 : elements > 200 ? 16 : 32
    let built
    try {
      built = await timeBuild(element, samples)
    } catch (error) {
      rows.push({ id, elements, refused: String(error) })
      continue
    }
    rows.push({ id, elements, ...built, reads: timeReads(element, samples) })
  }
  return rows
}

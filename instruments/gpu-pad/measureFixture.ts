// Chrome measurement fixture — one card per arm, each measured by
// `measureSurfaceChrome` as a Surface measures it on each new paint.
//
// `measureCost.mjs` serves this page and drives it through
// `window.chromeMeasure`. Every arm is a 300 x 200 card inside a wrapper. The
// "plain" card paints no chrome; "rest" casts a shadow and an outline that do
// not move; "transition" runs a linear box-shadow transition; "overshoot"
// runs one eased with cubic-bezier(0.3, 1.8, 0.6, 1); "custom" casts
// `var(--room)` while its wrapper transitions `--room`. `restart()` starts
// every transition anew, so the next measurement of an arm is its first of
// that animation. Each transition runs for TRANSITION_MS, longer than any
// block, so it is running when measured. `reachLoaded()` makes the page's
// first measurement and waits for the reach `measureSurfaceChrome` loads on
// demand.

import { measureSurfaceChrome } from '@petepetrash/munari/advanced'

const TRANSITION_MS = 60_000
export const ARMS = ['plain', 'rest', 'transition', 'overshoot', 'custom'] as const
type Arm = (typeof ARMS)[number]

const css = `
  @property --room { syntax: '<length>'; inherits: true; initial-value: 0px; }
  body { margin: 0; background: #f4f4f4; }
  .cm-wrap { padding: 40px; }
  .cm-card { width: 300px; height: 200px; padding: 16px; box-sizing: border-box; border-radius: 16px; background: #fff; font: 15px sans-serif; }
  .cm-rest .cm-card { box-shadow: 0 12px 24px rgba(0, 0, 0, 0.3); outline: 2px solid #2563eb; outline-offset: 3px; }
  .cm-transition .cm-card { box-shadow: 8px 0 0 0 #111; transition: box-shadow ${TRANSITION_MS}ms linear; }
  .cm-overshoot .cm-card { box-shadow: 8px 0 0 0 #111; transition: box-shadow ${TRANSITION_MS}ms cubic-bezier(0.3, 1.8, 0.6, 1); }
  .cm-transition.cm-on .cm-card, .cm-overshoot.cm-on .cm-card { box-shadow: 120px 0 0 0 #111; }
  .cm-custom { --room: 8px; transition: --room ${TRANSITION_MS}ms linear; }
  .cm-custom.cm-on { --room: 120px; }
  .cm-custom .cm-card { box-shadow: var(--room) 0 0 0 #111; }
`

const style = document.createElement('style')
style.textContent = css
document.head.append(style)
const cards = new Map<Arm, HTMLElement>()
const wraps: HTMLElement[] = []
for (const arm of ARMS) {
  const wrap = document.createElement('div')
  wrap.className = `cm-wrap cm-${arm}`
  const card = document.createElement('div')
  card.className = 'cm-card'
  card.textContent = 'One letter a month, and nothing else.'
  wrap.append(card)
  document.body.append(wrap)
  cards.set(arm, card)
  wraps.push(wrap)
}

function card(arm: Arm): HTMLElement {
  const el = cards.get(arm)
  if (!el) throw new Error(`The chrome measurement fixture has no ${arm} arm`)
  return el
}

/** Reads a style to make the browser apply every change made before it, so the next change starts a transition. */
const flushStyle = (el: Element) => getComputedStyle(el).boxShadow.length

function restart() {
  for (const wrap of wraps) wrap.classList.remove('cm-on')
  for (const el of [...wraps, ...cards.values()]) el.style.transition = 'none'
  flushStyle(document.body)
  for (const el of [...wraps, ...cards.values()]) el.style.transition = ''
  flushStyle(document.body)
  for (const wrap of wraps) wrap.classList.add('cm-on')
  for (const el of cards.values()) flushStyle(el)
}

/** Microseconds for one measurement of `arm`, timed over `calls` calls in one task. */
function timeCalls(arm: Arm, calls: number): number {
  const el = card(arm)
  const start = performance.now()
  for (let i = 0; i < calls; i++) measureSurfaceChrome(el)
  return ((performance.now() - start) * 1000) / calls
}

/** Microseconds for the first measurement of each arm after its transitions restart, summed over `restarts` restarts. */
function timeFirst(arm: Arm, restarts: number): number {
  const el = card(arm)
  let total = 0
  for (let i = 0; i < restarts; i++) {
    restart()
    const start = performance.now()
    measureSurfaceChrome(el)
    total += performance.now() - start
  }
  return (total * 1000) / restarts
}

/** Microseconds for one measurement of `arm` in each of `frames` animation frames, the first thing each frame does. */
function timeFrames(arm: Arm, frames: number): Promise<number> {
  const el = card(arm)
  return new Promise((resolve) => {
    let total = 0
    let left = frames
    const tick = () => {
      const start = performance.now()
      measureSurfaceChrome(el)
      total += performance.now() - start
      if (--left > 0) requestAnimationFrame(tick)
      else resolve((total * 1000) / frames)
    }
    requestAnimationFrame(tick)
  })
}

const outset = (arm: Arm) => measureSurfaceChrome(card(arm)).outset

const LOAD_TIMEOUT_MS = 5000

/** Milliseconds and frames from the page's first measurement of a running overshoot to the first that covers it. */
function reachLoaded(): Promise<{ ms: number; frames: number }> {
  restart()
  const start = performance.now()
  return new Promise((resolve, reject) => {
    let frames = 0
    const tick = () => {
      if (outset('overshoot') > 120) return resolve({ ms: performance.now() - start, frames })
      if (performance.now() - start > LOAD_TIMEOUT_MS) return reject(new Error(`the animation reach did not load within ${LOAD_TIMEOUT_MS} ms`))
      frames++
      requestAnimationFrame(tick)
    }
    tick()
  })
}

Object.assign(window, { chromeMeasure: { arms: ARMS, restart, reachLoaded, timeCalls, timeFirst, timeFrames, outset, isolated: crossOriginIsolated } })

// Placement wake — the shared placement observer requests no animation frame
// while nothing moves, and each kind of move still reaches its watch.
//
// Each case builds a box, watches it, waits for the observer to rest, counts
// the animation-frame callbacks the page runs over a rest window, then moves
// the box and records each report. The page runs no animation-frame loop of
// its own: a probe loop keeps Chrome producing frames, so a browser observer
// would report moves that it misses on a page at rest. Moves come from
// timers, style sheets and scrolls instead. A move counts as seen when the
// observer reported a change and its last report read the box where it
// settled.
import { watchSurfacePlacement } from '../../packages/react/src/primitives/surface/surfacePlacement'

const REST_SETTLE_MS = 400
const REST_WINDOW_MS = 300
const MOVE_WAIT_MS = 300

declare global {
  interface Window {
    __frameCallbacks: number
    __placement: {
      cases: string[]
      start: (name: string) => Promise<{ restCallbacks: number }>
      move: (name: string) => Promise<CaseResult>
      idle: (count: number, ms: number) => Promise<{ callbacks: number, watches: number }>
    }
  }
}

interface Rect { left: number, top: number, width: number, height: number }
interface CaseResult { name: string, reports: number, firstReportMs: number | null, settledAt: Rect, lastReport: Rect | null, reportsWhileMoving?: number }
interface Case { build: (stage: HTMLElement, sheet: CSSStyleSheet) => { watched: (() => Element | null)[], target: () => Element | null, readClip?: () => string }, move: (sheet: CSSStyleSheet) => void | Promise<void>, waitMs?: number }

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const rectOf = (element: Element): Rect => { const { left, top, width, height } = element.getBoundingClientRect(); return { left, top, width, height } }
const add = (parent: Element, css: string, id?: string) => {
  const element = document.createElement('div')
  element.style.cssText = css
  if (id) element.id = id
  parent.appendChild(element)
  return element
}
const BOX = 'position:absolute;width:100px;height:40px;background:#c33'
const SCROLLER = 'position:absolute;left:50px;top:50px;width:300px;height:200px;overflow:hidden'
const byId = (id: string) => {
  const element = document.getElementById(id)
  if (!element) throw new Error(`no element #${id}`)
  return element
}
const one = (element: Element) => ({ watched: [() => element], target: () => element })
const rule = (sheet: CSSStyleSheet, css: string): void => { sheet.insertRule(css, sheet.cssRules.length) }

/** Moves through a style sheet or a sibling reach no observer on the box's own element or its ancestors' attributes. */
const CASES = {
  'sheet: left +0.25px': { build: s => one(add(s, `${BOX};left:100px;top:100px`, 't')), move: sheet => rule(sheet, '#t{left:100.25px !important}') },
  'sheet: fractional start, +0.25px': { build: s => one(add(s, `${BOX};left:100.3px;top:100.7px`, 't')), move: sheet => rule(sheet, '#t{left:100.55px !important}') },
  'sheet: fractional start, -1/64px': { build: s => one(add(s, `${BOX};left:100.3px;top:100.7px`, 't')), move: sheet => rule(sheet, `#t{top:${100.7 - 1 / 64}px !important}`) },
  'sheet: width +0.25px': { build: s => one(add(s, `${BOX};left:100px;top:100px`, 't')), move: sheet => rule(sheet, '#t{width:100.25px !important}') },
  'layout shift: sibling above grows 0.5px': {
    build: s => {
      const column = add(s, 'position:absolute;left:100px;top:100px;width:100px')
      add(column, 'height:10px', 'above')
      return one(add(column, 'height:40px;background:#33c'))
    },
    move: sheet => rule(sheet, '#above{height:10.5px !important}'),
  },
  'sheet: ancestor scale(0.95) about its center': {
    build: s => one(add(add(s, 'position:absolute;left:200px;top:200px;width:100px;height:40px', 'a'), 'width:100px;height:40px;background:#c33')),
    move: sheet => rule(sheet, '#a{transform:scale(0.95)}'),
  },
  'sheet: ancestor rotate 45deg to 20deg': {
    build: s => one(add(add(s, 'position:absolute;left:200px;top:200px;width:100px;height:40px;transform:rotate(45deg)', 'a'), 'width:100px;height:40px;background:#c33')),
    move: sheet => rule(sheet, '#a{transform:rotate(20deg) !important}'),
  },
  'sheet: ancestor rotateY 0 to 30deg under perspective': {
    build: s => one(add(add(add(s, 'position:absolute;left:200px;top:200px;perspective:400px'), 'width:100px;height:40px', 'a'), 'width:100px;height:40px;background:#c33')),
    move: sheet => rule(sheet, '#a{transform:rotateY(30deg)}'),
  },
  'style: ancestor translateX(0.25px)': {
    build: s => one(add(add(s, 'position:absolute;left:0;top:0', 'a'), `${BOX};left:100px;top:100px`)),
    move: () => { byId('a').style.transform = 'translateX(0.25px)' },
  },
  'style: border radius on a clipping ancestor': {
    build: s => {
      const clip = add(s, 'position:absolute;left:100px;top:100px;width:120px;height:60px;overflow:hidden', 'clip')
      const box = add(clip, 'width:120px;height:60px;background:#c33')
      return { watched: [() => box], target: () => box, readClip: () => getComputedStyle(clip).borderRadius }
    },
    move: () => { byId('clip').style.borderRadius = '12px' },
  },
  'animation: ancestor element.animate() started at rest': {
    build: s => one(add(add(s, 'position:absolute;left:0;top:0', 'a'), `${BOX};left:100px;top:100px`)),
    move: () => { byId('a').animate([{ transform: 'translateX(0)' }, { transform: 'translateX(60px)' }], { duration: 500, fill: 'forwards' }) },
    waitMs: 800,
  },
  'animation: ancestor CSS transition': {
    build: s => one(add(add(s, 'position:absolute;left:0;top:0;transition:transform 500ms linear', 'a'), `${BOX};left:100px;top:100px`)),
    move: () => { byId('a').style.transform = 'translateX(60px)' },
    waitMs: 800,
  },
  'scroll: nested scroller scrollTop +1': {
    build: s => {
      const scroller = add(s, 'position:absolute;left:50px;top:50px;width:300px;height:200px;overflow:auto', 'scroller')
      return one(add(add(scroller, 'position:relative;height:1000px'), `${BOX};left:20px;top:60px`))
    },
    move: () => { byId('scroller').scrollTop += 1 },
  },
  'scroll: document scrolls 1px': { build: s => one(add(s, `${BOX};left:100px;top:100px`)), move: () => { window.scrollBy(0, 1) } },
  'clip: partly clipped, sheet moves 0.25px up': { build: s => one(add(add(s, SCROLLER), `${BOX};left:20px;top:180px`, 't')), move: sheet => rule(sheet, '#t{top:179.75px !important}') },
  'clip: partly clipped, sheet moves 0.25px down': { build: s => one(add(add(s, SCROLLER), `${BOX};left:20px;top:180px`, 't')), move: sheet => rule(sheet, '#t{top:180.25px !important}') },
  'clip: hidden entirely, sheet moves it into view': { build: s => one(add(add(s, SCROLLER), `${BOX};left:20px;top:400px`, 't')), move: sheet => rule(sheet, '#t{top:100px !important}') },
  'clip: clipped above and below, sheet moves 0.25px': {
    build: s => one(add(add(s, 'position:absolute;left:50px;top:50px;width:300px;height:20px;overflow:hidden'), `${BOX};left:20px;top:-10px`, 't')),
    move: sheet => rule(sheet, '#t{top:-9.75px !important}'),
  },
  'zero-size marker beside a sized box, layout shift': {
    build: s => {
      const column = add(s, 'position:absolute;left:100px;top:100px;width:100px')
      add(column, 'height:10px', 'above')
      const box = add(column, 'height:40px;background:#33c')
      const marker = add(column, 'width:0;height:0')
      return { watched: [() => box, () => marker], target: () => marker }
    },
    move: sheet => rule(sheet, '#above{height:10.5px !important}'),
  },
  'element: the watched element is replaced': {
    build: s => {
      const holder = add(s, 'position:absolute;left:100px;top:100px', 'holder')
      add(holder, 'width:100px;height:40px;background:#c33')
      return { watched: [() => holder.firstElementChild], target: () => holder.firstElementChild }
    },
    move: () => {
      const replacement = document.createElement('div')
      replacement.style.cssText = 'width:80px;height:40px;background:#3c3'
      byId('holder').replaceChildren(replacement)
    },
  },
  'element: a missing element appears': {
    build: () => {
      const read = () => document.getElementById('late')
      return { watched: [read], target: read }
    },
    move: () => { add(byId('stage'), `${BOX};left:100px;top:100px`, 'late') },
  },
  'viewport: grows, then sheet moves the box right': { build: s => one(add(s, `${BOX};left:100px;top:100px`, 't')), move: sheet => rule(sheet, '#t{left:150px !important}') },
} satisfies Record<string, Case>
const caseByName: ReadonlyMap<string, Case> = new Map(Object.entries(CASES))

let current: { stop: () => void, reports: { at: number, rect: Rect | null }[], target: () => Element | null, sheet: CSSStyleSheet } | null = null

const stage = byId('stage')

window.__placement = {
  cases: Object.keys(CASES),
  async start(name) {
    const spec = caseByName.get(name)
    if (!spec) throw new Error(`no case ${name}`)
    current?.stop()
    window.scrollTo(0, 0)
    stage.replaceChildren()
    const style = document.createElement('style')
    stage.appendChild(style)
    const sheet = style.sheet
    if (!sheet) throw new Error('the case style sheet did not attach')
    const { watched, target, readClip } = spec.build(stage, sheet)
    const reports: { at: number, rect: Rect | null }[] = []
    const report = () => { const element = target(); reports.push({ at: performance.now(), rect: element ? rectOf(element) : null }) }
    const stop = readClip ? watchSurfacePlacement(watched, report, readClip) : watchSurfacePlacement(watched, report)
    current = { stop, reports, target, sheet }
    await sleep(REST_SETTLE_MS)
    const before = window.__frameCallbacks
    await sleep(REST_WINDOW_MS)
    return { restCallbacks: window.__frameCallbacks - before }
  },
  async move(name) {
    const spec = caseByName.get(name)
    if (!spec || !current) throw new Error(`case ${name} was not started`)
    const { reports, target, sheet } = current
    const already = reports.length
    const movedAt = performance.now()
    await spec.move(sheet)
    const waitMs = spec.waitMs ?? MOVE_WAIT_MS
    await sleep(waitMs)
    const element = target()
    if (!element) throw new Error(`${name}: no element after the move`)
    const seen = reports.slice(already)
    const first = seen[0]
    const result: CaseResult = { name, reports: seen.length, firstReportMs: first ? first.at - movedAt : null, settledAt: rectOf(element), lastReport: seen.at(-1)?.rect ?? null }
    if (spec.waitMs) result.reportsWhileMoving = seen.filter(entry => entry.at - movedAt < 500).length
    current.stop()
    current = null
    return result
  },
  async idle(count, ms) {
    current?.stop()
    current = null
    stage.replaceChildren()
    const stops = Array.from({ length: count }, (_, index) => {
      const box = add(stage, `${BOX};left:${(index % 6) * 120 + 10.3}px;top:${Math.floor(index / 6) * 60 + 10.7}px`)
      return watchSurfacePlacement([() => box], () => {})
    })
    await sleep(REST_SETTLE_MS)
    const before = window.__frameCallbacks
    await sleep(ms)
    const callbacks = window.__frameCallbacks - before
    for (const stop of stops) stop()
    return { callbacks, watches: count }
  },
}

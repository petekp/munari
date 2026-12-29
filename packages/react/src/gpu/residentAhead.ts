// Resident ahead — the Surfaces past the residency band that stay awake, so that
// a scroll takes fewer pictures.
//
// The law: an engine that makes each picture on the main thread takes it while
// the page rests. The nearest sleeping Surface wakes first, one at a time. One
// that scrolls out of the band stays awake. The page boxes of all awake Surfaces,
// on every canvas of the page, cover no more than one band does (decisions.md
// #86). One whose content changes past the band sleeps until it enters it again.
//
// The fault, 2026-12-29: on the lab's Materials page at 390 by 664 px, a
// scroll of 1,800 px woke samples that took 30 pictures, and 26 on the next
// pass. Each stopped the page for 15 to 30 ms (headless WebKit 27.2 at 3x, M5).
//
// Ownership: `proximity.ts` owns the band and tells this module what enters and
// leaves it. `surfaceRest.ts` stops a Surface past the band from working.

import { distanceFromWindow } from './overscan'

/** A Surface a tracker watches, as this module needs it. */
export interface AheadEntry {
  readonly element: HTMLElement
  resident: boolean
  /** The observer's last answer, which also counts what a nested scroller clips. */
  isOutsideBand: boolean
  /** Whether it may be awake outside the band. */
  mayStayAhead(): boolean
  setResident(resident: boolean): void
}

export interface ResidentAhead {
  /** An entry entered or left the band. */
  changed(): void
  /** An entry is watched no more. */
  left(): void
  /** Whether an entry that leaves the band stays awake, as far as the limit allows. */
  keeps(entry: AheadEntry): boolean
  dispose(): void
}

interface Canvas {
  readonly entries: ReadonlyMap<Element, AheadEntry>
  readonly keep: number
}

// Chosen, not measured: longer than a finger rests between two flicks.
const REST_MS = 400
// One wake is a React commit, a picture and an upload. The gap lets input and frames between two of them.
const BETWEEN_WAKES_MS = 100

const canvases = new Set<Canvas>()
let timer: ReturnType<typeof setTimeout> | undefined

function whenIdle(run: () => void): void {
  if ('requestIdleCallback' in globalThis) requestIdleCallback(run, { timeout: 1000 })
  else setTimeout(run, 0)
}

const mostArea = () => window.innerWidth * (window.innerHeight + 2 * Math.max(...Array.from(canvases, ({ keep }) => keep)))

// A playing video asks for a frame for each of its own, however far away it is.
const canStayAhead = (entry: AheadEntry) => entry.mayStayAhead() && !entry.element.querySelector('video')

function place(entry: AheadEntry, keep: number) {
  const box = entry.element.getBoundingClientRect()
  const distance = distanceFromWindow(box)
  const isPastBand = distance > keep
  // Near the window but clipped away by a nested scroller: `surfaceRest.ts` sees it inside the band, so it would go on working.
  const isClippedAway = entry.isOutsideBand && !isPastBand
  return { entry, area: box.width * box.height, distance, isPastBand, isClippedAway }
}

function measure() {
  const placed = Array.from(canvases).flatMap(({ entries, keep }) => Array.from(entries.values(), (entry) => place(entry, keep)))
  const resident = placed.filter(({ entry }) => entry.resident)
  return {
    placed,
    covered: resident.reduce((sum, { area }) => sum + area, 0),
    farthestFirst: resident.filter(({ isPastBand }) => isPastBand).sort((a, b) => b.distance - a.distance),
  }
}

function trim(): void {
  const most = mostArea()
  const { farthestFirst, ...measured } = measure()
  let { covered } = measured
  for (const { entry, area } of farthestFirst) {
    if (covered <= most && canStayAhead(entry)) continue
    entry.setResident(false)
    covered -= area
  }
}

function wakeNearest(): void {
  if (canvases.size === 0) return
  const most = mostArea()
  for (const { entry, isClippedAway } of measure().placed) if (isClippedAway) entry.setResident(false)
  const { placed, covered, farthestFirst } = measure()
  const nearest = placed
    .filter(({ entry, area, isClippedAway }) => !entry.resident && !isClippedAway && area > 0 && area <= most)
    .sort((a, b) => a.distance - b.distance)
    .find(({ entry }) => canStayAhead(entry))
  if (!nearest) return
  const replaced = farthestFirst.filter(({ distance }) => distance > nearest.distance)
  const freed = replaced.reduce((sum, { area }) => sum + area, 0)
  if (covered - freed + nearest.area > most) return
  nearest.entry.setResident(true)
  trim()
  wait(BETWEEN_WAKES_MS)
}

function wait(ms: number): void {
  clearTimeout(timer)
  timer = setTimeout(() => {
    const started = timer
    whenIdle(() => {
      const isInterrupted = timer !== started
      if (!isInterrupted) wakeNearest()
    })
  }, ms)
}

const onScroll = () => wait(REST_MS)

/** Joins one canvas's Surfaces to the page's shared limit and its one timer. */
export function joinResidentAhead(entries: ReadonlyMap<Element, AheadEntry>, keep: number): ResidentAhead {
  const canvas: Canvas = { entries, keep }
  if (canvases.size === 0) window.addEventListener('scroll', onScroll, { capture: true, passive: true })
  canvases.add(canvas)
  return {
    changed() {
      trim()
      wait(REST_MS)
    },
    left: () => wait(REST_MS),
    keeps: (entry) => canStayAhead(entry) && !place(entry, keep).isClippedAway,
    dispose() {
      canvases.delete(canvas)
      if (canvases.size > 0) {
        wait(REST_MS)
        return
      }
      clearTimeout(timer)
      window.removeEventListener('scroll', onScroll, { capture: true })
    },
  }
}

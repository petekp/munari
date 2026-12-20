// Browser refusal — the refusal, across the page's mounted Surfaces and
// SurfaceCanvases on either entry, that the visitor's browser causes rather
// than the page's own content.
//
// The law: the page reports, among the refusals its registered readers
// report, the one that comes first in BROWSER_REFUSAL_RANK; null while none
// does. Each Surface's refusal is read through the resolver its status uses,
// so the page and a Surface cannot disagree (decisions.md #130). A root
// SurfaceCanvas registers its own reader too, because the three.js content
// beside its Surfaces, such as a model or a hand, draws only through its
// renderer. A refusal the author can fix, such as a table part or a material
// that failed to load, never counts: the notice this feeds tells a visitor
// their browser is the reason.
//
// The faults it answers: `supportsCapture()` is true wherever a capture engine
// runs, so a page that keyed its notice on it said nothing where capture worked
// and the renderer refused. There the Selection scene shows the browser's plain
// highlight with no glass (gate:degraded with DEGRADED_RENDERER=1, M2,
// 2026-12-15). Only /gpu Surfaces registered here until 2026-12-19, so with
// Chrome's GPU disabled the six three.js demos whose renderer could not start
// showed no notice while their effects were missing (instruments/no-gpu, M2).
//
// Ownership: each Surface and root SurfaceCanvas registers one reader for its
// mount and says when its status inputs change; this module keeps the page's
// answer and wakes its readers only when that answer changes.

import { useSyncExternalStore } from 'react'
import type { SurfaceRefusalCode, SurfaceStatusCode } from './surfaceStatus'

// Every refusal code is classified here, so a new code fails the typecheck
// until someone decides whether the browser causes it. A number is its rank
// among browser refusals, lowest first; null marks a refusal the page causes.
const BROWSER_REFUSAL_RANK = {
  'capture-unavailable': 0,
  'adapter-unavailable': 1,
  'renderer-unavailable': 2,
  'software-rendering': 3,
  'video-capture-engine': 4,
  'video-move-unavailable': 5,
  'material-unavailable': null,
  'material-attributes-missing': null,
  'live-fallback': null,
  'form-explicit-association': null,
  'form-owner-outside': null,
  'form-unowned-radio': null,
  'unsupported-content': null,
  'video-unsupported': null,
  'video-controls': null,
  'video-captions': null,
  'video-encrypted': null,
  'video-source-unavailable': null,
  'video-cross-origin': null,
  'video-frame-unavailable': null,
  'video-preparation-unavailable': null,
  'table-part': null,
  'counter-outside': null,
  'content-too-large': null,
  'no-single-box': null,
  'placement-scroll': null,
  'placement-transform': null,
  'placement-effect': null,
} as const satisfies Record<SurfaceRefusalCode, number | null>

/** A refusal the visitor's browser causes, not the Surface's content or the author's code. */
export type SurfaceBrowserRefusal = {
  [Code in keyof typeof BROWSER_REFUSAL_RANK]: (typeof BROWSER_REFUSAL_RANK)[Code] extends number ? Code : never
}[keyof typeof BROWSER_REFUSAL_RANK]

function rankOf(code: SurfaceStatusCode | null): number | null {
  if (code === null || !Object.hasOwn(BROWSER_REFUSAL_RANK, code)) return null
  // SAFETY: hasOwn just held, so `code` is a key of the rank table.
  return BROWSER_REFUSAL_RANK[code as SurfaceRefusalCode]
}

type RefusalRead = () => SurfaceStatusCode | null
const readers = new Set<RefusalRead>()
// Set only while a component reads the page's answer, so a page that never
// calls useSurfaceBrowserRefusal carries none of the code below this pair.
let onReadersChange: (() => void) | null = null

/** A Surface's refusal may have changed. */
export function noteBrowserRefusalChange(): void {
  onReadersChange?.()
}

/** Registers `read`, which returns a Surface's current refusal, until the returned function runs. */
export function registerBrowserRefusal(read: RefusalRead): () => void {
  readers.add(read)
  onReadersChange?.()
  return () => {
    readers.delete(read)
    onReadersChange?.()
  }
}

const listeners = new Set<() => void>()
let answer: SurfaceBrowserRefusal | null = null
let scheduled = false

function firstBrowserRefusal(): SurfaceBrowserRefusal | null {
  let first: SurfaceBrowserRefusal | null = null
  let firstRank = Infinity
  for (const read of readers) {
    const code = read()
    const rank = rankOf(code)
    if (rank === null || rank >= firstRank) continue
    // SAFETY: rankOf gives a number only for a browser refusal.
    first = code as SurfaceBrowserRefusal
    firstRank = rank
  }
  return first
}

function settle(): void {
  scheduled = false
  if (listeners.size === 0) return
  const next = firstBrowserRefusal()
  if (next === answer) return
  answer = next
  for (const listener of [...listeners]) listener()
}

function scheduleSettle(): void {
  if (scheduled) return
  scheduled = true
  queueMicrotask(settle)
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    answer = firstBrowserRefusal()
    onReadersChange = scheduleSettle
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) onReadersChange = null
  }
}

// While nothing subscribes, nothing keeps `answer` current, so a first render
// reads the Surfaces directly.
const readAnswer = (): SurfaceBrowserRefusal | null => (listeners.size === 0 ? firstBrowserRefusal() : answer)

/**
 * The refusal that the visitor's browser causes for a mounted Surface or
 * SurfaceCanvas on this page, from either entry, such as
 * `'adapter-unavailable'` where WebGPU has no adapter or
 * `'renderer-unavailable'` where a three.js SurfaceCanvas could start neither
 * WebGPU nor WebGL 2, or null while the browser refuses none. When Surfaces are
 * refused for different reasons, the most basic one wins: capture before the
 * adapter, the adapter before the renderer. A refusal the page causes, such as
 * `'table-part'` or `'material-unavailable'`, does not count; each Surface's
 * own reason stays on its status (`useSurfaceStatus()` on the root entry,
 * `onStatusChange` on `/gpu`).
 */
export function useSurfaceBrowserRefusal(): SurfaceBrowserRefusal | null {
  return useSyncExternalStore(subscribe, readAnswer, () => null)
}

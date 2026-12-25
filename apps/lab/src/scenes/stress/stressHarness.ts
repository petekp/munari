// Stress harness — runs the stress page's sections one at a time and decides
// each section's pass or fail from what the library reports.
//
// The law: a section passes only when every check it made passed, it
// finished inside its time limit, no error escaped to the window while it
// ran, and after it unmounted the library holds nothing for it: `paintStats()`
// lists no live source and the document keeps no page slot or canvas the
// section made. A section that never made a check fails, so a script that
// returns early cannot pass by saying nothing. Sections mount one at a time
// and are judged on their own cleanup, so one section's pressure cannot fail
// the next one. A check this adapter cannot judge is unverified, never
// passed: a section whose other checks all passed reports `unverified`, which
// fails nothing and counts as no pass (decisions.md #112: pixel verdicts
// belong on a hardware GPU).
//
// Ownership: each section module owns its fixture and its checks; this module
// owns sequencing, the time limit, the error watch, the cleanup check and the
// frame-gap record.

import { useEffect, useRef, type ComponentType } from 'react'
import { useLatest } from '../../lib/useLatest'
import { paintStats } from '@petepetrash/munari/gpu'
import type { StressSectionId } from './stressCoverage'

export type StressCheckOutcome = 'pass' | 'fail' | 'unverified'

export interface StressCheck {
  readonly name: string
  readonly outcome: StressCheckOutcome
  readonly detail: string
}

export interface StressFrameRecord {
  readonly frames: number
  readonly longestGapMs: number
  readonly p95GapMs: number
}

export type StressVerdict = 'pass' | 'fail' | 'unverified' | 'skip'

/** The WebGPU adapter the page draws with: `software` is a fallback adapter, such as SwiftShader on a hosted runner. */
export type StressAdapter = 'hardware' | 'software'

export interface StressSectionResult {
  readonly id: StressSectionId
  readonly verdict: StressVerdict
  readonly checks: readonly StressCheck[]
  /** What the section measured and does not judge. */
  readonly notes: readonly string[]
  readonly durationMs: number
  readonly frames: StressFrameRecord
  /** Why the section did not run, for a `skip`. */
  readonly skipped: string | null
}

/** Browser input that the instrument sends. */
export interface StressPointer {
  click(clientX: number, clientY: number): Promise<void>
  move(clientX: number, clientY: number): Promise<void>
}

export interface StressContext {
  readonly pressure: number
  readonly signal: AbortSignal
  /** Null in a tab no instrument drives, where click checks are unverified. */
  readonly pointer: StressPointer | null
  readonly engine: StressEngine
  readonly adapter: StressAdapter
  check(name: string, pass: boolean, detail: string): void
  /** Records a declared check this adapter cannot judge, with the reason. */
  unverified(name: string, reason: string): void
  /** Reports a measurement the gate prints on every run and does not judge. */
  note(text: string): void
  /** Waits `count` animation frames. */
  frames(count: number): Promise<void>
  /** Waits until `ready()` holds, checking once a frame; false after `timeoutMs`. */
  until(ready: () => boolean, timeoutMs: number): Promise<boolean>
  sleep(ms: number): Promise<void>
}

export type StressEngine = 'html-in-canvas' | 'snapdom' | 'none'

export interface StressSectionProps {
  readonly ctx: StressContext
  /** Ends the section; the harness then unmounts it and checks its cleanup. */
  readonly finish: () => void
}

/** What a section module exports: its fixture and the names of every check it makes. */
export interface StressSectionModule {
  readonly default: ComponentType<StressSectionProps>
  readonly CHECKS: readonly string[]
}

export interface StressSection {
  readonly id: StressSectionId
  readonly title: string
  /** What the section pushes on, in one line. */
  readonly pressure: string
  /** How much of it pressure `n` makes, or null when pressure changes nothing. */
  readonly amount: ((n: number) => string) | null
  /** The engines the section can run on; others skip it with the reason. */
  readonly engines: readonly StressEngine[]
  readonly limitMs: number
  readonly load: () => Promise<StressSectionModule>
}

// ── frames ───────────────────────────────────────────────────────────────

export function nextFrame(): Promise<number> {
  return new Promise((resolve) => requestAnimationFrame(resolve))
}

type RangedReaders = readonly [
  readers: readonly ({ get(): number } | null)[],
  seen: readonly { min: number; max: number }[],
]

/** Each frame until stopped, widens `seen[i]` to hold what `readers[i]` reads. */
export function sampleRanges(groups: readonly RangedReaders[]): () => void {
  let running = true
  const tick = () => {
    if (!running) return
    for (const [readers, ranges] of groups) {
      readers.forEach((reader, index) => {
        const seen = ranges[index]
        if (!reader || !seen) return
        const value = reader.get()
        seen.min = Math.min(seen.min, value)
        seen.max = Math.max(seen.max, value)
      })
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  return () => { running = false }
}

/** Records the gaps between animation frames until stopped. */
export function recordFrames(): () => StressFrameRecord {
  const gaps: number[] = []
  let last = performance.now()
  let running = true
  const tick = (now: number) => {
    if (!running) return
    gaps.push(now - last)
    last = now
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  return () => {
    running = false
    return summarizeGaps(gaps)
  }
}

export function summarizeGaps(gaps: readonly number[]): StressFrameRecord {
  if (gaps.length === 0) return { frames: 0, longestGapMs: 0, p95GapMs: 0 }
  const sorted = [...gaps].sort((a, b) => a - b)
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0
  return { frames: gaps.length, longestGapMs: sorted[sorted.length - 1] ?? 0, p95GapMs: p95 }
}

// ── verdict ──────────────────────────────────────────────────────────────

/** The section's verdict from its checks: no checks is a failure, not a pass. */
export function sectionVerdict(checks: readonly StressCheck[]): Exclude<StressVerdict, 'skip'> {
  if (checks.length === 0 || checks.some((check) => check.outcome === 'fail')) return 'fail'
  return checks.some((check) => check.outcome === 'unverified') ? 'unverified' : 'pass'
}

/** A fallback adapter is `software`; an adapter that says nothing about it counts as `hardware`, so its pixel checks run. */
export async function readStressAdapter(): Promise<StressAdapter> {
  const adapter = await navigator.gpu?.requestAdapter()
  return adapter?.info?.isFallbackAdapter === true ? 'software' : 'hardware'
}

/**
 * The check that every check a section declares was made and nothing else
 * was, so a script that returns early, or a renamed check, fails the section
 * instead of passing on what it did say.
 */
export function declaredChecks(declared: readonly string[], made: readonly StressCheck[]): StressCheck {
  const names = new Set(made.map((check) => check.name))
  const missing = declared.filter((name) => !names.has(name))
  const undeclared = [...names].filter((name) => !declared.includes(name))
  const pass = missing.length === 0 && undeclared.length === 0
  const detail = pass
    ? `${declared.length} checks made`
    : [missing.length ? `never made: ${missing.join('; ')}` : '', undeclared.length ? `not declared: ${undeclared.join('; ')}` : ''].filter(Boolean).join(' | ')
  return { name: 'makes every check it declares', outcome: pass ? 'pass' : 'fail', detail }
}

// ── script ───────────────────────────────────────────────────────────────

/**
 * Runs a section's script once per mount and finishes the section when it
 * ends. The lab renders under StrictMode, which runs effects twice on mount;
 * a ref keeps the second run from starting a second script, and the
 * harness's abort signal, not an effect cleanup, stops a script early.
 */
export function useStressScript(ctx: StressContext, finish: () => void, script: () => Promise<void>): void {
  const started = useRef(false)
  const latest = useLatest(script)
  useEffect(() => {
    if (started.current) return
    started.current = true
    void (async () => {
      try {
        await latest.current()
      } catch (error) {
        ctx.check('script runs to its end', false, error instanceof Error ? error.message : String(error))
      } finally {
        finish()
      }
    })()
  }, [ctx, finish, latest])
}

// ── cleanup ──────────────────────────────────────────────────────────────

/** Where the section's leftovers can be seen after it unmounts. */
export interface StressLeftovers {
  readonly liveSources: readonly string[]
  readonly pageSlots: number
  readonly canvases: number
}

export function readLeftovers(host: HTMLElement): StressLeftovers {
  return {
    liveSources: paintStats().map((source) => source.label),
    pageSlots: document.querySelectorAll('[data-gpu-page-slot]').length,
    canvases: host.querySelectorAll('canvas').length,
  }
}

export function leftoversClear(leftovers: StressLeftovers): boolean {
  return leftovers.liveSources.length === 0 && leftovers.pageSlots === 0 && leftovers.canvases === 0
}

// ── pointer ──────────────────────────────────────────────────────────────

declare global {
  interface Window {
    /** Installed by gate:stress-page so the page's clicks are trusted browser input. */
    __stressTrustedInput?: (kind: 'click' | 'move', x: number, y: number) => Promise<void>
  }
}

/** Null in a tab no instrument drives: a page cannot send itself trusted input. */
export function createPointer(): StressPointer | null {
  const input = window.__stressTrustedInput
  if (!input) return null
  return {
    click: (x, y) => input('click', x, y),
    move: (x, y) => input('move', x, y),
  }
}

/**
 * The shortest window, in px, that shows every fixture whole at pressure 8. A
 * Surface below the window's edge is offscreen and never draws, so a shorter
 * window fails checks the library would pass.
 */
export const MIN_WINDOW_HEIGHT = 660

const USER_INPUT_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'mousedown', 'mousemove', 'mouseup', 'wheel', 'keydown', 'keyup'] as const

/**
 * Keeps the viewer's own input from the running section: a rest clock wakes on
 * any pointer move, so a moving mouse would fail the checks that wait for rest.
 * Call it before a section mounts, so it hears each event before the library.
 * Clicks still arrive, so the page's Stop button works. Does nothing when an
 * instrument drives the page, whose input is part of the test.
 */
export function ignoreViewerInput(isRunning: () => boolean): () => void {
  const stop = (event: Event) => {
    // Read on each event: an instrument may connect after this page has loaded.
    const viewerInput = event.isTrusted && !window.__stressTrustedInput
    if (viewerInput && isRunning()) event.stopImmediatePropagation()
  }
  for (const type of USER_INPUT_EVENTS) window.addEventListener(type, stop, { capture: true, passive: true })
  return () => { for (const type of USER_INPUT_EVENTS) window.removeEventListener(type, stop, { capture: true }) }
}

// ── context ──────────────────────────────────────────────────────────────

export function createContext(options: {
  readonly pressure: number
  readonly signal: AbortSignal
  readonly engine: StressEngine
  readonly adapter: StressAdapter
  readonly checks: StressCheck[]
  readonly notes: string[]
}): StressContext {
  const { signal } = options
  const frames = async (count: number) => {
    for (let index = 0; index < count && !signal.aborted; index++) await nextFrame()
  }
  return {
    pressure: options.pressure,
    signal,
    engine: options.engine,
    adapter: options.adapter,
    pointer: createPointer(),
    check(name, pass, detail) {
      if (signal.aborted) return
      options.checks.push({ name, outcome: pass ? 'pass' : 'fail', detail })
    },
    unverified(name, reason) {
      if (signal.aborted) return
      options.checks.push({ name, outcome: 'unverified', detail: reason })
    },
    note(text) {
      if (!signal.aborted) options.notes.push(text)
    },
    frames,
    async until(ready, timeoutMs) {
      const deadline = performance.now() + timeoutMs
      while (!signal.aborted) {
        if (ready()) return true
        if (performance.now() > deadline) return false
        await nextFrame()
      }
      return false
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }
}

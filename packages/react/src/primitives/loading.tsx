// Loading boundary — <Loading> reports once everything inside it is complete:
// every Surface shown, every SurfaceCanvas drawn with its pipelines built,
// every app wait done.
//
// The law: the boundary finishes at a page animation frame where its layout
// effect has run, no entry waits or has failed, and the check one frame
// earlier saw the same with no entry joining, leaving or changing between.
// That recheck catches a wait added by a commit's passive effects
// (decision #57). Time never finishes a load: once `late.afterMs` has passed
// in frame time or in visible real time, the boundary sends one notice and
// keeps waiting (decisions.md #82). A late boundary holds its
// notice until each nested boundary still loading with a `late` of its own has
// sent one, and sends it in a later frame. Each timed its deadline from its own mount: Postcard's
// 4 s native fallback sits inside the lab's 4 s reveal, which mounts first and
// waits for the scene's code. In 2 of 3 runs on m2 (2026-12-10,
// probe:light-opening) the reveal came 300 ms before the fallback, and the
// button's shadow changed after the page was shown.
//
// The fault it answers, measured 2026-11-26 on m2 (instruments/loading-
// matrix): the lab revealed each demo at its iframe's load event, 0.4-0.6 s
// in, while Knobs' panel and Light's lamp were still building for 1.6-3.3 s.
// Nothing in the library said when a scene was complete.
//
// Frame time adds page frame deltas clamped to 1/30 s, so a hidden tab or a
// stalled frame adds little. That clamp also stretches a stated deadline on a
// slow device: at 2 frames per second the postcard lamp's 4 s fallback came
// after 70-94 s on the hosted CI runner (2026-12-05). Visible real time adds the
// unclamped gap between frames, except a gap that contained a hidden interval,
// so `late` also fires at its stated time and a tab that was hidden never
// falls back on return. The per-frame check stops at the later of
// `late.afterMs` and 10 s of frame time, or once a due late notice is sent;
// after that the boundary checks only on the frame after a change, and a
// stalled boundary costs nothing. A notice held past then is checked again
// when what holds it settles or leaves: a nested notice sent, a held wait
// done, a held wait unmounted.
//
// A wait with `holdLate` holds the notice like a nested boundary that owes
// one. The lab's reveal mounts with the stage's code and Postcard with its
// own code. A Suspense fallback holding nothing let the reveal's 4 s deadline
// pass while the scene's code was still loading, so the reveal fired before
// Postcard mounted and started its own 4 s. On m2 (2026-12-12,
// probe:light-opening, Postcard's code delayed 5 s and its shadow worker
// stalled) the reveal marked the page ready at 4.6 s, 0.7 s before that code
// arrived. With `holdLate` on the fallback the mark came 4.1 s after the code
// arrived, once Postcard's native fallback had built.
//
// Ownership: this module owns membership, the check and the callbacks. Each
// entry derives its status on read from state its owner keeps: a Surface's
// store, a SurfaceCanvas's renderer and compiler, an app wait's value.
// Covering, fading and fallbacks are the app's.
import { createContext, use, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useLatest } from './useLatest'
import { isDevelopmentRuntime } from '../lib/developmentRuntime'
import type { SurfaceRefusalCode } from './surface/surfaceStatus'

export type LoadingEntryKind = 'surface' | 'scene-surface' | 'surface-canvas' | 'environment' | 'loading' | 'wait'

export type LoadingWaitReason =
  /** The canvas's renderer is starting, or a Surface's canvas has none yet. */
  | 'renderer'
  /** Not every presenter has drawn, or the canvas still builds pipelines. */
  | 'presentation'
  /** Every presenter that has not drawn is outside the camera frustum, so three skips its draw until a camera brings it into view. It still holds the boundary. */
  | 'view'
  /** A nested Loading boundary has not loaded. */
  | 'loading'
  /** An app wait is false. */
  | 'app'

export type LoadingEntryState =
  | { readonly status: 'waiting'; readonly waitingFor: LoadingWaitReason }
  | { readonly status: 'shown'; readonly presentation: 'scene'; readonly engine: string | null }
  /** `reason` names the refusal that keeps the Surface on its page, as `SurfaceStatus.reason`; null when the scene was not requested. */
  | { readonly status: 'shown'; readonly presentation: 'page'; readonly reason: SurfaceRefusalCode | null }
  /** A lazy Surface outside its viewport margin. It does not hold the load, as a lazy image does not hold `load`. */
  | { readonly status: 'deferred' }
  | { readonly status: 'done' }
  | { readonly status: 'unavailable'; readonly reason: SurfaceRefusalCode }
  | { readonly status: 'error'; readonly error: Error }

export type LoadingEntry = {
  readonly kind: LoadingEntryKind
  /** Surface name, canvas id, or wait label. Null when none was given. */
  readonly label: string | null
} & LoadingEntryState

export type LoadingStatus =
  | { readonly status: 'waiting'; readonly entries: readonly LoadingEntry[] }
  | { readonly status: 'loaded'; readonly entries: readonly LoadingEntry[] }

export interface LoadingReport {
  readonly entries: readonly LoadingEntry[]
  /** The longer of frame time and visible real time since the boundary's first check, up to this report. */
  readonly visibleMs: number
}

export interface LoadingProps {
  readonly children?: ReactNode
  /** Once per mount, from a page animation frame, never inside a canvas draw. */
  readonly onLoaded?: (report: LoadingReport) => void
  /** One notice after `afterMs` of frame time or visible real time, whichever comes first, while still loading. A negative or non-finite `afterMs` sends none. It waits for each nested boundary still loading with a `late` of its own to send its notice, and comes in a later frame. Never an error. */
  readonly late?: { readonly afterMs: number; readonly onLate: (report: LoadingReport) => void }
  /** True: an enclosing boundary does not wait for this one. Default false. */
  readonly independent?: boolean
}

/** What an owner registers: how to read its entry now. */
export interface LoadingMember {
  readonly kind: LoadingEntryKind
  readonly label: string | null
  read(): LoadingEntryState
  /** A nested boundary's late notice, which its enclosing boundary's notice waits for. */
  readonly late?: NestedLate
}

interface NestedLate {
  /** True when this boundary and each boundary nested in it either sent its late notice before the frame at `now` or will send none. */
  settledBefore(now: number): boolean
}

interface LoadingBoundary extends NestedLate {
  /** Join; returns the leave. */
  join(member: LoadingMember): () => void
  /** An entry's state may have changed. */
  changed(): void
  /** A nested late notice may have settled: check this boundary and each enclosing one on the next frame. */
  wake(): void
  subscribe(listener: () => void): () => void
  getStatus(): LoadingStatus
}

const LoadingContext = createContext<LoadingBoundary | null>(null)

// The most frame time one page frame adds, so a throttled frame adds little;
// visible real time keeps a stated deadline on a slow device.
const FRAME_CLAMP_MS = 1000 / 30
// The development warning's delay, as surfaceValidation.ts's (decision #42).
const WARN_AFTER_MS = 10_000

// A deadline that never comes due would hold every enclosing boundary's notice until this one loads.
function lateDeadline(afterMs: number | undefined): number | null {
  return afterMs !== undefined && Number.isFinite(afterMs) && afterMs >= 0 ? afterMs : null
}

const blocks = (entry: LoadingEntryState) => entry.status === 'waiting' || entry.status === 'error'
const signatureOf = (entries: readonly LoadingEntry[]) =>
  entries.map((entry) => entry.kind + ':' + entry.label + ':' + entry.status + ('waitingFor' in entry ? entry.waitingFor : '') + ('presentation' in entry ? entry.presentation : '')).join('|')

/** Real time between checks, minus any gap during which the page was hidden. */
function createVisibleClock() {
  let ms = 0
  let last: number | null = null
  let hiddenSinceLast = false
  const noteHidden = () => {
    if (document.visibilityState === 'hidden') hiddenSinceLast = true
  }
  return {
    noteHidden,
    tick(now: number): number {
      noteHidden()
      if (last !== null && !hiddenSinceLast) ms += Math.max(now - last, 0)
      hiddenSinceLast = document.visibilityState === 'hidden'
      last = now
      return ms
    },
    stop() {
      last = null
    },
  }
}

interface BoundaryCallbacks {
  onLoaded(report: LoadingReport): void
  onLate(report: LoadingReport): void
  lateAfterMs(): number | null
  wakeEnclosing(): void
}

function createLoadingBoundary(callbacks: BoundaryCallbacks): LoadingBoundary & { start(): () => void } {
  const members = new Set<LoadingMember>()
  const listeners = new Set<() => void>()
  let status: LoadingStatus = { status: 'waiting', entries: [] }
  let signature = ''
  let mounted = false
  let loaded = false
  let frameTime = 0
  let lastFrame: number | null = null
  const visibleClock = createVisibleClock()
  let passedLastCheck = false
  let changedSinceCheck = true
  let lateSentAt: number | null = null
  let heldLateLeft = false
  let warned = false
  let frame = 0

  const read = (): LoadingEntry[] => [...members].map((member) => ({ kind: member.kind, label: member.label, ...member.read() }))
  const publish = (next: LoadingStatus) => {
    status = next
    for (const listener of [...listeners]) listener()
  }
  const perFrame = () => lateSentAt === null && frameTime < Math.max(callbacks.lateAfterMs() ?? 0, WARN_AFTER_MS)
  const schedule = () => {
    if (frame || !mounted || loaded) return
    frame = requestAnimationFrame(check)
  }
  const nestedSettledBefore = (now: number) => {
    for (const member of members) if (member.late && !member.late.settledBefore(now)) return false
    return true
  }
  const settledBefore = (now: number) =>
    (lateSentAt === null ? loaded || callbacks.lateAfterMs() === null : lateSentAt < now) && nestedSettledBefore(now)
  const wake = () => {
    schedule()
    callbacks.wakeEnclosing()
  }
  // Sends the late notice once it is due and every nested one is settled, one frame after a member holding it left, so content that replaces a held wait can mount its own late boundary from a passive effect first (as onLoaded's recheck, decision #57).
  // True when the notice is due and can be sent on the next frame; a notice held longer is rechecked when what holds it wakes this boundary.
  const noticeLate = (entries: readonly LoadingEntry[], elapsed: number, now: number): boolean => {
    const late = callbacks.lateAfterMs()
    const owed = lateSentAt === null && late !== null && elapsed >= late
    const afterHeldLeft = heldLateLeft
    heldLateLeft = false
    if (!owed) return false
    if (afterHeldLeft) return true
    if (!nestedSettledBefore(now)) return nestedSettledBefore(now + 1)
    lateSentAt = now
    callbacks.onLate({ entries, visibleMs: elapsed })
    callbacks.wakeEnclosing()
    return false
  }
  const check = (now: number) => {
    frame = 0
    if (!mounted || loaded) return
    const looping = perFrame()
    if (looping && lastFrame !== null) frameTime += Math.min(Math.max(now - lastFrame, 0), FRAME_CLAMP_MS)
    lastFrame = looping ? now : null
    const elapsed = Math.max(frameTime, visibleClock.tick(now))
    const entries = read()
    const next = signatureOf(entries)
    if (next !== signature) {
      signature = next
      changedSinceCheck = true
      publish({ status: 'waiting', entries })
    }
    const passes = !entries.some(blocks)
    if (passes && passedLastCheck && !changedSinceCheck) {
      loaded = true
      status = { status: 'loaded', entries }
      for (const listener of [...listeners]) listener()
      callbacks.onLoaded({ entries, visibleMs: elapsed })
      return
    }
    // A frame where nothing blocks may be the one before the load: a notice sent then reports no blocker and can precede onLoaded in the same frame.
    const lateDueNextFrame = !passes && noticeLate(entries, elapsed, now)
    if (!passes && !warned && frameTime >= WARN_AFTER_MS && isDevelopmentRuntime()) {
      warned = true
      const waiting = entries.filter((entry) => blocks(entry) && !('waitingFor' in entry && entry.waitingFor === 'view')).map((entry) => entry.kind + (entry.label ? ' "' + entry.label + '"' : '') + ' (' + ('waitingFor' in entry ? entry.waitingFor : entry.status) + ')')
      if (waiting.length > 0) console.warn('[munari] <Loading> has waited 10 s for: ' + waiting.join(', '))
    }
    passedLastCheck = passes
    changedSinceCheck = false
    if (looping || passes || lateDueNextFrame) schedule()
  }
  return {
    join(member) {
      if (loaded) {
        if (isDevelopmentRuntime()) console.warn('[munari] a ' + member.kind + (member.label ? ' "' + member.label + '"' : '') + ' mounted after its <Loading> boundary loaded, so the boundary does not count it.')
        return () => {}
      }
      members.add(member)
      changedSinceCheck = true
      schedule()
      return () => {
        if (!members.delete(member) || loaded) return
        changedSinceCheck = true
        const heldLate = member.late?.settledBefore(Infinity) === false
        heldLateLeft ||= heldLate
        if (heldLate) wake()
        else schedule()
      }
    },
    changed() {
      if (loaded) return
      changedSinceCheck = true
      schedule()
    },
    wake,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    getStatus: () => status,
    settledBefore,
    start() {
      mounted = true
      changedSinceCheck = true
      document.addEventListener('visibilitychange', visibleClock.noteHidden)
      schedule()
      return () => {
        document.removeEventListener('visibilitychange', visibleClock.noteHidden)
        mounted = false
        visibleClock.stop()
        if (frame) cancelAnimationFrame(frame)
        frame = 0
        lastFrame = null
      }
    },
  }
}

/**
 * Join the nearest Loading boundary for as long as this component is
 * mounted. `member` is read at every check; call the returned `changed` when
 * what it reads may have moved. Outside a boundary it joins nothing.
 */
export function useLoadingMember(member: LoadingMember | null): () => void {
  return useJoin(use(LoadingContext), member)
}

/**
 * Join the nearest Loading boundary only if it has not loaded when this
 * mounts, for content that improves a page already shown and so must
 * neither hold it nor warn that it came late.
 */
export function useLoadingMemberBeforeLoad(member: LoadingMember | null): () => void {
  return useJoin(use(LoadingContext), member, true)
}

function useJoin(boundary: LoadingBoundary | null, member: LoadingMember | null, beforeLoadOnly = false): () => void {
  const boundaryRef = useLatest(boundary)
  useLayoutEffect(() => {
    if (!boundary || !member) return
    if (beforeLoadOnly && boundary.getStatus().status === 'loaded') return
    return boundary.join(member)
  }, [boundary, member, beforeLoadOnly])
  const [changed] = useState(() => () => boundaryRef.current?.changed())
  return changed
}

export function Loading({ children, onLoaded, late, independent = false }: LoadingProps): ReactNode {
  const parent = use(LoadingContext)
  const enclosing = independent ? null : parent
  const latest = useLatest({ onLoaded, late, enclosing })
  const [boundary] = useState(() =>
    createLoadingBoundary({
      onLoaded: (report) => latest.current.onLoaded?.(report),
      onLate: (report) => latest.current.late?.onLate(report),
      lateAfterMs: () => lateDeadline(latest.current.late?.afterMs),
      wakeEnclosing: () => latest.current.enclosing?.wake(),
    }),
  )
  useLayoutEffect(() => boundary.start(), [boundary])
  const lateAfterMs = late?.afterMs
  useLayoutEffect(() => boundary.changed(), [boundary, lateAfterMs])
  const [member] = useState<LoadingMember>(() => ({
    kind: 'loading',
    label: null,
    read: () => (boundary.getStatus().status === 'loaded' ? { status: 'done' } : { status: 'waiting', waitingFor: 'loading' }),
    late: boundary,
  }))
  const changed = useJoin(enclosing, member)
  useLayoutEffect(() => boundary.subscribe(changed), [boundary, changed])
  return <LoadingContext value={boundary}>{children}</LoadingContext>
}

let warnedOutside = false
function warnOutside(hook: string): void {
  if (warnedOutside || !isDevelopmentRuntime()) return
  warnedOutside = true
  console.warn('[munari] ' + hook + ' was called outside any <Loading> boundary, so it does nothing.')
}

export interface LoadingWaitOptions {
  /** True: each enclosing boundary's `late` notice waits while this waits, for content it gates that holds its own `<Loading late>`, whose deadline then counts from its own mount. Default false, for a wait that a late notice itself may end. */
  readonly holdLate?: boolean
}

/**
 * An app wait on the nearest Loading boundary. `false` waits, `true` is done,
 * an Error is an error, which holds the boundary until it changes or the
 * component unmounts. Registered in the layout phase.
 */
export function useLoadingWait(label: string, state: boolean | Error, { holdLate = false }: LoadingWaitOptions = {}): void {
  const boundary = use(LoadingContext)
  if (!boundary) warnOutside('useLoadingWait')
  const value = useLatest({ state, holdLate })
  const [member] = useState<LoadingMember>(() => ({
    kind: 'wait',
    label,
    read: () => {
      const current = value.current.state
      if (current instanceof Error) return { status: 'error', error: current }
      return current ? { status: 'done' } : { status: 'waiting', waitingFor: 'app' }
    },
    late: { settledBefore: () => !value.current.holdLate || value.current.state !== false },
  }))
  const changed = useJoin(boundary, member)
  useLayoutEffect(changed, [state, changed])
  const holding = holdLate && state === false
  const wasHolding = useRef(false)
  useLayoutEffect(() => {
    if (wasHolding.current && !holding) boundary?.wake()
    wasHolding.current = holding
  }, [holding, boundary])
}

/** Waits while mounted. Made for a Suspense fallback, whose subtree cannot hold state. */
export function LoadingPending({ label, holdLate = false }: { readonly label: string } & LoadingWaitOptions): null {
  useLoadingWait(label, false, { holdLate })
  return null
}

const OUTSIDE: LoadingStatus = { status: 'waiting', entries: [] }
const noSubscription = () => () => {}

/**
 * The nearest boundary's status. The snapshot is stable: a new one comes when
 * an entry's kind, label or state changes, and when the boundary loads.
 */
export function useLoadingStatus(): LoadingStatus {
  const boundary = use(LoadingContext)
  if (!boundary) warnOutside('useLoadingStatus')
  const subscribe = boundary?.subscribe ?? noSubscription
  const getStatus = boundary?.getStatus ?? (() => OUTSIDE)
  return useSyncExternalStore(subscribe, getStatus, getStatus)
}

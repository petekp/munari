// Stress page — a developer test bench that runs every public feature of the
// published entries under pressure, one section at a time, and shows each
// section's pass or fail as decided by what the library reports.
//
// The law: the page never judges by eye. Each section's verdict comes from
// its own checks, its time limit, the window's error events, and the cleanup
// check after it unmounts (`stressHarness.ts`). The capture engine is one per
// document, so the page runs on the engine the lab's `?capture=` chose and
// gate:stress-page loads it once per engine.
//
// URL: `?scene=stress&bare` opens it; `&run=all` starts every section at
// load; `&pressure=N` (1–8) scales each section's pressure; `&only=a,b` runs
// the named sections.
//
// Ownership: the page sequences sections and shows results; the harness
// decides verdicts; each `stress*Section.tsx` owns its fixture and checks.

import { Component, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react'
import { captureEngine, supportsCapture } from '@petepetrash/munari/gpu'
import { Button, Slider, Status, TextButton, type CaptureStatus } from '../../components/system'
import { STRESS_SECTIONS } from './stressSections'
import {
  createContext, declaredChecks, ignoreViewerInput, leftoversClear, MIN_WINDOW_HEIGHT, readLeftovers, readStressAdapter, recordFrames, sectionVerdict,
  type StressCheck, type StressCheckOutcome, type StressEngine, type StressSection, type StressSectionProps, type StressSectionResult,
  type StressVerdict,
} from './stressHarness'
import type { StressSectionId } from './stressCoverage'
import { reportRun } from './stressReport'
import './stress.css'

// How long a section's canvases and sources may take to go after it
// unmounts: a SurfaceCanvas frees a released texture once it cannot draw it
// (decisions.md #134), which takes a frame or two; 2 s leaves a slow runner
// room without hiding a source that never goes.
const CLEANUP_LIMIT_MS = 2000
const MIN_PRESSURE = 1
const MAX_PRESSURE = 8

export interface StressProbeApi {
  readonly sections: readonly StressSectionId[]
  readonly engine: StressEngine
  results: StressSectionResult[]
  done: boolean
  running: boolean
  runAll(pressure?: number): Promise<readonly StressSectionResult[]>
}

declare global {
  interface Window {
    __stress?: StressProbeApi
  }
}

function currentEngine(): StressEngine {
  if (!supportsCapture()) return 'none'
  return captureEngine().name
}

function clampPressure(value: number): number {
  return Number.isFinite(value) ? Math.min(MAX_PRESSURE, Math.max(MIN_PRESSURE, Math.round(value))) : MIN_PRESSURE
}

const params = new URLSearchParams(window.location.search)
const initialPressure = clampPressure(Number(params.get('pressure') ?? MIN_PRESSURE))
const onlyIds = new Set((params.get('only') ?? '').split(',').filter(Boolean))

function selectedSections(): readonly StressSection[] {
  return onlyIds.size === 0 ? STRESS_SECTIONS : STRESS_SECTIONS.filter((section) => onlyIds.has(section.id))
}

class SectionBoundary extends Component<{ onError: (error: Error) => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: Error) { this.props.onError(error) }
  render() { return this.state.failed ? null : this.props.children }
}

interface Mounted {
  readonly id: StressSectionId
  readonly Fixture: ComponentType<StressSectionProps>
  readonly props: StressSectionProps
  readonly onError: (error: Error) => void
}

function formatMs(ms: number): string {
  return `${Math.round(ms)} ms`
}

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`
}

const ENGINE_STATUS = {
  'html-in-canvas': { status: 'live', label: 'HTML-in-canvas' },
  snapdom: { status: 'fallback', label: 'snapDOM' },
  none: { status: 'unavailable', label: 'No capture engine' },
} satisfies Record<StressEngine, { readonly status: CaptureStatus; readonly label: string }>

type RowState = StressVerdict | 'running' | 'waiting' | 'idle'

const STATE_LABELS = {
  pass: 'Passed', fail: 'Failed', unverified: 'Not fully checked', skip: 'Skipped', running: 'Running', waiting: 'Waiting', idle: 'Not run',
} satisfies Record<RowState, string>

// Failures lead, so a failed test opens on its reason.
const OUTCOME_ORDER = { fail: 0, unverified: 1, pass: 2 } satisfies Record<StressCheckOutcome, number>
const OUTCOME_LABELS = { fail: 'Failed', unverified: 'Not checked', pass: 'Passed' } satisfies Record<StressCheckOutcome, string>

function checksSummary(result: StressSectionResult): string {
  if (result.skipped) return 'See why'
  const total = result.checks.length
  const failed = result.checks.filter((check) => check.outcome === 'fail').length
  const unverified = result.checks.filter((check) => check.outcome === 'unverified').length
  if (failed > 0) return `${failed} of ${total} checks failed`
  if (unverified > 0) return `${unverified} of ${total} not checked`
  return `${total} checks`
}

function pageVisible(): Promise<void> {
  if (!document.hidden) return Promise.resolve()
  return new Promise((resolve) => document.addEventListener('visibilitychange', () => resolve(), { once: true }))
}

/** Waits until the library holds nothing for the unmounted section, and returns what is left at the limit. */
async function waitForCleanup(host: HTMLElement) {
  const deadline = performance.now() + CLEANUP_LIMIT_MS
  let leftovers = readLeftovers(host)
  while (!leftoversClear(leftovers) && performance.now() < deadline) {
    await new Promise((resolve) => requestAnimationFrame(resolve))
    leftovers = readLeftovers(host)
  }
  return leftovers
}

const tallEnough = window.matchMedia(`(min-height: ${MIN_WINDOW_HEIGHT}px)`)

function useTallEnough(): boolean {
  return useSyncExternalStore((onChange) => {
    tallEnough.addEventListener('change', onChange)
    return () => tallEnough.removeEventListener('change', onChange)
  }, () => tallEnough.matches)
}

export function StressApp() {
  const engine = currentEngine()
  const [pressure, setPressure] = useState(initialPressure)
  const [results, setResults] = useState<readonly StressSectionResult[]>([])
  const [runMode, setRunMode] = useState<'all' | 'one' | null>(null)
  const [mounted, setMounted] = useState<Mounted | null>(null)
  const [queued, setQueued] = useState<ReadonlySet<StressSectionId>>(new Set())
  const [stopping, setStopping] = useState(false)
  const [shownId, setShownId] = useState<StressSectionId | null>(null)
  const host = useRef<HTMLDivElement>(null)
  const runningRef = useRef(false)
  const stopRef = useRef(false)
  const probe = useProbe(engine)
  const adapter = useMemo(() => readStressAdapter(), [])

  /** Runs a section once. Null when the page was hidden meanwhile, which leaves nothing to judge. */
  const attemptSection = useCallback(async (section: StressSection, level: number): Promise<StressSectionResult | null> => {
    const started = performance.now()
    if (!section.engines.includes(engine)) {
      return { id: section.id, verdict: 'skip', checks: [], notes: [], durationMs: 0, frames: { frames: 0, longestGapMs: 0, p95GapMs: 0 }, skipped: `runs on ${section.engines.join(' or ')}; this document captures with ${engine}` }
    }
    const checks: StressCheck[] = []
    const notes: string[] = []
    const errors: string[] = []
    const onWindowError = (event: ErrorEvent) => { errors.push(event.message) }
    const onRejection = (event: PromiseRejectionEvent) => { errors.push(String(event.reason)) }
    window.addEventListener('error', onWindowError)
    window.addEventListener('unhandledrejection', onRejection)
    const controller = new AbortController()
    const stopFrames = recordFrames()
    let finished = false
    let wasHidden = false
    let endSection = () => {}
    const onVisibilityChange = () => {
      if (!document.hidden) return
      wasHidden = true
      endSection()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    let declared: readonly string[] = []
    try {
      const loaded = await section.load()
      declared = loaded.CHECKS
      const Fixture = loaded.default
      const ctx = createContext({ pressure: level, signal: controller.signal, engine, adapter: await adapter, checks, notes })
      const ended = new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, section.limitMs)
        endSection = () => { clearTimeout(timer); resolve() }
        const finish = () => { finished = true; endSection() }
        setMounted({ id: section.id, Fixture, props: { ctx, finish }, onError: (error) => { errors.push(error.message); finish() } })
      })
      if (wasHidden) endSection()
      await ended
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error))
    }
    controller.abort()
    const frames = stopFrames()
    setMounted(null)
    checks.push(declaredChecks(declared, checks))
    if (!finished) checks.push({ name: 'finishes inside its limit', outcome: 'fail', detail: `still running after ${formatMs(section.limitMs)}` })
    checks.push({ name: 'no uncaught error', outcome: errors.length === 0 ? 'pass' : 'fail', detail: errors.length === 0 ? 'none' : errors.slice(0, 3).join(' | ') })
    const hostElement = host.current
    const leftovers = hostElement ? await waitForCleanup(hostElement) : null
    window.removeEventListener('error', onWindowError)
    window.removeEventListener('unhandledrejection', onRejection)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    if (wasHidden) {
      await pageVisible()
      if (hostElement) await waitForCleanup(hostElement)
      return null
    }
    checks.push({
      name: 'leaves nothing behind',
      outcome: leftovers !== null && leftoversClear(leftovers) ? 'pass' : 'fail',
      detail: leftovers ? `live sources [${leftovers.liveSources.join(', ')}], page slots ${leftovers.pageSlots}, canvases ${leftovers.canvases}` : 'no host',
    })
    for (const check of checks) {
      if (check.outcome === 'fail') console.warn(`[stress] ${section.id} failed: ${check.name}: ${check.detail}`)
    }
    return { id: section.id, verdict: sectionVerdict(checks), checks, notes, durationMs: performance.now() - started, frames, skipped: null }
  }, [adapter, engine])

  // Chrome draws no frames for a hidden page, so a section hidden partway would
  // run out of time on a working library.
  const runSection = useCallback(async (section: StressSection, level: number): Promise<StressSectionResult> => {
    let result: StressSectionResult | null = null
    while (result === null) {
      await pageVisible()
      result = await attemptSection(section, level)
    }
    return result
  }, [attemptSection])

  const runAll = useCallback(async (level: number) => {
    if (runningRef.current) return []
    runningRef.current = true
    setRunMode('all')
    setShownId(null)
    setResults([])
    const done: StressSectionResult[] = []
    probe.results = done
    probe.done = false
    probe.running = true
    const waiting = new Set(selectedSections().map((section) => section.id))
    stopRef.current = false
    for (const section of selectedSections()) {
      if (stopRef.current) break
      waiting.delete(section.id)
      setQueued(new Set(waiting))
      reportRun({ engine, pressure: level, runningSection: section.id, results: done })
      const result = await runSection(section, level)
      done.push(result)
      setResults([...done])
    }
    reportRun({ engine, pressure: level, runningSection: null, results: done })
    setQueued(new Set())
    setStopping(false)
    setShownId(done.find((result) => result.verdict === 'fail')?.id ?? null)
    probe.done = true
    probe.running = false
    runningRef.current = false
    setRunMode(null)
    return done
  }, [engine, probe, runSection])

  const runOne = useCallback(async (section: StressSection) => {
    if (runningRef.current) return
    runningRef.current = true
    setRunMode('one')
    reportRun({ engine, pressure, runningSection: section.id, results: [] })
    const result = await runSection(section, pressure)
    reportRun({ engine, pressure, runningSection: null, results: [result] })
    setResults((previous) => [...previous.filter((entry) => entry.id !== section.id), result])
    setShownId(section.id)
    runningRef.current = false
    setRunMode(null)
  }, [engine, pressure, runSection])

  useEffect(() => ignoreViewerInput(() => runningRef.current), [])

  useEffect(() => {
    probe.runAll = (level = initialPressure) => runAll(clampPressure(level))
  }, [probe, runAll])

  useEffect(() => {
    if (params.get('run') === 'all') void runAll(initialPressure)
  }, [runAll])

  const sections = selectedSections()
  const byId = new Map(results.map((result) => [result.id, result]))
  const count = (verdict: StressVerdict) => results.filter((result) => result.verdict === verdict).length
  const running = runMode !== null
  const fits = useTallEnough()
  const engineStatus = ENGINE_STATUS[engine]
  const shown = running || shownId === null ? undefined : byId.get(shownId)

  return (
    <div className="stress-page">
      <div className="stress-results">
        <header className="stress-head">
          <div className="stress-title">
            <h1 className="m-heading">Stress tests</h1>
            <span data-stress-engine={engine}><Status status={engineStatus.status}>{engineStatus.label}</Status></span>
          </div>
          <p className="m-ui m-quiet">{fits
            ? 'Each test runs one part of Munari harder than an app would, in the stage beside this list.'
            : `Make this window at least ${MIN_WINDOW_HEIGHT} px tall to run the tests. Cards below its edge never draw.`}</p>
          <form className="stress-controls" onSubmit={(event) => { event.preventDefault(); void runAll(pressure) }}>
            <Slider className="stress-pressure" label="Pressure" min={MIN_PRESSURE} max={MAX_PRESSURE} value={pressure} disabled={running} onChange={(next) => setPressure(clampPressure(next))} />
            {runMode === 'all'
              ? <Button key="stop" variant="outline" disabled={stopping} onClick={() => { stopRef.current = true; setStopping(true) }}>{stopping ? 'Stopping' : 'Stop'}</Button>
              : <Button key="run" type="submit" disabled={running || !fits}>Run all {sections.length}</Button>}
          </form>
          <dl className="stress-summary" data-stress-summary>
            <Count label="Run" value={`${results.length} of ${sections.length}`} />
            <Count label="Passed" value={count('pass')} />
            <Count label="Failed" value={count('fail')} emphasis={count('fail') > 0} />
            <Count label="Not checked" value={count('unverified')} />
            <Count label="Skipped" value={count('skip')} />
          </dl>
          <progress className="stress-progress" aria-label="Tests run" max={sections.length} value={results.length} />
        </header>
        <ol className="stress-list">
          {sections.map((section) => (
            <StressRow
              key={section.id}
              section={section}
              pressure={pressure}
              result={byId.get(section.id)}
              state={mounted?.id === section.id ? 'running' : byId.get(section.id)?.verdict ?? (queued.has(section.id) ? 'waiting' : 'idle')}
              shown={shown?.id === section.id}
              disabled={running}
              canRun={!running && fits}
              onRun={() => void runOne(section)}
              onShow={() => setShownId(section.id)}
            />
          ))}
        </ol>
      </div>
      <div className="stress-stage" data-stress-stage>
        {!running && !shown ? <p className="stress-stage-empty m-ui m-quiet">{results.length > 0 ? 'Choose a result to see its checks.' : 'Run a test to watch it here.'}</p> : null}
        {shown ? <StressResultDetails key={shown.id} title={sections.find((section) => section.id === shown.id)?.title ?? shown.id} result={shown} /> : null}
        <div ref={host} className="stress-stage-host" hidden={!running}>
          {mounted ? (
            <SectionBoundary key={mounted.id} onError={mounted.onError}>
              <mounted.Fixture {...mounted.props} />
            </SectionBoundary>
          ) : null}
        </div>
      </div>
    </div>
  )
}

function Count({ label, value, emphasis = false }: { readonly label: string; readonly value: string | number; readonly emphasis?: boolean }) {
  return (
    <div data-emphasis={emphasis || undefined}>
      <dt className="m-small m-quiet">{label}</dt>
      <dd className="m-readout">{value}</dd>
    </div>
  )
}

interface StressRowProps {
  readonly section: StressSection
  readonly pressure: number
  readonly result: StressSectionResult | undefined
  readonly state: RowState
  /** Its checks are open in the stage. */
  readonly shown: boolean
  readonly disabled: boolean
  readonly canRun: boolean
  readonly onRun: () => void
  readonly onShow: () => void
}

function StressRow({ section, pressure, result, state, shown, disabled, canRun, onRun, onShow }: StressRowProps) {
  const hasResult = result !== undefined && state !== 'running'
  return (
    <li className="stress-row" data-stress-section={section.id} data-verdict={state} data-shown={shown || undefined}>
      <div>
        <h2 className="m-label">{section.title}</h2>
        <p className="m-small m-quiet">{section.pressure}</p>
      </div>
      <span className="stress-row-amount m-readout m-quiet">{section.amount?.(pressure)}</span>
      <div className="stress-row-state">
        <span className="stress-verdict m-small" data-verdict={state}>{STATE_LABELS[state]}</span>
        {hasResult ? <TextButton className="stress-row-checks" aria-pressed={shown} aria-label={`${section.title}: ${checksSummary(result)}`} disabled={disabled} onClick={onShow}>{checksSummary(result)}</TextButton> : null}
      </div>
      <Button variant="outline" compact disabled={!canRun} aria-label={`Run ${section.title}`} onClick={onRun}>Run</Button>
    </li>
  )
}

function StressResultDetails({ title, result }: { readonly title: string; readonly result: StressSectionResult }) {
  const checks = [...result.checks].sort((a, b) => OUTCOME_ORDER[a.outcome] - OUTCOME_ORDER[b.outcome])
  return (
    <section className="stress-details" aria-label={`${title} result`}>
      <header>
        <h2 className="m-heading">{title}</h2>
        <span className="stress-verdict m-small" data-verdict={result.verdict}>{STATE_LABELS[result.verdict]}</span>
      </header>
      {result.skipped
        ? <p className="m-ui">This test {result.skipped}.</p>
        : <p className="m-small m-quiet">Took {formatSeconds(result.durationMs)}. The longest gap between frames was {formatMs(result.frames.longestGapMs)}, and 95% were under {formatMs(result.frames.p95GapMs)}.</p>}
      <ul>
        {checks.map((check) => (
          <li key={check.name}>
            <span className="stress-verdict m-small" data-verdict={check.outcome}>{OUTCOME_LABELS[check.outcome]}</span>
            <div>
              <p className="m-ui">{check.name}</p>
              <p className="m-small m-quiet">{check.detail}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

function useProbe(engine: StressEngine): StressProbeApi {
  const [probe] = useState<StressProbeApi>(() => ({
    sections: selectedSections().map((section) => section.id),
    engine,
    results: [],
    done: false,
    running: false,
    runAll: async () => [],
  }))
  useEffect(() => {
    window.__stress = probe
    return () => { if (window.__stress === probe) delete window.__stress }
  }, [probe])
  return probe
}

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

import { Component, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { captureEngine, supportsCapture } from '@petepetrash/munari/gpu'
import { Button, Slider, Status, type CaptureStatus } from '../../components/system'
import { STRESS_SECTIONS } from './stressSections'
import {
  createContext, declaredChecks, leftoversClear, readLeftovers, readStressAdapter, recordFrames, sectionVerdict,
  type StressCheck, type StressCheckOutcome, type StressEngine, type StressSection, type StressSectionProps, type StressSectionResult,
  type StressVerdict,
} from './stressHarness'
import type { StressSectionId } from './stressCoverage'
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

function checksSummary(checks: readonly StressCheck[]): string {
  const failed = checks.filter((check) => check.outcome === 'fail').length
  const unverified = checks.filter((check) => check.outcome === 'unverified').length
  if (failed > 0) return `${failed} of ${checks.length} checks failed`
  if (unverified > 0) return `${unverified} of ${checks.length} checks can't run on this GPU`
  return `${checks.length} checks passed`
}

export function StressApp() {
  const engine = currentEngine()
  const [pressure, setPressure] = useState(initialPressure)
  const [results, setResults] = useState<readonly StressSectionResult[]>([])
  const [runMode, setRunMode] = useState<'all' | 'one' | null>(null)
  const [mounted, setMounted] = useState<Mounted | null>(null)
  const [queued, setQueued] = useState<ReadonlySet<StressSectionId>>(new Set())
  const [stopping, setStopping] = useState(false)
  const host = useRef<HTMLDivElement>(null)
  const runningRef = useRef(false)
  const stopRef = useRef(false)
  const probe = useProbe(engine)
  const adapter = useMemo(() => readStressAdapter(), [])

  const runSection = useCallback(async (section: StressSection, level: number): Promise<StressSectionResult> => {
    const started = performance.now()
    if (!section.engines.includes(engine)) {
      return { id: section.id, verdict: 'skip', checks: [], durationMs: 0, frames: { frames: 0, longestGapMs: 0, p95GapMs: 0 }, skipped: `runs on ${section.engines.join(' or ')}; this document captures with ${engine}` }
    }
    const checks: StressCheck[] = []
    const errors: string[] = []
    const onWindowError = (event: ErrorEvent) => { errors.push(event.message) }
    const onRejection = (event: PromiseRejectionEvent) => { errors.push(String(event.reason)) }
    window.addEventListener('error', onWindowError)
    window.addEventListener('unhandledrejection', onRejection)
    const controller = new AbortController()
    const stopFrames = recordFrames()
    let finished = false
    let declared: readonly string[] = []
    try {
      const loaded = await section.load()
      declared = loaded.CHECKS
      const Fixture = loaded.default
      const ctx = createContext({ pressure: level, signal: controller.signal, engine, adapter: await adapter, checks })
      const ended = new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, section.limitMs)
        const finish = () => { finished = true; clearTimeout(timer); resolve() }
        setMounted({ id: section.id, Fixture, props: { ctx, finish }, onError: (error) => { errors.push(error.message); finish() } })
      })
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
    let leftovers = hostElement ? readLeftovers(hostElement) : null
    const deadline = performance.now() + CLEANUP_LIMIT_MS
    while (hostElement && leftovers && !leftoversClear(leftovers) && performance.now() < deadline) {
      await new Promise((resolve) => requestAnimationFrame(resolve))
      leftovers = readLeftovers(hostElement)
    }
    window.removeEventListener('error', onWindowError)
    window.removeEventListener('unhandledrejection', onRejection)
    checks.push({
      name: 'leaves nothing behind',
      outcome: leftovers !== null && leftoversClear(leftovers) ? 'pass' : 'fail',
      detail: leftovers ? `live sources [${leftovers.liveSources.join(', ')}], page slots ${leftovers.pageSlots}, canvases ${leftovers.canvases}` : 'no host',
    })
    return { id: section.id, verdict: sectionVerdict(checks), checks, durationMs: performance.now() - started, frames, skipped: null }
  }, [adapter, engine])

  const runAll = useCallback(async (level: number) => {
    if (runningRef.current) return []
    runningRef.current = true
    setRunMode('all')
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
      const result = await runSection(section, level)
      done.push(result)
      setResults([...done])
    }
    setQueued(new Set())
    setStopping(false)
    probe.done = true
    probe.running = false
    runningRef.current = false
    setRunMode(null)
    return done
  }, [probe, runSection])

  const runOne = useCallback(async (section: StressSection) => {
    if (runningRef.current) return
    runningRef.current = true
    setRunMode('one')
    const result = await runSection(section, pressure)
    setResults((previous) => [...previous.filter((entry) => entry.id !== section.id), result])
    runningRef.current = false
    setRunMode(null)
  }, [pressure, runSection])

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
  const engineStatus = ENGINE_STATUS[engine]

  return (
    <div className="stress-page">
      <div className="stress-results">
        <header className="stress-head">
          <div className="stress-title">
            <h1 className="m-heading">Stress tests</h1>
            <span data-stress-engine={engine}><Status status={engineStatus.status}>{engineStatus.label}</Status></span>
          </div>
          <p className="m-ui m-quiet">Each test runs one part of Munari harder than an app would, in the stage beside this list.</p>
          <form className="stress-controls" onSubmit={(event) => { event.preventDefault(); void runAll(pressure) }}>
            <Slider className="stress-pressure" label="Pressure" min={MIN_PRESSURE} max={MAX_PRESSURE} value={pressure} disabled={running} onChange={(next) => setPressure(clampPressure(next))} />
            {runMode === 'all'
              ? <Button variant="outline" disabled={stopping} onClick={() => { stopRef.current = true; setStopping(true) }}>{stopping ? 'Stopping after this test' : 'Stop'}</Button>
              : <Button type="submit" disabled={running}>Run all {sections.length}</Button>}
          </form>
          <output className="stress-summary m-readout" data-stress-summary>
            <span>{results.length} of {sections.length} run</span>
            <span>{count('pass')} passed</span>
            <span data-has-failures={count('fail') > 0 || undefined}>{count('fail')} failed</span>
            {count('unverified') > 0 ? <span>{count('unverified')} not fully checked</span> : null}
            {count('skip') > 0 ? <span>{count('skip')} skipped</span> : null}
          </output>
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
              disabled={running}
              onRun={() => void runOne(section)}
            />
          ))}
        </ol>
      </div>
      <div className="stress-stage" data-stress-stage>
        {mounted ? null : <p className="stress-stage-empty m-ui m-quiet">{running ? 'Between tests' : 'Run a test to watch it here.'}</p>}
        <div ref={host} className="stress-stage-host">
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

interface StressRowProps {
  readonly section: StressSection
  readonly pressure: number
  readonly result: StressSectionResult | undefined
  readonly state: RowState
  readonly disabled: boolean
  readonly onRun: () => void
}

function StressRow({ section, pressure, result, state, disabled, onRun }: StressRowProps) {
  const row = useRef<HTMLLIElement>(null)
  const isRunning = state === 'running'
  useEffect(() => {
    if (isRunning) row.current?.scrollIntoView({ block: 'nearest' })
  }, [isRunning])
  return (
    <li ref={row} className="stress-row" data-stress-section={section.id} data-verdict={state}>
      <h2 className="m-label">{section.title}</h2>
      <p className="stress-row-pressure m-small m-quiet">{section.pressure(pressure)}</p>
      <div className="stress-row-state">
        <span className="stress-verdict m-small" data-verdict={state}>{STATE_LABELS[state]}</span>
        {result && !isRunning ? <span className="m-readout m-quiet">{formatSeconds(result.durationMs)}</span> : null}
      </div>
      <Button variant="outline" compact disabled={disabled} aria-label={`${result ? 'Run again' : 'Run'}: ${section.title}`} onClick={onRun}>{result ? 'Run again' : 'Run'}</Button>
      {result && !isRunning ? <StressResultDetails key={result.durationMs} result={result} /> : null}
    </li>
  )
}

function StressResultDetails({ result }: { readonly result: StressSectionResult }) {
  if (result.skipped) return <p className="stress-row-details m-small">This test {result.skipped}.</p>
  const checks = [...result.checks].sort((a, b) => OUTCOME_ORDER[a.outcome] - OUTCOME_ORDER[b.outcome])
  return (
    <details className="stress-row-details" open={result.verdict === 'fail'}>
      <summary className="m-small">{checksSummary(result.checks)}</summary>
      <ul className="stress-checks">
        {checks.map((check) => (
          <li key={check.name} data-outcome={check.outcome}>
            <span className="stress-verdict m-small" data-verdict={check.outcome}>{OUTCOME_LABELS[check.outcome]}</span>
            <div>
              <p className="m-small">{check.name}</p>
              <p className="m-small m-quiet">{check.detail}</p>
            </div>
          </li>
        ))}
      </ul>
      {result.frames.frames > 0 ? <p className="stress-frames m-small m-quiet">Longest gap between frames {formatMs(result.frames.longestGapMs)}. 95% were under {formatMs(result.frames.p95GapMs)}.</p> : null}
    </details>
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

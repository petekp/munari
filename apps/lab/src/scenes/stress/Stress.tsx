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
import { STRESS_SECTIONS } from './stressSections'
import {
  createContext, declaredChecks, leftoversClear, readLeftovers, readStressAdapter, recordFrames, sectionVerdict,
  type StressCheck, type StressEngine, type StressSection, type StressSectionProps, type StressSectionResult,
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

export function StressApp() {
  const engine = currentEngine()
  const [pressure, setPressure] = useState(initialPressure)
  const [results, setResults] = useState<readonly StressSectionResult[]>([])
  const [running, setRunning] = useState(false)
  const [mounted, setMounted] = useState<Mounted | null>(null)
  const [openId, setOpenId] = useState<StressSectionId | null>(null)
  const host = useRef<HTMLDivElement>(null)
  const runningRef = useRef(false)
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
    setRunning(true)
    setResults([])
    const done: StressSectionResult[] = []
    probe.results = done
    probe.done = false
    probe.running = true
    for (const section of selectedSections()) {
      const result = await runSection(section, level)
      done.push(result)
      setResults([...done])
    }
    probe.done = true
    probe.running = false
    runningRef.current = false
    setRunning(false)
    return done
  }, [probe, runSection])

  const runOne = useCallback(async (section: StressSection) => {
    if (runningRef.current) return
    runningRef.current = true
    setRunning(true)
    const result = await runSection(section, pressure)
    setResults((previous) => [...previous.filter((entry) => entry.id !== section.id), result])
    runningRef.current = false
    setRunning(false)
  }, [pressure, runSection])

  useEffect(() => {
    probe.runAll = (level = initialPressure) => runAll(clampPressure(level))
  }, [probe, runAll])

  useEffect(() => {
    if (params.get('run') === 'all') void runAll(initialPressure)
  }, [runAll])

  const byId = new Map(results.map((result) => [result.id, result]))
  const failed = results.filter((result) => result.verdict === 'fail').length
  const passed = results.filter((result) => result.verdict === 'pass').length
  const skipped = results.filter((result) => result.verdict === 'skip').length
  const unverified = results.filter((result) => result.verdict === 'unverified').length

  return (
    <div className="stress-page">
      <header className="stress-head">
        <h1>Stress bench</h1>
        <p>Capture engine <b data-stress-engine>{engine}</b>. Each section mounts alone, runs its pressure, and passes only on the library's own reports and a clean unmount.</p>
        <form className="stress-controls" onSubmit={(event) => { event.preventDefault(); void runAll(pressure) }}>
          <label>
            Pressure{' '}
            <input type="number" inputMode="numeric" min={MIN_PRESSURE} max={MAX_PRESSURE} step={1} required value={pressure}
              onChange={(event) => setPressure(clampPressure(event.currentTarget.valueAsNumber))} disabled={running} />
          </label>
          <button type="submit" disabled={running}>Run all</button>
          <output data-stress-summary>{passed} passed, {failed} failed, {unverified} unverified, {skipped} skipped</output>
        </form>
      </header>
      <table className="stress-table">
        <thead>
          <tr><th>Section</th><th>Pressure</th><th>Verdict</th><th>Time</th><th>Longest frame gap</th><th /></tr>
        </thead>
        <tbody>
          {selectedSections().map((section) => {
            const result = byId.get(section.id)
            const active = mounted?.id === section.id
            const verdict = active ? 'running' : result?.verdict ?? '—'
            const open = openId === section.id
            return [
              <tr key={section.id} data-stress-section={section.id} data-verdict={verdict}>
                <td><button type="button" className="stress-link" onClick={() => setOpenId(open ? null : section.id)} aria-expanded={open}>{section.title}</button></td>
                <td>{section.pressure}</td>
                <td className={`stress-verdict stress-verdict-${verdict}`}>{verdict}</td>
                <td>{result ? formatMs(result.durationMs) : ''}</td>
                <td>{result && result.frames.frames > 0 ? `${formatMs(result.frames.longestGapMs)} (p95 ${formatMs(result.frames.p95GapMs)})` : ''}</td>
                <td><button type="button" disabled={running} onClick={() => void runOne(section)}>Run</button></td>
              </tr>,
              open && result ? (
                <tr key={`${section.id}-checks`} className="stress-checks-row">
                  <td colSpan={6}>
                    {result.skipped ? <p>Skipped: {result.skipped}</p> : null}
                    <ul className="stress-checks">
                      {result.checks.map((check, index) => (
                        <li key={index} data-outcome={check.outcome}>{check.outcome === 'fail' ? 'FAIL' : check.outcome} · {check.name} · <span>{check.detail}</span></li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ) : null,
            ]
          })}
        </tbody>
      </table>
      <div ref={host} className="stress-stage" data-stress-stage>
        {mounted ? (
          <SectionBoundary key={mounted.id} onError={mounted.onError}>
            <mounted.Fixture {...mounted.props} />
          </SectionBoundary>
        ) : null}
      </div>
    </div>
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

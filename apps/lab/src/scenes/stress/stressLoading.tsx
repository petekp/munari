// Stress Loading — a <Loading> boundary holding many app waits that end in
// random order, some by rejecting and being retried, some by being dropped
// mid-wait, beside a Surface whose page presentation has to stay filled.
//
// The law: a boundary reports each app wait as the app set it ('waiting',
// 'error' or 'done'), drops the entry of a wait that unmounts, and calls
// `onLoaded` once, only after every wait that remains is done (decisions.md
// #82). An Error holds the boundary until the wait changes. Time never
// finishes a load: `late` sends one notice and the boundary keeps waiting.
// The Surface's page presentation is the first frame and stays until a lift
// (#82), so a card inside the boundary shows its content for the whole wait.
//
// Ownership: the harness judges; this section owns the fixture, the model of
// what each wait was set to, and the checks. The model changes at the same
// call that sets the React state, so a reported state can be compared with
// the states the app has passed through.

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Loading, LoadingPending, Surface, SurfaceCanvas, useLoadingStatus, useLoadingWait,
  type LoadingReport, type LoadingStatus,
} from '@petepetrash/munari'
import { useStressScript, type StressSectionProps } from './stressHarness'

const CANVAS_ID = 'stress-loading'
const WAITS_PER_PRESSURE = 8
const SUSPENSE_WAITS_PER_PRESSURE = 2
// One wait in this many is dropped while pending, and one in this many is
// rejected and retried; the rest resolve.
const ABANDON_EVERY = 8
const REJECT_EVERY = 4
const FIRST_END_MS = 150
const LAST_END_MS = 1400
// The slowest wait ends after the late notice is due, so the notice has a
// boundary that still waits to be sent from.
const SLOWEST_END_MS = LAST_END_MS + 100
const LATE_AFTER_MS = 500
// Rejected waits stay in error this long after every other wait has ended, so
// a check can read the boundary while only errors hold it.
const ERROR_HOLD_MS = 400
const SETTLE_LIMIT_MS = 6000
const SEED = 0x5eed1234
const CARD_TEXT = 'Card shown on its page'

export const CHECKS = [
  'every wait is reported waiting before any ends',
  'reported waits are only states the app set, in the order it set them',
  'the boundary never loads while a wait is pending or in error',
  'an error holds the boundary and is reported until it is retried',
  'a dropped wait leaves the report and no longer holds the boundary',
  'the boundary loads once, with every remaining wait done',
  'the late notice comes once while waits were still pending',
  'the Surface card keeps its filled page presentation for the whole wait',
  'a loaded boundary holds no waiting entry and sends nothing after it unmounts',
] as const

type Fate = 'resolve' | 'reject' | 'abandon'
type Stage = 'waiting' | 'error' | 'done' | 'gone'

interface Plan {
  readonly label: string
  readonly fate: Fate
  readonly endMs: number
}

type WaitValue = boolean | Error | 'gone'

function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function planWaits(count: number): Plan[] {
  const next = random(SEED)
  return Array.from({ length: count }, (_, index) => {
    const fate: Fate = index % ABANDON_EVERY === ABANDON_EVERY - 1 ? 'abandon' : index % REJECT_EVERY === 0 ? 'reject' : 'resolve'
    const endMs = index === 1 ? SLOWEST_END_MS : FIRST_END_MS + next() * (LAST_END_MS - FIRST_END_MS)
    return { label: `wait-${index}`, fate, endMs }
  })
}

function planSuspense(count: number): Plan[] {
  const next = random(SEED ^ 0xffff)
  return Array.from({ length: count }, (_, index) => ({
    label: `suspense-${index}`,
    fate: 'resolve' as const,
    endMs: FIRST_END_MS + next() * (LAST_END_MS - FIRST_END_MS),
  }))
}

/** What the app has set each wait to, and every distinct state of the whole set in order. */
class WaitModel {
  private readonly stages = new Map<string, Stage>()
  readonly history: string[] = []

  constructor(labels: readonly string[]) {
    for (const label of labels) this.stages.set(label, 'waiting')
    this.history.push(this.signature())
  }

  set(label: string, stage: Stage): void {
    this.stages.set(label, stage)
    const next = this.signature()
    if (this.history[this.history.length - 1] !== next) this.history.push(next)
  }

  stageOf(label: string): Stage | undefined {
    return this.stages.get(label)
  }

  count(stage: Stage): number {
    return [...this.stages.values()].filter((value) => value === stage).length
  }

  signature(): string {
    return [...this.stages.entries()]
      .filter(([, stage]) => stage !== 'gone')
      .map(([label, stage]) => `${label}:${stage}`)
      .sort()
      .join(',')
  }
}

function reportedSignature(status: LoadingStatus): string {
  return status.entries
    .filter((entry) => entry.kind === 'wait')
    .map((entry) => `${entry.label}:${entry.status}`)
    .sort()
    .join(',')
}

interface Reading {
  readonly status: LoadingStatus['status']
  readonly signature: string
  readonly entryCount: number
  readonly modelPending: number
  readonly modelError: number
}

function AppWait({ label, value }: { label: string; value: WaitValue }) {
  if (value === 'gone') return null
  return <WaitEntry label={label} value={value} />
}

function WaitEntry({ label, value }: { label: string; value: boolean | Error }) {
  useLoadingWait(label, value)
  return null
}

function StatusReader({ model, readings, latest }: { model: WaitModel; readings: Reading[]; latest: { current: LoadingStatus | null } }) {
  const status = useLoadingStatus()
  useEffect(() => {
    latest.current = status
    readings.push({ status: status.status, signature: reportedSignature(status), entryCount: status.entries.length, modelPending: model.count('waiting'), modelError: model.count('error') })
  }, [status, model, readings, latest])
  return null
}

export default function LoadingSection({ ctx, finish }: StressSectionProps) {
  const waits = useMemo(() => planWaits(WAITS_PER_PRESSURE * ctx.pressure), [ctx.pressure])
  const suspense = useMemo(() => planSuspense(SUSPENSE_WAITS_PER_PRESSURE * ctx.pressure), [ctx.pressure])
  const model = useMemo(() => new WaitModel([...waits, ...suspense].map((plan) => plan.label)), [waits, suspense])
  const readings = useRef<Reading[]>([]).current
  const latest = useRef<LoadingStatus | null>(null)
  const loadedReports = useRef<LoadingReport[]>([]).current
  const lateReports = useRef<LoadingReport[]>([]).current
  const card = useRef<HTMLDivElement>(null)
  const [values, setValues] = useState<Record<string, WaitValue>>(() => Object.fromEntries(waits.map((plan) => [plan.label, false])))
  const [suspended, setSuspended] = useState<Record<string, boolean>>(() => Object.fromEntries(suspense.map((plan) => [plan.label, true])))
  const [boundaryMounted, setBoundaryMounted] = useState(true)

  useStressScript(ctx, finish, () => runLoading({
    ctx, waits, suspense, model, readings, latest, loadedReports, lateReports, card, setValues, setSuspended, setBoundaryMounted,
  }))

  return (
    <div style={{ position: 'relative', minHeight: 160 }}>
      {boundaryMounted ? (
        <Loading
          onLoaded={(report) => { loadedReports.push(report) }}
          late={{ afterMs: LATE_AFTER_MS, onLate: (report) => { lateReports.push(report) } }}
        >
          <StatusReader model={model} readings={readings} latest={latest} />
          {waits.map((plan) => <AppWait key={plan.label} label={plan.label} value={values[plan.label] ?? false} />)}
          {suspense.map((plan) => suspended[plan.label] ? <LoadingPending key={plan.label} label={plan.label} /> : null)}
          <Surface canvasId={CANVAS_ID} inScene={false} name="stress-loading-card">
            <div ref={card} style={{ width: 220, height: 56, boxSizing: 'border-box', padding: 8, background: '#fafafa', color: '#111' }}>{CARD_TEXT}</div>
          </Surface>
          <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
            <SurfaceCanvas id={CANVAS_ID} softwareRendering="allow" style={{ position: 'absolute', inset: 0 }} />
          </div>
        </Loading>
      ) : null}
    </div>
  )
}

interface LoadingRun {
  readonly ctx: StressSectionProps['ctx']
  readonly waits: readonly Plan[]
  readonly suspense: readonly Plan[]
  readonly model: WaitModel
  readonly readings: readonly Reading[]
  readonly latest: { current: LoadingStatus | null }
  readonly loadedReports: readonly LoadingReport[]
  readonly lateReports: readonly LoadingReport[]
  readonly card: { current: HTMLDivElement | null }
  readonly setValues: (update: (current: Record<string, WaitValue>) => Record<string, WaitValue>) => void
  readonly setSuspended: (update: (current: Record<string, boolean>) => Record<string, boolean>) => void
  readonly setBoundaryMounted: (mounted: boolean) => void
}

interface CardSampler {
  stop(): Promise<void>
  readonly blank: string[]
  sampled(): number
}

function startCardSampler(run: LoadingRun): CardSampler {
  const { ctx, card } = run
  let sampling = true
  let sampled = 0
  const blank: string[] = []
  const loop = async () => {
    while (sampling && !ctx.signal.aborted) {
      const element = card.current
      if (element) {
        const box = element.getBoundingClientRect()
        const shown = element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        sampled += 1
        const intact = shown && box.width > 0 && box.height > 0 && element.textContent === CARD_TEXT
        if (!intact) blank.push(`frame ${sampled}: ${shown ? 'shown' : 'hidden'} ${Math.round(box.width)}×${Math.round(box.height)} "${element.textContent}"`)
      }
      await ctx.frames(1)
    }
  }
  const running = loop()
  return { blank, sampled: () => sampled, stop: async () => { sampling = false; await running } }
}

function checkInitialReports(run: LoadingRun, reportedAll: boolean, waitingEverywhere: string): void {
  const initial = run.latest.current
  const appWaits = initial ? initial.entries.filter((entry) => entry.kind === 'wait') : []
  const allWaiting = appWaits.every((entry) => entry.status === 'waiting' && entry.waitingFor === 'app')
  const initialOk = reportedAll && initial !== null && initial.status === 'waiting' && allWaiting
  run.ctx.check('every wait is reported waiting before any ends', initialOk, initialOk
    ? `${run.waits.length + run.suspense.length} waits report waiting for app`
    : `expected ${waitingEverywhere.slice(0, 120)}, reported ${initial ? reportedSignature(initial).slice(0, 120) : 'nothing'}`)
}

function applyEnd(run: LoadingRun, plan: Plan): void {
  const { model, setValues, setSuspended } = run
  if (plan.label.startsWith('suspense-')) {
    model.set(plan.label, 'gone')
    setSuspended((current) => ({ ...current, [plan.label]: false }))
    return
  }
  const stage: Stage = plan.fate === 'resolve' ? 'done' : plan.fate === 'reject' ? 'error' : 'gone'
  const value: WaitValue = plan.fate === 'resolve' ? true : plan.fate === 'reject' ? new Error(`${plan.label} rejected`) : 'gone'
  model.set(plan.label, stage)
  setValues((current) => ({ ...current, [plan.label]: value }))
}

/** Plays every end in time order; false when the section was aborted. */
async function playEnds(run: LoadingRun, started: number): Promise<boolean> {
  const { ctx } = run
  const events = [...run.waits, ...run.suspense].sort((a, b) => a.endMs - b.endMs)
  for (const plan of events) {
    const remaining = plan.endMs - (performance.now() - started)
    if (remaining > 0) await ctx.sleep(remaining)
    if (ctx.signal.aborted) return false
    applyEnd(run, plan)
  }
  return true
}

function checkErrorsHold(run: LoadingRun, held: LoadingStatus | null, heldBy: boolean): void {
  const errored = run.waits.filter((plan) => plan.fate === 'reject')
  const reportedErrors = held ? held.entries.filter((entry) => entry.kind === 'wait' && entry.status === 'error') : []
  const messagesOk = reportedErrors.every((entry) => entry.status === 'error' && entry.error.message.endsWith('rejected'))
  const errorsHold = heldBy && held !== null && held.status === 'waiting' && reportedErrors.length === errored.length && messagesOk
  run.ctx.check('an error holds the boundary and is reported until it is retried', errorsHold, errorsHold
    ? `${errored.length} errors reported, boundary still waiting`
    : `reported ${reportedErrors.length} of ${errored.length} errors, status ${held?.status ?? 'none'}`)
}

function checkDroppedWaits(run: LoadingRun, held: LoadingStatus | null): void {
  const errored = run.waits.filter((plan) => plan.fate === 'reject')
  const abandoned = run.waits.filter((plan) => plan.fate === 'abandon')
  const stillReported = (plans: readonly Plan[]) => held === null ? plans : plans.filter((plan) => held.entries.some((entry) => entry.label === plan.label))
  const left = [...stillReported(abandoned), ...stillReported(run.suspense)]
  const dropped = left.length === 0 && held?.status === 'waiting'
  run.ctx.check('a dropped wait leaves the report and no longer holds the boundary', dropped, dropped
    ? `${abandoned.length} dropped and ${run.suspense.length} unmounted entries are gone; only ${errored.length} errors hold`
    : `still reported: ${left.map((plan) => plan.label).join(', ')}`)
}

function checkLoadedOnce(run: LoadingRun, loaded: boolean): LoadingStatus | null {
  const final = run.latest.current
  const survivors = run.waits.filter((plan) => plan.fate !== 'abandon')
  const finalWaits = final ? final.entries.filter((entry) => entry.kind === 'wait') : []
  const remainingDone = finalWaits.length === survivors.length && finalWaits.every((entry) => entry.status === 'done')
  const loadedOnce = loaded && run.loadedReports.length === 1 && final?.status === 'loaded' && remainingDone
  run.ctx.check('the boundary loads once, with every remaining wait done', loadedOnce, loadedOnce
    ? `loaded once with ${finalWaits.length} done waits after ${Math.round(run.loadedReports[0]?.visibleMs ?? 0)} ms`
    : `loaded ${run.loadedReports.length} times, status ${final?.status ?? 'none'}, ${finalWaits.filter((entry) => entry.status !== 'done').length} of ${finalWaits.length} waits not done`)
  return final
}

function checkReadings(run: LoadingRun): void {
  const { ctx, readings, model } = run
  const loadedReadings = readings.filter((reading) => reading.status === 'loaded')
  const earlyLoads = loadedReadings.filter((reading) => reading.modelPending > 0 || reading.modelError > 0)
  const neverEarly = loadedReadings.length > 0 && earlyLoads.length === 0
  const earlyDetail = `${earlyLoads.length} loaded reports with ${earlyLoads[0]?.modelPending} pending and ${earlyLoads[0]?.modelError} error waits`
  ctx.check('the boundary never loads while a wait is pending or in error', neverEarly, neverEarly
    ? `${loadedReadings.length} loaded report, none with a pending or error wait`
    : loadedReadings.length === 0 ? 'the boundary never reported loaded' : earlyDetail)

  const invented: string[] = []
  let floor = 0
  for (const reading of readings) {
    if (reading.entryCount === 0) continue
    const at = model.history.indexOf(reading.signature, floor)
    if (at === -1) invented.push(reading.signature.slice(0, 100) || 'no waits')
    else floor = at
  }
  const inOrder = invented.length === 0 && readings.length > 1
  ctx.check('reported waits are only states the app set, in the order it set them', inOrder, inOrder
    ? `${readings.length} reports follow ${model.history.length} app states`
    : `${invented.length} reports match no state: ${invented.slice(0, 2).join(' | ')}`)
}

function checkLateAndCard(run: LoadingRun, sampler: CardSampler): void {
  const { ctx, lateReports } = run
  const lateEntries = lateReports[0]?.entries ?? []
  const lateOk = lateReports.length === 1 && lateEntries.some((entry) => entry.status === 'waiting' || entry.status === 'error')
  ctx.check('the late notice comes once while waits were still pending', lateOk, lateOk
    ? `one notice at ${Math.round(lateReports[0]?.visibleMs ?? 0)} ms`
    : `${lateReports.length} notices`)
  const sampled = sampler.sampled()
  const kept = sampled > 10 && sampler.blank.length === 0
  ctx.check('the Surface card keeps its filled page presentation for the whole wait', kept, kept
    ? `${sampled} frames sampled, card shown with its text each time`
    : `${sampler.blank.length} of ${sampled} frames: ${sampler.blank.slice(0, 2).join(' | ')}`)
}

async function checkUnmount(run: LoadingRun, final: LoadingStatus | null): Promise<void> {
  const { ctx, loadedReports, lateReports } = run
  const blocking = final ? final.entries.filter((entry) => entry.status === 'waiting' || entry.status === 'error') : []
  const before = { loaded: loadedReports.length, late: lateReports.length }
  run.setBoundaryMounted(false)
  await ctx.frames(8)
  const quiet = loadedReports.length === before.loaded && lateReports.length === before.late
  ctx.check('a loaded boundary holds no waiting entry and sends nothing after it unmounts', blocking.length === 0 && quiet, blocking.length === 0 && quiet
    ? 'no entry waits or fails; no callback after unmount'
    : `${blocking.length} blocking entries; callbacks after unmount ${quiet ? 'none' : 'sent'}`)
}

async function runLoading(run: LoadingRun): Promise<void> {
  const { ctx, model, latest } = run
  const waitingEverywhere = model.signature()
  const reportedAll = await ctx.until(() => latest.current !== null && reportedSignature(latest.current) === waitingEverywhere, SETTLE_LIMIT_MS)
  checkInitialReports(run, reportedAll, waitingEverywhere)

  const sampler = startCardSampler(run)
  const started = performance.now()
  const lastEnd = Math.max(0, ...[...run.waits, ...run.suspense].map((plan) => plan.endMs))
  const played = await playEnds(run, started)
  if (!played) {
    await sampler.stop()
    return
  }

  const heldBy = await ctx.until(() => latest.current !== null && reportedSignature(latest.current) === model.signature(), SETTLE_LIMIT_MS)
  await ctx.frames(4)
  const held = latest.current
  checkErrorsHold(run, held, heldBy)
  checkDroppedWaits(run, held)

  const retryWait = lastEnd + ERROR_HOLD_MS - (performance.now() - started)
  if (retryWait > 0) await ctx.sleep(retryWait)
  const errored = run.waits.filter((plan) => plan.fate === 'reject')
  for (const plan of errored) model.set(plan.label, 'done')
  run.setValues((current) => ({ ...current, ...Object.fromEntries(errored.map((plan) => [plan.label, true])) }))

  const loaded = await ctx.until(() => latest.current?.status === 'loaded' && run.loadedReports.length > 0, SETTLE_LIMIT_MS)
  await ctx.frames(6)
  await sampler.stop()
  const final = checkLoadedOnce(run, loaded)
  checkReadings(run)
  checkLateAndCard(run, sampler)
  await checkUnmount(run, final)
}

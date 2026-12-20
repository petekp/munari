// Stress motion — drivers that reverse mid-ramp, a rest clock that stops and
// wakes mid-fade, and carried motion that crosses a handoff.
//
// The law: a driver decides how a crossing moves and the protocol decides
// when the page lets go, so a crossing whose driver is stopped mid-ramp holds
// its progress, and one whose request reverses mid-ramp ends where the last
// request put it, at exactly 0 on the page or 1 in the scene (decisions.md
// #28, #68). A rest clock is active until `restAfter` + `fadeOut` after the
// last input and no longer, a wake during the fade continues from where the
// rate and time stood, and a canvas that follows it draws every frame while it
// is active and none once it rests (#87, #88). Carried motion keeps running
// through a crossing, and the page write and the mesh read are one value each
// frame (#30). A canvas frame steps by the time since the last drawn frame, at
// most 33.3 ms after the canvas sat idle (#114).
//
// The fault it exists for: with frameloop "always", Knobs at rest cost 936 to
// 1054 GPU ms/s until the canvas followed a rest clock (2026-12-03, #88), and
// R3F's own delta carried the whole idle gap into a spring (2026-12-11, #114).
// Both only show when motion starts and stops, so the section starts and stops
// it.
//
// Ownership: the harness judges; this section owns the fixture and its checks.
// Even cards are driven with `useSurfaceDriver` and odd cards with
// `useSurfaceMotion`, both stepping the lab copy of `registry/behaviors`'s
// spring. The rest clock and canvas checks run on the root binding, and the
// `/gpu` rest clock's work claim runs on a second canvas in a last phase.

import { useMemo, useRef, useState } from 'react'
import { createRestClock, SurfaceCanvas } from '@petepetrash/munari'
import { createRestClock as createGpuRestClock, getGpuHostStats, SurfaceCanvas as GpuSurfaceCanvas } from '@petepetrash/munari/gpu'
import { createCardRecords } from './stressCard'
import { useStressScript, type StressSectionProps } from './stressHarness'
import {
  CarriedCell, CarriedReader, ClockFollower, FrameStepReader, GpuClockFollower, MotionCell, SceneProbe,
} from './stressMotionCells'
import { measureCanvasDraws, measureMidFadeWake, measureRestClock } from './stressMotionClockChecks'
import {
  CARDS_PER_PRESSURE, FADE_IN_MS, FADE_OUT_MS, GPU_ID, READY_LIMIT_MS, REST_AFTER_MS, ROOT_ID,
} from './stressMotionConstants'
import { measureCarried, measureFrameSteps, measureGpuClaim } from './stressMotionFrameChecks'
import { createCarriedLog, createLogs, sampleReaders, type Rig, type SceneApi, type StepLog } from './stressMotionLogs'
import { pauseMidRamp, reverseAndSettle } from './stressMotionRampChecks'

export const CHECKS = [
  'canvas ready',
  'a driver stopped mid-ramp holds its progress and the crossing finishes on resume',
  'every driver is told the target of the latest request',
  'a crossing reversed mid-ramp ends where the last request put it',
  'useSurfaceMotion follows the same ramp and ends at its target',
  'the rest clock stays active while it is woken and rests after restAfter plus fadeOut',
  'a wake during the fade continues the rate and time',
  'the canvas draws every frame while the clock is active and none once it rests',
  'carried motion crosses the handoff and the mesh reads the value the page wrote',
  'carried motion stops at rest',
  'a canvas frame steps by the frame time, capped after idle',
  'the /gpu rest clock holds a work claim only while active',
] as const

export default function MotionSection({ ctx, finish }: StressSectionProps) {
  const count = CARDS_PER_PRESSURE * ctx.pressure
  const records = useMemo(() => createCardRecords(count), [count])
  const carriedRecord = useMemo(() => createCardRecords(1)[0], [])
  const logs = useMemo(() => createLogs(count), [count])
  const carriedLog = useMemo(() => createCarriedLog(), [])
  const stepLog = useMemo<StepLog>(() => ({ recording: false, steps: [] }), [])
  const clock = useMemo(() => createRestClock({ restAfter: REST_AFTER_MS, fadeOut: FADE_OUT_MS, fadeIn: FADE_IN_MS }), [])
  const gpuClock = useMemo(() => createGpuRestClock({ restAfter: REST_AFTER_MS, fadeOut: FADE_OUT_MS, fadeIn: FADE_IN_MS }), [])
  const sceneApi = useRef<SceneApi | null>(null)
  const requestedRef = useRef<readonly boolean[]>(Array.from({ length: count }, () => false))
  const carriedStatus = useRef<string | null>(null)
  const [requests, setRequests] = useState<readonly boolean[]>(() => Array.from({ length: count }, () => false))
  const [carriedRequested, setCarriedRequested] = useState(false)
  const [phase, setPhase] = useState<'root' | 'gpu'>('root')

  useStressScript(ctx, finish, async () => {
    const up = await ctx.until(() => sceneApi.current !== null && logs.status.every((status) => status?.presentation === 'page'), READY_LIMIT_MS)
    ctx.check('canvas ready', up, up ? 'the canvas drew and every card shows its page' : `no canvas frame or page presentation in ${READY_LIMIT_MS} ms`)
    const api = sceneApi.current
    if (!up || !api) return
    const rig: Rig = {
      ctx, count, logs, requested: requestedRef,
      setRequests: (next) => { requestedRef.current = next; setRequests(next) },
    }
    const stopSampling = sampleReaders(logs)
    await pauseMidRamp(rig)
    await reverseAndSettle(rig)
    stopSampling()
    await measureRestClock(ctx, clock)
    await measureMidFadeWake(ctx, clock)
    await measureCanvasDraws(ctx, clock, api)
    await measureCarried({ ctx, clock, log: carriedLog, setRequested: setCarriedRequested, presentation: () => carriedStatus.current })
    await measureFrameSteps(ctx, api, stepLog)
    setPhase('gpu')
    const gpuUp = await ctx.until(() => getGpuHostStats(GPU_ID).renderCount > 0, READY_LIMIT_MS)
    if (!gpuUp) return void ctx.check('the /gpu rest clock holds a work claim only while active', false, `the /gpu canvas never drew in ${READY_LIMIT_MS} ms`)
    await measureGpuClaim(ctx, gpuClock)
  })

  return (
    <div className="stress-grid">
      {phase === 'root' && (
        <>
          {records.map((record, index) => (
            <MotionCell key={index} index={index} requested={requests[index] ?? false} record={record} logs={logs} moved={index % 2 === 1} />
          ))}
          {carriedRecord && <CarriedCell record={carriedRecord} requested={carriedRequested} log={carriedLog} clock={clock} carriedPresentation={carriedStatus} />}
          <SurfaceCanvas id={ROOT_ID} frameloop="demand" pointerMode="surfaces" softwareRendering="allow" style={{ position: 'fixed', inset: 0 }}>
            <SceneProbe api={sceneApi} />
            <ClockFollower clock={clock} />
            <CarriedReader log={carriedLog} />
            <FrameStepReader log={stepLog} />
          </SurfaceCanvas>
        </>
      )}
      {phase === 'gpu' && (
        <GpuSurfaceCanvas id={GPU_ID} frameloop="demand" softwareRendering="allow" style={{ position: 'fixed', left: 0, top: 0, width: 120, height: 120 }}>
          <GpuClockFollower clock={gpuClock} />
        </GpuSurfaceCanvas>
      )}
    </div>
  )
}

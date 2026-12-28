// Stress motion cells — the card cells, driver binders and canvas readers the section mounts.
//
// Owns the components that feed the logs: drivers and motion readers per card, the carried-motion cell, and the canvas frame probes.

import { useEffect, useMemo, useRef, type RefObject } from 'react'
import {
  Surface, useCanvasFrame, useRestClock, useSurfaceDriver, useSurfaceHandle, useSurfaceMotion,
  useSurfaceProgress, useSurfaceStatus, type RestClock, type SurfaceHandle,
} from '@petepetrash/munari'
import { useCarriedMotion } from '@petepetrash/munari/advanced'
import { useRestClock as useGpuRestClock } from '@petepetrash/munari/gpu'
import { createSpring, SPRING_GENTLE, type SpringHandle } from '../../behaviors/spring'
import { CARD_HEIGHT, CARD_WIDTH, StressCard, type CardRecord } from './stressCard'
import { ROOT_ID } from './stressMotionConstants'
import type { CarriedLog, Destination, Logs, SceneApi, StepLog } from './stressMotionLogs'

function clampRamp(value: number): number {
  return Math.min(1, Math.max(0, value))
}

/** One step of the spring toward the target, held while the section has stopped the driver. */
function springStep(spring: SpringHandle, logs: Logs, dtMs: number, progress: number, target: Destination): number {
  if (logs.paused) return progress
  spring.setTarget(target === 'scene' ? 1 : 0)
  spring.step(dtMs)
  return clampRamp(spring.get().value)
}

interface BinderProps {
  readonly index: number
  readonly handle: SurfaceHandle
  readonly logs: Logs
}

function DriverBinder({ index, handle, logs }: BinderProps) {
  const spring = useMemo(() => createSpring(0, SPRING_GENTLE), [])
  useSurfaceDriver(({ dtMs, progress, target }) => {
    const log = logs.drive[index]
    if (log) {
      log.lastTarget = target
      log.steps += 1
    }
    return springStep(spring, logs, dtMs, progress, target)
  }, handle)
  return null
}

function MotionBinder({ index, handle, logs }: BinderProps) {
  const spring = useMemo(() => createSpring(0, SPRING_GENTLE), [])
  const motion = useSurfaceMotion(({ dtMs, position, target, scenePresented }) => {
    const log = logs.drive[index]
    if (log) {
      log.lastTarget = target === 1 ? 'scene' : 'page'
      log.steps += 1
      if (scenePresented) log.scenePresentedSteps += 1
    }
    return springStep(spring, logs, dtMs, position, target === 1 ? 'scene' : 'page')
  }, handle)
  useEffect(() => {
    logs.motion[index] = motion
    return () => { logs.motion[index] = null }
  }, [motion, logs, index])
  return null
}

function CardProbe({ index, handle, logs }: BinderProps) {
  const status = useSurfaceStatus(handle)
  const progress = useSurfaceProgress(handle)
  useEffect(() => {
    logs.status[index] = status
  }, [status, logs, index])
  useEffect(() => {
    logs.progress[index] = progress
    return () => { logs.progress[index] = null }
  }, [progress, logs, index])
  return null
}

interface CellProps {
  readonly index: number
  readonly requested: boolean
  readonly record: CardRecord
  readonly logs: Logs
  readonly moved: boolean
}

export function MotionCell({ index, requested, record, logs, moved }: CellProps) {
  const handle = useSurfaceHandle(`motion-${index}`)
  return (
    <div className="stress-cell" style={{ width: CARD_WIDTH, height: CARD_HEIGHT }}>
      <CardProbe index={index} handle={handle} logs={logs} />
      {moved ? <MotionBinder index={index} handle={handle} logs={logs} /> : <DriverBinder index={index} handle={handle} logs={logs} />}
      <Surface surface={handle} canvasId={ROOT_ID} inScene={requested}>
        <StressCard index={index} color="before" record={record} />
      </Surface>
    </div>
  )
}

// ── carried motion ─────────────────────────────────────────────────────
function carriedProgram(tMs: number): number {
  return tMs
}

export function CarriedCell({ record, requested, log, clock, carriedPresentation }: { record: CardRecord; requested: boolean; log: CarriedLog; clock: RestClock; carriedPresentation: RefObject<string | null> }) {
  const handle = useSurfaceHandle('motion-carried')
  const status = useSurfaceStatus(handle)
  const presentationRef = useRef<string | null>(null)
  useEffect(() => {
    presentationRef.current = status.presentation
    carriedPresentation.current = status.presentation
  }, [status.presentation, carriedPresentation])
  const carried = useCarriedMotion(carriedProgram, (value) => {
    log.applied = value
    log.applyCount += 1
    record.block?.style.setProperty('--carried', String(value))
    if (log.reading) log.values.push({ value, frameMs: Number(document.timeline.currentTime), writtenMs: performance.now(), presentation: presentationRef.current })
  }, { clock })
  useEffect(() => {
    log.sample = carried.sample
    return () => { log.sample = null }
  }, [carried, log])
  return (
    <div className="stress-cell" style={{ width: CARD_WIDTH, height: CARD_HEIGHT }}>
      <Surface surface={handle} canvasId={ROOT_ID} inScene={requested}>
        <StressCard index={-1} color="before" record={record} />
      </Surface>
    </div>
  )
}

export function CarriedReader({ log }: { log: CarriedLog }) {
  useCanvasFrame((state) => {
    if (!log.reading || !log.sample) return
    log.pairs.push({ applied: log.applied, sampled: log.sample() })
    state.invalidate()
  })
  return null
}

// ── canvas frame steps ─────────────────────────────────────────────────
export function FrameStepReader({ log }: { log: StepLog }) {
  useCanvasFrame((state, delta) => {
    if (!log.recording) return
    log.steps.push(delta)
    state.invalidate()
  })
  return null
}

export function SceneProbe({ api }: { api: RefObject<SceneApi | null> }) {
  useCanvasFrame((state) => {
    if (api.current === null) api.current = { invalidate: state.invalidate, renderer: state.gl }
  })
  return null
}

export function ClockFollower({ clock }: { clock: RestClock }) {
  useRestClock(clock)
  return null
}

export function GpuClockFollower({ clock }: { clock: RestClock }) {
  useGpuRestClock(clock)
  return null
}

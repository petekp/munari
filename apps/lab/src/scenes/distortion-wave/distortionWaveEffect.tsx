// Wave presentation — WebGPU Surfaces on `@petepetrash/munari/gpu` capture
// outgoing DOM states cleanly, drive synchronized paired updates, and settle to 0 idle.
//
// Older waves draw on top (`renderOrder={-wave.id}`). Each shows its outgoing
// state until its own front passes, so a newer state appears only where every
// older wave has already peeled away.
//
// Updates apply in click order through one queue. A click on a target whose wave
// has not launched joins that wave, keeping its origin and palette. At
// `MAX_WAVES`, or `MAX_PAGE_WAVES` for page targets, a click applies at once with
// no wave, so a running wave is never cut short. A wave's commit applies every
// earlier queued update too, so a target whose wave has not presented yet can
// change before its wave covers it.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import {
  Surface,
  createDynamicManifestDriver,
  requestGpuFrame,
  supportsCapture,
  useGpuDomTexture,
  type DynamicTexture2DSlot,
  type GpuDomTextureHandle,
  type SurfaceFrameContext,
  type SurfacePresentation,
} from '@petepetrash/munari/gpu'
import { createWaveMotion, type WaveTiming } from './distortionWaveLaw'
import { distortionWaveManifest } from './distortionWave.material.gen'
import { PALETTE_LABS, type WavePalette } from './distortionWavePalettes'
import {
  createWaveSnapshot,
  waveTargetBounds,
  type WaveSnapshot,
} from './distortionWaveSnapshot'

export const WAVE_CANVAS_ID = 'distortion-wave'

function createWaveDriver(getView: DynamicTexture2DSlot['getView']) {
  return createDynamicManifestDriver(distortionWaveManifest, [{ textureBinding: 2, samplerBinding: 1, filter: 'linear', getView }])
}

/** What every wave wears. The page builds its pipelines before the first press. */
export const WAVE_LOOK = { materialFactory: createWaveDriver(() => null).factory }
const MAX_WAVES = 8
const MAX_PAGE_WAVES = 3
const QUEUED_COMMIT_LIMIT_MS = 1000

export interface WaveOptions extends WaveTiming {
  source: DOMRect
  local: boolean
  x: number
  y: number
  palette: WavePalette
}

interface SurfaceBend {
  pull: number
  x: number
  y: number
  latest: number
}

export interface ActiveGpuWave {
  readonly id: number
  readonly target: HTMLElement
  readonly options: WaveOptions
  readonly bend: SurfaceBend
  readonly before: WaveSnapshot
  readonly bounds: DOMRect
  readonly targetBounds: DOMRect
  readonly motion: ReturnType<typeof createWaveMotion>
  readonly radius: number
  readonly paired: boolean
  readonly overlapping: boolean
  readonly commitOnce: () => void
  /** The newest queued update this wave commits; a click that joins the wave moves it. */
  lastUpdate: number
  committed: boolean
  /** Recaptures the paired incoming state after a joined update applies. */
  captureIncoming: (() => void) | null
  left: number
  top: number
  phase: ReturnType<ReturnType<typeof createWaveMotion>['frame']>
  started: number | null
  revealedContentReleased: boolean
  finished: boolean
}

function prefersReducedMotion(): boolean {
  return 'window' in globalThis && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function followTarget(wave: ActiveGpuWave): boolean {
  if (!wave.target.isConnected) return false
  const current = wave.target.getBoundingClientRect()
  const { targetBounds, bounds } = wave
  if (current.width !== targetBounds.width || current.height !== targetBounds.height) return false
  wave.left = bounds.left + (current.left - targetBounds.left)
  wave.top = bounds.top + (current.top - targetBounds.top)
  return true
}

function motionFor(options: WaveOptions, target: DOMRect, bounds: DOMRect) {
  const pointRadius = Math.max(8, Math.min(bounds.width, bounds.height) * 0.08)
  const cropX = bounds.left - target.left
  const cropY = bounds.top - target.top
  return createWaveMotion(
    {
      width: bounds.width,
      height: bounds.height,
      local: options.local,
      sourceX: (options.local ? options.x - pointRadius : options.source.left) - cropX,
      sourceY: (options.local ? options.y - pointRadius : options.source.top) - cropY,
      sourceWidth: options.local ? pointRadius * 2 : options.source.width,
      sourceHeight: options.local ? pointRadius * 2 : options.source.height,
      touchX: options.x - cropX,
      touchY: options.y - cropY,
    },
    options,
  )
}

export interface GpuWaveTransition {
  readonly waves: readonly ActiveGpuWave[]
  start(target: HTMLElement | null, update: () => void, options: WaveOptions): void
  finish(): void
  retire(id: number): void
}

interface UpdateQueue {
  enqueue(update: () => void): number
  flushThrough(last: number): void
}

function createUpdateQueue(): UpdateQueue {
  const pending: { readonly seq: number; readonly run: () => void }[] = []
  let seq = 0
  return {
    enqueue(update) {
      seq += 1
      pending.push({ seq, run: update })
      return seq
    },
    flushThrough(last) {
      for (let next = pending[0]; next && next.seq <= last; next = pending[0]) {
        pending.shift()
        try {
          next.run()
        } catch (error) {
          reportError(error)
        }
      }
    },
  }
}

const isPageWave = (wave: ActiveGpuWave) => wave.target.hasAttribute('data-wave-page')

function atWaveCap(active: readonly ActiveGpuWave[], target: HTMLElement): boolean {
  if (active.length >= MAX_WAVES) return true
  return target.hasAttribute('data-wave-page') && active.filter(isPageWave).length >= MAX_PAGE_WAVES
}

function findWaveBeforeLaunch(active: readonly ActiveGpuWave[], target: HTMLElement): ActiveGpuWave | undefined {
  for (let i = active.length - 1; i >= 0; i--) {
    const wave = active[i]
    if (wave.target === target && !wave.finished && wave.phase.launched === 0) return wave
  }
  return undefined
}

function joinWave(wave: ActiveGpuWave, seq: number, applyNow: () => void) {
  wave.lastUpdate = seq
  if (!wave.committed) return
  flushSync(applyNow)
  wave.captureIncoming?.()
}

/** Coordinates zero-Three WebGPU distortion waves while preserving DOM commit ordering. */
export function useGpuWaveTransition(): GpuWaveTransition {
  const [waves, setWaves] = useState<readonly ActiveGpuWave[]>([])
  const wavesRef = useRef<ActiveGpuWave[]>([])
  const sequenceRef = useRef(0)
  const [updates] = useState(createUpdateQueue)

  const syncWaves = useCallback((next: ActiveGpuWave[]) => {
    wavesRef.current = next
    setWaves(next)
    requestGpuFrame(WAVE_CANVAS_ID)
  }, [])

  const retire = useCallback(
    (id: number) => {
      const current = wavesRef.current
      const victim = current.find((w) => w.id === id)
      if (!victim) return
      victim.commitOnce()
      victim.finished = true
      syncWaves(current.filter((w) => w.id !== id))
    },
    [syncWaves],
  )

  const finish = useCallback(() => {
    const current = wavesRef.current
    if (current.length === 0) return
    for (const w of current) {
      w.commitOnce()
      w.finished = true
    }
    syncWaves([])
  }, [syncWaves])

  const start = useCallback(
    (target: HTMLElement | null, update: () => void, options: WaveOptions) => {
      const seq = updates.enqueue(update)
      const applyNow = () => updates.flushThrough(seq)
      if (!supportsCapture() || prefersReducedMotion() || !target || !target.isConnected) {
        applyNow()
        return
      }
      const active = wavesRef.current
      const waiting = findWaveBeforeLaunch(active, target)
      if (waiting) {
        joinWave(waiting, seq, applyNow)
        return
      }
      if (atWaveCap(active, target)) {
        applyNow()
        return
      }
      const targetBounds = target.getBoundingClientRect()
      const bounds = waveTargetBounds(target, targetBounds)
      const before = bounds ? createWaveSnapshot(target) : null
      if (!bounds || !before) {
        applyNow()
        return
      }

      const motion = motionFor(options, targetBounds, bounds)
      const radius = Number.parseFloat(getComputedStyle(target).borderTopLeftRadius) || 0
      const paired = radius > 0 && options.buildupDuration > 0 && options.buildupDisplacement > 0
      const existingBend = active.find((w) => w.target === target)?.bend
      const bend: SurfaceBend = existingBend ?? {
        pull: 0,
        x: motion.pullX,
        y: motion.pullY,
        latest: 0,
      }

      let limitTimer: ReturnType<typeof setTimeout> | undefined
      const wave: ActiveGpuWave = {
        id: ++sequenceRef.current,
        target,
        options,
        bend,
        before,
        bounds,
        targetBounds,
        motion,
        radius,
        paired,
        overlapping: active.length > 0,
        commitOnce: () => {
          if (wave.committed) return
          wave.committed = true
          clearTimeout(limitTimer)
          updates.flushThrough(wave.lastUpdate)
        },
        lastUpdate: seq,
        committed: false,
        captureIncoming: null,
        left: bounds.left,
        top: bounds.top,
        phase: motion.frame(0),
        started: null,
        revealedContentReleased: false,
        finished: false,
      }

      limitTimer = setTimeout(() => {
        wave.commitOnce()
        if (wave.started === null) wave.started = performance.now()
        requestGpuFrame(WAVE_CANVAS_ID)
      }, QUEUED_COMMIT_LIMIT_MS)

      syncWaves([...active, wave])
    },
    [syncWaves, updates],
  )

  useEffect(() => {
    window.addEventListener('resize', finish)
    return () => {
      window.removeEventListener('resize', finish)
      for (const w of wavesRef.current) w.commitOnce()
    }
  }, [finish])

  return { waves, start, finish, retire }
}

function stepWaveUniforms(
  wave: ActiveGpuWave,
  now: number,
  incomingReady: boolean,
  dpr: number,
) {
  const progress = wave.started === null ? 0 : Math.min(1, (now - wave.started) / wave.options.duration)
  const phase = wave.motion.frame(progress)
  wave.phase = phase
  if (phase.pull > 0 && wave.bend.pull === 0) {
    wave.bend.x = wave.motion.pullX
    wave.bend.y = wave.motion.pullY
  }
  wave.bend.pull = wave.bend.latest === wave.id ? phase.pull : Math.max(wave.bend.pull, phase.pull)
  const needsIncoming = wave.paired && wave.bend.latest === wave.id && wave.bend.pull > 0
  if (phase.revealed && !needsIncoming) wave.revealedContentReleased = true

  const showContent = !wave.revealedContentReleased
  const [bgR, bgG, bgB] = wave.before.background
  const stops = PALETTE_LABS[wave.options.palette]
  return {
    progress,
    uniforms: {
      sizeOrigin: [wave.bounds.width, wave.bounds.height, phase.x, phase.y] as const,
      bgRadius: [bgR, bgG, bgB, wave.radius] as const,
      flagsA: [wave.overlapping && !showContent ? 0.65 : 1, showContent ? 1 : 0, 1, showContent ? 1 : 0] as const,
      flagsB: [
        wave.paired ? 1 : 0,
        wave.bend.latest === wave.id ? 1 : 0,
        incomingReady ? 1 : 0,
        dpr,
      ] as const,
      motionA: [
        wave.motion.scale,
        wave.motion.ring ? 1 : 0,
        wave.motion.amplitude,
        wave.motion.lensWidth,
      ] as const,
      motionB: [
        wave.motion.aberration,
        wave.motion.lead,
        wave.motion.tail,
        wave.motion.rimWidth,
      ] as const,
      motionC: [wave.motion.rimSoftness, wave.motion.seam, phase.time, phase.tilt] as const,
      motionD: [phase.squash, phase.spine, phase.radius, phase.swell] as const,
      motionE: [phase.energy, wave.bend.pull, wave.bend.x, wave.bend.y] as const,
      motionF: [phase.glow, phase.rim, phase.clear, phase.hairClear] as const,
      motionG: [phase.launched, stops.length, 0, 0] as const,
      pal0: stops[0],
      pal1: stops[1],
      pal2: stops[2],
      pal3: stops[3],
      pal4: stops[4],
      pal5: stops[5],
    },
  }
}

function WaveSurface({
  wave,
  onRetire,
}: {
  readonly wave: ActiveGpuWave
  readonly onRetire: (id: number) => void
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const incomingHostRef = useRef<HTMLDivElement>(null)
  const retireQueuedRef = useRef(false)
  const incomingReadyRef = useRef(false)
  const dpr = window.devicePixelRatio || 1
  const size: readonly [number, number] = [wave.bounds.width, wave.bounds.height]

  const incomingTexRef = useRef<GpuDomTextureHandle | null>(null)

  const wakeCanvas = useCallback(() => {
    if (incomingTexRef.current?.ready()) incomingReadyRef.current = true
    requestGpuFrame(WAVE_CANVAS_ID)
  }, [])

  const driver = useMemo(() => createWaveDriver((renderer) => incomingTexRef.current?.getView(renderer) ?? null), [])

  useLayoutEffect(() => {
    const el = hostRef.current
    if (!el) return
    el.replaceChildren(wave.before.element)
  }, [wave])

  const captureIncoming = useCallback(() => {
    if (!wave.paired) return
    const after = createWaveSnapshot(wave.target)
    const host = incomingHostRef.current
    if (!after || !host || after.bounds.width !== wave.bounds.width || after.bounds.height !== wave.bounds.height) return
    host.replaceChildren(after.element)
    incomingTexRef.current?.refresh()
  }, [wave])

  useLayoutEffect(() => {
    wave.captureIncoming = captureIncoming
    return () => {
      wave.captureIncoming = null
    }
  }, [wave, captureIncoming])

  const handlePresentation = useCallback(
    (pres: SurfacePresentation) => {
      if (pres !== 'scene' || wave.finished) return
      flushSync(() => {
        wave.commitOnce()
      })
      wave.bend.latest = wave.id
      captureIncoming()
      if (wave.started === null) wave.started = performance.now()
      requestGpuFrame(WAVE_CANVAS_ID)
    },
    [wave, captureIncoming],
  )

  const onFrame = useCallback(
    (ctx: SurfaceFrameContext): boolean => {
      if (wave.finished) return false
      const now = performance.now()
      const ended = wave.started !== null && now - wave.started >= wave.options.duration
      if (ended || !followTarget(wave)) {
        if (!retireQueuedRef.current) {
          retireQueuedRef.current = true
          queueMicrotask(() => onRetire(wave.id))
        }
        return false
      }

      const { progress, uniforms } = stepWaveUniforms(
        wave,
        now,
        incomingReadyRef.current,
        ctx.viewport.dpr || 1,
      )
      ctx.setPose({
        x: wave.left + wave.bounds.width / 2 - ctx.viewport.left - ctx.viewport.width / 2,
        y: ctx.viewport.height / 2 - (wave.top - ctx.viewport.top + wave.bounds.height / 2),
        z: 0,
      })
      driver.writeUniforms(ctx.material, uniforms)

      return wave.started === null || progress < 1
    },
    [wave, driver, onRetire],
  )

  return (
    <>
      {wave.paired && (
        <IncomingCapture size={size} resolution={dpr} onPaint={wakeCanvas} handleRef={incomingTexRef} hostRef={incomingHostRef} />
      )}
      <Surface
        canvasId={WAVE_CANVAS_ID}
        exclusive={false}
        placement="manual"
        pointerEvents="none"
        refresh="manual"
        size={size}
        bleed={1}
        resolution="auto"
        inScene={true}
        renderOrder={-wave.id}
        materialFactory={driver.factory}
        onPresentationChange={handlePresentation}
        onFrame={onFrame}
      >
        <div ref={hostRef} style={{ width: size[0], height: size[1] }} />
      </Surface>
    </>
  )
}

function IncomingCapture({
  size,
  resolution,
  onPaint,
  handleRef,
  hostRef,
}: {
  readonly size: readonly [number, number]
  readonly resolution: number
  readonly onPaint: () => void
  readonly handleRef: { current: GpuDomTextureHandle | null }
  readonly hostRef: { current: HTMLDivElement | null }
}) {
  const handle = useGpuDomTexture({ size, resolution, live: false, format: 'rgba8unorm-srgb', onPaint })
  useLayoutEffect(() => {
    handleRef.current = handle
    return () => {
      if (handleRef.current === handle) handleRef.current = null
    }
  }, [handle, handleRef])
  return (
    <>
      <div ref={handle.dockRef} style={{ display: 'contents', pointerEvents: 'none' }} />
      {handle.portal(<div ref={hostRef} style={{ width: size[0], height: size[1] }} />)}
    </>
  )
}

export function DistortionWaveEffect({ transition }: { readonly transition: GpuWaveTransition }) {
  return (
    <>
      {transition.waves.map((wave) => (
        <WaveSurface key={wave.id} wave={wave} onRetire={transition.retire} />
      ))}
    </>
  )
}

// Environment session — what one useBakedEnvironment does on one renderer
// and scene: its claim, its baker, when it bakes and when it lets go.
//
// The law, from the design approved 2026-12-16 (decisions.md #135):
// - A static session bakes outside any draw, then frees its generator and
//   stops listening for draws once <Loading> has what it needs.
// - A live session bakes from the host's before-draw slot, at most once per
//   frame, on the first outermost render of its scene with R3F's default
//   camera and no `overrideMaterial`, after every frame callback. That
//   leaves out <ContactShadows>, which draws the scene with its own camera
//   and an override material from a frame callback, and the paint-time
//   draw (canvasFrame.ts drawBeforePaint), which runs no frame callback and
//   so does not advance three's frame counter (rendererFrames.ts).
// - Live bakes spend at most a third of wall time as GPU time, read from
//   the GPU's timer (environmentGpuTimer.ts) on both backends: a bake starts
//   only while the session's GPU budget is not overdrawn, is charged the last
//   bake's GPU time, and is corrected to its own when that arrives
//   (environmentPacing.ts). The first timed bake's successor waits for its
//   time. Without a timer bakes are paced by the rate alone.
// - A bake whose pipelines are not built waits for a prebuild and uses no
//   slot of the rate. A failure clears the pending change and sets no timer,
//   so a broken source never retries at the rate and the canvas rests.
// - A source is reported released only once no work in flight reads it:
//   a prebuild reads geometry, materials and textures across awaits, and
//   Knobs had to defer its dispose to the prebuild's settlement for that
//   reason (knobsEnvironmentBake.ts, before this API).
//
// Ownership: useBakedEnvironment.ts owns the session's React lifetime;
// environmentClaims.ts decides what the scene shows; environmentBaker.ts
// bakes; the compiler says what the canvas drew (surfaceCompile.ts).

import type * as THREE from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import { isDevelopmentRuntime } from '../../lib/developmentRuntime'
import type { SurfaceHost } from '../surface/surfaceHostTypes'
import { surfaceCompilerOf } from '../surface/surfaceCompiled'
import { claimEnvironment, type EnvironmentClaim } from './environmentClaims'
import { createEnvironmentBaker, type EnvironmentBaker } from './environmentBaker'
import { createGpuTimer, type GpuTimer } from './environmentGpuTimer'
import { fullGpuBudget, gpuBudgetStart, nextBakeTime, spendGpu } from './environmentPacing'
import { sameSource, sourceIsDrawable, type EnvironmentFaceSize, type EnvironmentSource } from './environmentSource'

export interface EnvironmentCallbacks {
  readonly beforeBake?: () => void
  readonly afterBake?: (texture: THREE.Texture) => void
  readonly onError?: (error: Error) => void
  readonly onSourceReleased?: (source: EnvironmentSource) => void
}

export interface EnvironmentSettings {
  readonly source: EnvironmentSource
  readonly faceSize: EnvironmentFaceSize
  readonly blurRadians: number
  /** Bakes a second at most, or null for a static session. */
  readonly maxBakesPerSecond: number | null
}

export interface EnvironmentSessionContext {
  readonly renderer: WebGPURenderer
  readonly scene: THREE.Scene
  /** R3F's default camera now. */
  readonly defaultCamera: () => THREE.Camera
  readonly requestFrame: () => void
  readonly callbacks: () => EnvironmentCallbacks
  /** What <Loading> reads may have changed. */
  readonly loadingChanged: () => void
}

export interface EnvironmentSession {
  readonly renderer: WebGPURenderer
  readonly scene: THREE.Scene
  /** The scene has shown this session's bake, or its first bake failed. */
  readonly loaded: boolean
  /** Ended for good: a hook that mounts again needs a new session. */
  readonly ended: boolean
  /** Take new settings: a new atlas for a new face size or source kind, otherwise a bake into the same one when anything changed. */
  configure(settings: EnvironmentSettings): void
  /** Listen to `host`'s draws and loss, leaving any earlier host. */
  attach(host: SurfaceHost): void
  markChanged(): void
  /** End once the current task's microtasks run, unless `keep()` comes first. */
  endSoon(): void
  keep(): void
  end(): void
}

/** One atlas and the claim that shows it. */
interface Bake {
  readonly baker: EnvironmentBaker
  readonly claim: EnvironmentClaim
  baked: boolean
  failed: boolean
}

export function createEnvironmentSession(context: EnvironmentSessionContext, initial: EnvironmentSettings): EnvironmentSession {
  const { renderer, scene, requestFrame } = context
  let settings = initial
  let bake: Bake | null = null
  let host: SurfaceHost | null = null
  let stopListening: (() => void) | null = null
  let stopLossWatch: (() => void) | null = null
  let stopped = false
  let ended = false
  let endQueued = false
  let loaded = false
  // A change waiting to be baked; true at start, for the first bake.
  let pending = true
  // Counts requests, so work that fails after a newer one arrived leaves it pending.
  let requests = 0
  // The last attempt found the source with no drawable image yet.
  let waitingForSource = false
  let due = -Infinity
  let lastLiveBake = -Infinity
  // Made at the first live attempt; null on a backend without a GPU timer.
  let gpuTimer: GpuTimer | null | undefined
  let gpuBudget = fullGpuBudget(performance.now())
  let lastGpuMs: number | null = null
  // The latest live bake whose GPU time has not arrived.
  let unmeasured: { readonly started: number } | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let lastFrame = -1
  let staticRun: Promise<void> | null = null
  let staticAgain = false
  let warnedCoalesced = false
  const retired: EnvironmentSource[] = []
  // Prebuilds and one-time runs that may still read a source.
  const work = new Set<Promise<unknown>>()
  const track = (promise: Promise<unknown>) => {
    work.add(promise)
    const settle = () => {
      work.delete(promise)
      settleRetired()
    }
    promise.then(settle, settle)
  }

  const report = (cause: unknown) => {
    const error = cause instanceof Error ? cause : new Error(String(cause))
    const { onError } = context.callbacks()
    if (onError) onError(error)
    else queueMicrotask(() => globalThis.reportError(error))
  }

  const markLoaded = () => {
    if (loaded) return
    loaded = true
    context.loadingChanged()
    listen()
  }

  // ── what the canvas drew ─────────────────────────────────────────────

  const qualifies = (drawn: THREE.Object3D, camera: THREE.Camera) =>
    drawn === scene && camera === context.defaultCamera() && scene.overrideMaterial === null

  const noteDrawn = (target: THREE.RenderTarget | null) => {
    const current = bake
    if (loaded || !current || !current.claim.showsBake) return
    const shown = scene.environment
    if (target !== null) {
      // A draw into a target is never rolled back, so the assigned texture is the one drawn.
      markLoaded()
      return
    }
    // A screen draw can roll back to the environment drawn before while
    // the new one's pipelines build (surfaceCompile.ts hold); only the
    // compiler knows which one it drew, once the draw has run.
    queueMicrotask(() => {
      if (bake !== current || !current.claim.showsBake) return
      if (surfaceCompilerOf(renderer)?.heldEnvironment(scene) === shown) markLoaded()
    })
  }

  const beforeDraw = (drawn: THREE.Object3D, camera: THREE.Camera, target: THREE.RenderTarget | null) => {
    if (!qualifies(drawn, camera)) return
    // three's frame counter advances once per stepped frame, before any
    // frame callback; a second render in the same frame is not the first.
    const frame = renderer.info.frame
    const first = frame !== lastFrame
    lastFrame = frame
    if (first && settings.maxBakesPerSecond !== null) bakeLive()
    else if (first && waitingForSource && pending && sourceIsDrawable(settings.source)) bakeStatic()
    noteDrawn(target)
  }

  // A static session keeps listening only until <Loading> is answered.
  const listen = () => {
    const wanted = host !== null && !ended && (settings.maxBakesPerSecond !== null || !loaded)
    if (wanted && !stopListening && host) stopListening = host.registerBeforeDraw(beforeDraw)
    if (!wanted && stopListening) {
      stopListening()
      stopListening = null
    }
  }

  // ── baking ───────────────────────────────────────────────────────────

  const bakeFailed = (current: Bake, cause: unknown) => {
    if (!current.baked && !current.failed) {
      current.failed = true
      current.claim.failed()
      markLoaded()
    }
    report(cause)
  }

  const bakeDone = (current: Bake) => {
    current.baked = true
    current.claim.baked()
    try {
      context.callbacks().afterBake?.(current.baker.atlas.texture)
    } catch (error) {
      report(error)
    }
  }

  const prebuildThenAsk = (current: Bake, source: EnvironmentSource, blurRadians: number, key: string) => {
    const prebuild = current.baker.prebuild(source, blurRadians, key)
    const asked = requests
    track(prebuild)
    prebuild.then(
      () => {
        if (bake === current) requestFrame()
      },
      (cause: unknown) => {
        if (bake !== current) return
        // A newer request bakes what the caller passes now.
        if (requests !== asked) {
          requestFrame()
          return
        }
        pending = false
        bakeFailed(current, cause)
      },
    )
  }

  const bakeLive = () => {
    const current = bake
    if (!current || !pending || stopped || current.claim.covered) return
    const now = performance.now()
    const next = Math.max(due, gpuStart())
    if (next === Infinity) return
    if (now < next) {
      wakeAt(next)
      return
    }
    const { source, blurRadians, maxBakesPerSecond } = settings
    if (maxBakesPerSecond === null) return
    if (gpuTimer === undefined) gpuTimer = createGpuTimer(renderer)
    try {
      // A bake that waits on its prebuild already ran beforeBake for it.
      if (current.baker.building) return
      context.callbacks().beforeBake?.()
      waitingForSource = !sourceIsDrawable(source)
      if (waitingForSource) return
      const key = current.baker.keyOf(source, blurRadians)
      if (!current.baker.ready(key)) {
        prebuildThenAsk(current, source, blurRadians, key)
        return
      }
      const endTiming = gpuTimer?.begin()
      try {
        current.baker.bake(source, blurRadians)
      } finally {
        // A WebGL 2 timer left running would block every later one.
        if (endTiming) chargeBake(now, endTiming())
      }
    } catch (error) {
      pending = false
      bakeFailed(current, error)
      return
    }
    pending = false
    due = nextBakeTime(now, due, maxBakesPerSecond)
    lastLiveBake = now
    bakeDone(current)
  }

  // Each pass reads the current atlas, so a new face size during a run
  // bakes the new atlas when the run comes round, not the released one.
  // A pass that waited goes round again, so the bake is of the source and
  // scene as they are once nothing is left to wait for, keyed afresh.
  const runStatic = async () => {
    do {
      staticAgain = false
      const current = bake
      if (!current || ended || stopped) return
      // A live prebuild left running when the session turned static reads the same baker.
      const { building } = current.baker
      if (building) {
        await building.catch(() => undefined)
        staticAgain = true
        continue
      }
      if (current.claim.covered) return
      // Turned live while this run waited: the draw slot bakes it now.
      if (settings.maxBakesPerSecond !== null) {
        pending = true
        requestFrame()
        return
      }
      const asked = requests
      try {
        await renderer.init()
        if (bake !== current || ended || stopped) {
          staticAgain = true
          continue
        }
        const { source, blurRadians } = settings
        context.callbacks().beforeBake?.()
        waitingForSource = !sourceIsDrawable(source)
        if (waitingForSource) return
        const key = current.baker.keyOf(source, blurRadians)
        if (!current.baker.ready(key)) {
          await current.baker.prebuild(source, blurRadians, key)
          staticAgain = true
          continue
        }
        // A newer claim may have covered this one while it waited: still pending, it bakes when uncovered.
        if (current.claim.covered) return
        pending = false
        current.baker.bake(source, blurRadians)
      } catch (error) {
        if (bake !== current || requests !== asked) {
          staticAgain = true
          continue
        }
        bakeFailed(current, error)
        return
      }
      current.baker.freeGenerator()
      bakeDone(current)
      // A live bake runs in the draw that shows it; this one ran outside any.
      requestFrame()
    } while (staticAgain)
  }

  const bakeStatic = () => {
    if (staticRun) {
      if (staticAgain && !warnedCoalesced && isDevelopmentRuntime()) {
        warnedCoalesced = true
        console.warn('[munari] useBakedEnvironment: markChanged() was called again before a one-time bake finished. A source that changes often belongs on `live`.')
      }
      staticAgain = true
      return
    }
    const run = runStatic().finally(() => {
      if (staticRun !== run) return
      staticRun = null
      // A request made after the run's last pass but before it settled.
      if (staticAgain) bakeStatic()
    })
    staticRun = run
    track(run)
  }

  const schedule = () => {
    if (ended || stopped) return
    if (settings.maxBakesPerSecond === null) bakeStatic()
    else wakeAt(due)
  }

  // The earliest the GPU budget lets the next live bake start; Infinity
  // while the first timed bake's GPU time has not arrived.
  const gpuStart = (): number => (unmeasured && lastGpuMs === null ? Infinity : gpuBudgetStart(gpuBudget))

  const chargeBake = (started: number, timed: Promise<number | null>) => {
    const timedBake = { started }
    unmeasured = timedBake
    const charged = lastGpuMs ?? 0
    gpuBudget = spendGpu(gpuBudget, started, charged)
    void timed.then((gpuMs) => {
      if (gpuMs !== null) {
        lastGpuMs = gpuMs
        gpuBudget = spendGpu(gpuBudget, performance.now(), gpuMs - charged)
      }
      if (unmeasured === timedBake) unmeasured = null
      const next = Math.max(due, gpuStart())
      if (pending && !ended && !stopped && next !== Infinity) wakeAt(next)
    })
  }

  const wakeAt = (time: number) => {
    const wait = time - performance.now()
    if (wait <= 0) {
      requestFrame()
      return
    }
    if (timer !== null) return
    timer = setTimeout(() => {
      timer = null
      if (!ended && !stopped && pending) requestFrame()
    }, wait)
  }

  const clearTimer = () => {
    if (timer === null) return
    clearTimeout(timer)
    timer = null
  }

  // ── atlases, claims and sources ──────────────────────────────────────

  const startBake = () => {
    const { source, faceSize } = settings
    const baker = createEnvironmentBaker(renderer, faceSize, source.kind === 'scene')
    const compiler = surfaceCompilerOf(renderer)
    const beforeAnyDraw = !(compiler?.drewObjects(scene) ?? false) && sourceIsDrawable(source)
    const next: Bake = {
      baker,
      baked: false,
      failed: false,
      claim: claimEnvironment(scene, {
        texture: baker.atlas.texture,
        beforeAnyDraw,
        onCoverChange: () => {
          if (bake === next && !next.claim.covered && pending) schedule()
        },
        free: () => baker.dispose(),
      }),
    }
    const previous = bake
    bake = next
    pending = true
    previous?.claim.release()
  }

  function settleRetired() {
    if (work.size > 0) return
    const released = retired.splice(0)
    const { onSourceReleased } = context.callbacks()
    for (const source of released) {
      if (!ended && sameSource(source, settings.source)) continue
      try {
        onSourceReleased?.(source)
      } catch (error) {
        report(error)
      }
    }
  }

  const retire = (source: EnvironmentSource) => {
    if (!retired.some((earlier) => sameSource(earlier, source))) retired.push(source)
    // A building prebuild or a static run settles it when it ends.
    settleRetired()
  }

  startBake()

  return {
    renderer,
    scene,
    get loaded() {
      return loaded
    },
    get ended() {
      return ended
    },
    configure(next) {
      const before = settings
      settings = next
      const newAtlas = next.faceSize !== before.faceSize || (next.source.kind === 'scene') !== (before.source.kind === 'scene')
      const sourceChanged = !sameSource(next.source, before.source)
      // A rate paces bakes and changes nothing a bake draws, so it moves the
      // next deadline without asking for a bake.
      const changed = sourceChanged || next.blurRadians !== before.blurRadians
      const rateChanged = next.maxBakesPerSecond !== before.maxBakesPerSecond
      if (rateChanged && next.maxBakesPerSecond !== null) due = lastLiveBake + 1000 / next.maxBakesPerSecond
      if (sourceChanged) {
        const current = retired.findIndex((source) => sameSource(source, next.source))
        if (current >= 0) retired.splice(current, 1)
      }
      if (newAtlas) startBake()
      else if (changed) pending = true
      if (newAtlas || changed) requests++
      if (rateChanged) clearTimer()
      if (next.maxBakesPerSecond === null && before.maxBakesPerSecond !== null) bake?.baker.freeGenerator()
      listen()
      if (newAtlas || changed || (rateChanged && pending)) schedule()
      if (sourceChanged) retire(before.source)
    },
    attach(next) {
      if (host === next) return
      stopListening?.()
      stopListening = null
      stopLossWatch?.()
      host = next
      // On loss SurfaceCanvas mounts a new renderer, and this one never
      // draws again: three has no restore path on either backend. Only a
      // loss after attaching is this renderer's: a replacement canvas
      // attaches while the host still reports its predecessor's loss, and
      // sets its runtime before clearing it.
      let lost = next.rendererLost()
      const watch = () => {
        const now = next.rendererLost()
        if (now && !lost) {
          stopped = true
          clearTimer()
        }
        lost = now
      }
      stopLossWatch = next.subscribeRuntime(watch)
      listen()
      schedule()
    },
    markChanged() {
      if (ended) return
      pending = true
      requests++
      schedule()
    },
    endSoon() {
      if (endQueued || ended) return
      endQueued = true
      queueMicrotask(() => {
        if (endQueued) end()
      })
    },
    keep() {
      endQueued = false
    },
    end,
  }

  function end() {
    if (ended) return
    ended = true
    endQueued = false
    clearTimer()
    stopListening?.()
    stopListening = null
    stopLossWatch?.()
    stopLossWatch = null
    host = null
    bake?.claim.release()
    retire(settings.source)
    gpuTimer?.dispose()
  }
}

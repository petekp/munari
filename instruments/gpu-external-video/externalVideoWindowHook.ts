// External video probe window hook — the `window.__extVideoProbe` commands
// `run.mjs` drives.
import { requestGpuFrame } from '@petepetrash/munari/gpu'
import type { VideoCropUniforms } from './externalVideoManifests'
import { runScheduledReflectionPass, syncCopyReferenceTexture, waitForVideoReady } from './externalVideoPasses'
import { counters, filmUrl, probeState } from './externalVideoState'

interface PassTimer {
  paused: boolean
  pending: number
  untimed: number
  onSample: ((ms: number | null) => void) | null
}

function getPassTimer(): PassTimer | null {
  // SAFETY: instruments/gpu-external-video/run.mjs installs window.passTimer before navigation.
  return (window as { passTimer?: PassTimer }).passTimer ?? null
}

export function installProbeHook(
  vA: HTMLVideoElement,
  vB: HTMLVideoElement,
  setRightMode: (mode: 'coexist' | 'reflection') => void,
) {
  Object.assign(window, {
    __extVideoProbe: {
      getStats() {
        const r = probeState.renderer
        return {
          ready: Boolean(r),
          isFallbackAdapter: r?.isFallbackAdapter ?? null,
          validationErrors: r ? [...r.validationErrors] : [],
          counters: { ...counters },
        }
      },
      resetCounters() {
        counters.videoCopyCalls = 0
        counters.domCopyCalls = 0
        counters.externalImportCalls = 0
        counters.reflectionPassSubmits = 0
        counters.reflectionImportCalls = 0
      },
      async playA() {
        const t0 = performance.now()
        const baseImports = counters.externalImportCalls
        probeState.activeSource = 'A'
        await waitForVideoReady(vA)
        await vA.play()
        requestGpuFrame('ext-video')
        while (counters.externalImportCalls === baseImports && performance.now() - t0 < 2000) {
          await new Promise((r) => requestAnimationFrame(r))
        }
        return Number((performance.now() - t0).toFixed(2))
      },
      async sampleGpuPassMs(durationMs = 350) {
        const samples: number[] = []
        const pt = getPassTimer()
        const untimedBefore = pt?.untimed ?? 0
        if (pt) {
          pt.paused = false
          pt.onSample = (ms) => {
            if (ms !== null && Number.isFinite(ms)) samples.push(ms)
          }
        }
        const start = performance.now()
        while (performance.now() - start < durationMs) {
          await new Promise((r) => requestAnimationFrame(r))
        }
        let untimed = 0
        if (pt) {
          pt.onSample = null
          pt.paused = true
          const drainEnd = performance.now() + 500
          while (pt.pending > 0 && performance.now() < drainEnd) {
            await new Promise((r) => requestAnimationFrame(r))
          }
          if (pt.pending > 0) throw new Error(`passTimer stayed pending with ${pt.pending} submission(s)`)
          untimed = pt.untimed - untimedBefore
          pt.paused = false
        }
        if (samples.length === 0) return { count: 0, medianMs: null, untimed }
        samples.sort((a, b) => a - b)
        const mid = samples[Math.floor(samples.length / 2)]
        return {
          count: samples.length,
          medianMs: mid === undefined ? null : Number(mid.toFixed(3)),
          untimed,
        }
      },
      async measureLoopAndSeek() {
        await waitForVideoReady(vA)
        const nearEnd = Math.max(0, (vA.duration || 4) - 0.3)
        vA.currentTime = nearEnd
        await new Promise<void>((resolve) => vA.addEventListener('seeked', () => resolve(), { once: true }))
        await vA.play()
        let prevTime = vA.currentTime
        let maxTimeBeforeWrap = prevTime
        let minTimeAfterWrap = prevTime
        let sawLoopWrap = false
        let loopFrames = 0
        let loopUnreadyFrames = 0
        const loopStart = performance.now()
        while (performance.now() - loopStart < 850) {
          await new Promise((r) => requestAnimationFrame(r))
          loopFrames += 1
          if (vA.readyState < 2 || vA.videoWidth <= 0) loopUnreadyFrames += 1
          const t = vA.currentTime
          if (!sawLoopWrap && t + 0.5 < prevTime) {
            sawLoopWrap = true
            maxTimeBeforeWrap = prevTime
            minTimeAfterWrap = t
          }
          prevTime = t
        }
        // Measure seek while playing.
        let seekFrames = 0
        let seekUnreadyFrames = 0
        let seekDone = false
        vA.addEventListener('seeked', () => { seekDone = true }, { once: true })
        vA.currentTime = 0.4
        const seekStart = performance.now()
        while ((!seekDone || vA.readyState < 2) && performance.now() - seekStart < 1000) {
          await new Promise((r) => requestAnimationFrame(r))
          seekFrames += 1
          if (vA.readyState < 2 || vA.videoWidth <= 0) seekUnreadyFrames += 1
        }
        vA.pause()
        return {
          loopFrames,
          loopUnreadyFrames,
          sawLoopWrap,
          maxTimeBeforeWrap: Number(maxTimeBeforeWrap.toFixed(2)),
          minTimeAfterWrap: Number(minTimeAfterWrap.toFixed(2)),
          seekFrames,
          seekUnreadyFrames,
        }
      },
      async pausePairAt(timeSec: number) {
        probeState.activeSource = 'A'
        await waitForVideoReady(vA, timeSec)
        syncCopyReferenceTexture()
        requestGpuFrame('ext-video')
      },
      async setSourceMode(mode: 'A' | 'B' | 'null' | 'unready', seekSec?: number) {
        probeState.activeSource = mode
        if (mode === 'A') await waitForVideoReady(vA, seekSec)
        else if (mode === 'B') await waitForVideoReady(vB, seekSec)
        requestGpuFrame('ext-video')
      },
      clearVideoSrc() {
        vA.pause()
        vA.removeAttribute('src')
        vA.load()
        probeState.activeSource = 'A'
        requestGpuFrame('ext-video')
      },
      async reloadVideoSrc(timeSec: number) {
        probeState.activeSource = 'A'
        vA.src = `${filmUrl}${filmUrl.includes('?') ? '&' : '?'}reload=1`
        await waitForVideoReady(vA, timeSec)
        syncCopyReferenceTexture()
        requestGpuFrame('ext-video')
      },
      setCrop(rect: VideoCropUniforms, flipY = false) {
        probeState.crop = rect
        probeState.forceFlipY = flipY
        requestGpuFrame('ext-video')
      },
      async showReflectionPass() {
        setRightMode('reflection')
        return await runScheduledReflectionPass()
      },
    },
  })
}

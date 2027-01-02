// @vitest-environment happy-dom

// Demand scheduler protocol explorer — exercises real `<SurfaceCanvas frameloop="demand" />`,
// `host`, and `createGpuRenderer` under controlled `requestAnimationFrame` and deferred
// `onSubmittedWorkDone` schedules, matching `instruments/formal/demand-scheduler/DemandScheduler.tla`.

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_FRAMES_IN_FLIGHT } from '@munari/core'
import { SurfaceCanvas } from './SurfaceCanvas'
import { getOrCreateGpuHost, hostInternals } from './host'
import { asGpu } from './gpuTestDoubles'
import type { GpuRenderer } from './webgpu'

interface DeferredCompletion {
  resolve: () => void
}

interface ControlledGeneration {
  readonly pendingCompletions: DeferredCompletion[]
  submits: number
  maxObservedInFlight: number
  completeOne: () => Promise<boolean>
  resetMax: () => void
  triggerLost: (reason?: string) => void
}

function makeControlledDevice(gen: ControlledGeneration) {
  let deviceLost: ((info: GPUDeviceLostInfo) => void) | null = null
  const device = asGpu<GPUDevice>({
    limits: asGpu<GPUSupportedLimits>({ minUniformBufferOffsetAlignment: 256 }),
    addEventListener: () => {},
    lost: new Promise<GPUDeviceLostInfo>((resolve) => {
      deviceLost = resolve
    }),
    pushErrorScope: () => {},
    popErrorScope: async () => null,
    createBindGroupLayout: () => asGpu<GPUBindGroupLayout>({}),
    createBindGroup: () => asGpu<GPUBindGroup>({}),
    createSampler: () => asGpu<GPUSampler>({}),
    createTexture: () =>
      asGpu<GPUTexture>({ width: 320, height: 240, createView: () => asGpu<GPUTextureView>({}), destroy: () => {} }),
    createBuffer: ({ size }: GPUBufferDescriptor) => asGpu<GPUBuffer>({ size, destroy: () => {} }),
    createShaderModule: () => asGpu<GPUShaderModule>({}),
    createPipelineLayout: () => asGpu<GPUPipelineLayout>({}),
    createRenderPipelineAsync: async () => asGpu<GPURenderPipeline>({}),
    createCommandEncoder: () =>
      asGpu<GPUCommandEncoder>({
        beginRenderPass: () =>
          asGpu<GPURenderPassEncoder>({
            setPipeline: () => {},
            setBindGroup: () => {},
            setIndexBuffer: () => {},
            setVertexBuffer: () => {},
            setViewport: () => {},
            setScissorRect: () => {},
            draw: () => {},
            drawIndexed: () => {},
            end: () => {},
          }),
        finish: () => asGpu<GPUCommandBuffer>({}),
      }),
    queue: asGpu<GPUQueue>({
      writeBuffer: () => {},
      copyExternalImageToTexture: () => {},
      submit: () => {
        gen.submits += 1
        gen.maxObservedInFlight = Math.max(gen.maxObservedInFlight, gen.pendingCompletions.length + 1)
      },
      onSubmittedWorkDone: () =>
        new Promise<void>((resolve) => {
          gen.pendingCompletions.push({ resolve })
        }),
    }),
    destroy: () => {},
  })
  gen.triggerLost = (reason = 'synthetic loss') => {
    deviceLost?.(asGpu<GPUDeviceLostInfo>({ reason: 'unknown', message: reason }))
  }
  return device
}

function installControlledGpu() {
  class FakeGpuCanvasContext {
    configure = vi.fn()
    getCurrentTexture = () =>
      asGpu<GPUTexture>({ width: 320, height: 240, createView: () => asGpu<GPUTextureView>({}) })
  }
  const generations: ControlledGeneration[] = []

  const adapter = asGpu<GPUAdapter>({
    info: asGpu<GPUAdapterInfo>({ isFallbackAdapter: false }),
    features: asGpu<GPUSupportedFeatures>({ has: () => false }),
    limits: asGpu<GPUSupportedLimits>({ maxTextureDimension2D: 8192 }),
    requestDevice: async () => {
      const pendingCompletions: DeferredCompletion[] = []
      const gen: ControlledGeneration = {
        pendingCompletions,
        submits: 0,
        maxObservedInFlight: 0,
        completeOne: async () => {
          const next = pendingCompletions.shift()
          if (!next) return false
          next.resolve()
          await Promise.resolve()
          await Promise.resolve()
          return true
        },
        resetMax() {
          gen.maxObservedInFlight = pendingCompletions.length
        },
        triggerLost: () => {},
      }
      generations.push(gen)
      return makeControlledDevice(gen)
    },
  })

  vi.stubGlobal('GPUCanvasContext', FakeGpuCanvasContext)
  vi.stubGlobal('navigator', {
    gpu: { requestAdapter: async () => adapter, getPreferredCanvasFormat: () => 'bgra8unorm' as const },
  })
  const origGetContext = HTMLCanvasElement.prototype.getContext
  // SAFETY: FakeGpuCanvasContext replaces only the 'webgpu' canvas context in happy-dom.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement, kind: string) {
    if (kind === 'webgpu') return asGpu<RenderingContext>(new FakeGpuCanvasContext())
    // SAFETY: delegates non-webgpu context requests to the original prototype method.
    return origGetContext.call(this, kind as '2d')
  })

  return {
    generations,
    get pendingCompletions() { return generations[0]?.pendingCompletions ?? [] },
    completeOne: () => generations[0]?.completeOne() ?? Promise.resolve(false),
    get submits() { return generations[0]?.submits ?? 0 },
    get maxObservedInFlight() { return generations[0]?.maxObservedInFlight ?? 0 },
    resetMax() { generations[0]?.resetMax() },
    triggerLost: (reason?: string) => generations[0]?.triggerLost(reason),
  }
}

function installControlledRaf(onTick?: (now: number) => void) {
  let nextId = 1
  let now = 16
  const entries = new Map<number, FrameRequestCallback>()
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = nextId++
    entries.set(id, cb)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    entries.delete(id)
  })
  return {
    get size() { return entries.size },
    get schedulerSize() {
      let count = 0
      for (const cb of entries.values()) if (cb.name === 'drawWithinLimit') count += 1
      return count
    },
    tickFrame() {
      if (entries.size === 0) return false
      const batch = [...entries.entries()]
      entries.clear()
      now += 16
      onTick?.(now)
      for (const [, cb] of batch) cb(now)
      return true
    },
    drain(maxSteps = 20) {
      let ran = 0
      while (entries.size > 0 && ran < maxSteps) {
        this.tickFrame()
        ran += 1
      }
      return ran
    },
    get now() { return now },
  }
}

const roots: Root[] = []
let timelineNow = 0

async function mountDemandCanvas(id: string) {
  const gpu = installControlledGpu()
  const raf = installControlledRaf((now) => {
    timelineNow = now
  })
  const ready: GpuRenderer[] = []
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  flushSync(() => {
    root.render(createElement(SurfaceCanvas, { id, frameloop: 'demand', onReady: (r) => ready.push(r) }))
  })
  await vi.waitFor(() => expect(ready).toHaveLength(1))
  const host = getOrCreateGpuHost(id)
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('missing host internals')
  return { gpu, raf, renderer: ready[0]!, host, internal, root }
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  timelineNow = 0
  if (document.timeline) {
    vi.spyOn(document.timeline, 'currentTime', 'get').mockImplementation(() => timelineNow)
  }
})

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop()
    flushSync(() => root?.unmount())
  }
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe('demand scheduler protocol explorer', () => {
  it('bounds ordinary rAF draws to MAX_FRAMES_IN_FLIGHT = 2 and resumes on GPU completion without losing wakes', async () => {
    const { gpu, raf, renderer, host, internal } = await mountDemandCanvas('proto-ordinary')
    void internal
    // Settle initial mount frame
    timelineNow = 16
    raf.drain()
    while (gpu.pendingCompletions.length > 0) await gpu.completeOne()
    expect(raf.size).toBe(0)
    gpu.resetMax()

    // Submit 2 frames without completing them
    host.invalidate()
    raf.tickFrame()
    expect(renderer.framesInFlight()).toBe(1)
    host.invalidate()
    raf.tickFrame()
    expect(renderer.framesInFlight()).toBe(MAX_FRAMES_IN_FLIGHT)

    // 3rd ordinary invalidation waits on onFrameComplete instead of submitting frame 3
    const rendersAtCap = host.renderCount
    host.invalidate()
    raf.tickFrame()
    expect(renderer.framesInFlight()).toBe(MAX_FRAMES_IN_FLIGHT)
    expect(host.renderCount).toBe(rendersAtCap)
    expect(raf.size).toBe(0)

    // Completing 1st GPU frame wakes the scheduler and submits frame 3
    await gpu.completeOne()
    expect(raf.size).toBe(1)
    raf.tickFrame()
    expect(host.renderCount).toBe(rendersAtCap + 1)
    expect(gpu.maxObservedInFlight).toBe(MAX_FRAMES_IN_FLIGHT)

    while (gpu.pendingCompletions.length > 0) await gpu.completeOne()
    raf.drain()
    expect(raf.size).toBe(0)
    expect(renderer.framesInFlight()).toBe(0)
  })

  it('allows drawBeforePaint up to MAX_FRAMES_IN_FLIGHT + 1, cancels stale rAF, and falls back to schedule at cap 3', async () => {
    const { gpu, raf, renderer, host, internal } = await mountDemandCanvas('proto-before-paint')
    timelineNow = 16
    raf.drain()
    while (gpu.pendingCompletions.length > 0) await gpu.completeOne()

    // Fill to MAX_FRAMES_IN_FLIGHT = 2
    host.invalidate()
    raf.tickFrame()
    host.invalidate()
    raf.tickFrame()
    expect(renderer.framesInFlight()).toBe(2)

    // Pending ordinary rAF must be cancelled when drawBeforePaint renders frame 3
    host.invalidate()
    expect(raf.schedulerSize).toBe(1)
    const beforeCount = host.renderCount
    internal.drawBeforePaint()
    await Promise.resolve()
    expect(host.renderCount).toBe(beforeCount + 1)
    expect(renderer.framesInFlight()).toBe(MAX_FRAMES_IN_FLIGHT + 1)
    expect(raf.schedulerSize).toBe(0)

    // At framesInFlight = 3, drawBeforePaint MUST NOT submit a 4th frame; it falls back to schedule()
    internal.drawBeforePaint()
    await Promise.resolve()
    expect(renderer.framesInFlight()).toBe(MAX_FRAMES_IN_FLIGHT + 1)
    expect(host.renderCount).toBe(beforeCount + 1)
    expect(raf.schedulerSize).toBe(1)

    while (gpu.pendingCompletions.length > 0 || raf.size > 0) {
      while (gpu.pendingCompletions.length > 0) await gpu.completeOne()
      if (raf.size > 0) raf.drain()
    }
    expect(renderer.framesInFlight()).toBe(0)
    expect(raf.size).toBe(0)
  })

  it('never loses a wake or exceeds bounds across interleaved schedules', async () => {
    const schedules: readonly (readonly ('inv' | 'bp' | 'raf' | 'gpu')[])[] = [
      ['inv', 'raf', 'inv', 'raf', 'inv', 'raf', 'gpu', 'raf', 'gpu', 'gpu'],
      ['inv', 'inv', 'raf', 'bp', 'raf', 'gpu', 'bp', 'gpu', 'raf', 'gpu', 'gpu'],
      ['bp', 'bp', 'bp', 'bp', 'gpu', 'raf', 'gpu', 'raf', 'gpu', 'gpu'],
      ['inv', 'raf', 'inv', 'raf', 'bp', 'inv', 'gpu', 'gpu', 'raf', 'gpu'],
      ['inv', 'bp', 'gpu', 'inv', 'raf', 'inv', 'raf', 'bp', 'gpu', 'gpu', 'raf'],
    ]

    for (let s = 0; s < schedules.length; s++) {
      const { gpu, raf, renderer, host, internal, root } = await mountDemandCanvas(`proto-seq-${s}`)
      timelineNow = 16
      raf.drain()
      while (gpu.pendingCompletions.length > 0) await gpu.completeOne()

      let dirtySinceRender = false
      let lastRenders = host.renderCount
      for (const step of schedules[s]!) {
        if (step === 'inv') {
          dirtySinceRender = true
          host.invalidate()
        } else if (step === 'bp') {
          dirtySinceRender = true
          internal.drawBeforePaint()
          await Promise.resolve()
        } else if (step === 'raf') {
          timelineNow += 16
          raf.tickFrame()
        } else if (step === 'gpu') {
          await gpu.completeOne()
        }
        if (host.renderCount > lastRenders) {
          lastRenders = host.renderCount
          dirtySinceRender = false
        }
        expect(renderer.framesInFlight()).toBeLessThanOrEqual(MAX_FRAMES_IN_FLIGHT + 1)
      }

      // Drain remaining GPU work and rAF ticks: must serve any pending invalidation and quiesce
      for (let guard = 0; guard < 12; guard++) {
        if (gpu.pendingCompletions.length > 0) await gpu.completeOne()
        if (raf.size > 0) {
          timelineNow += 16
          raf.tickFrame()
        }
        if (host.renderCount > lastRenders) {
          lastRenders = host.renderCount
          dirtySinceRender = false
        }
      }
      expect(dirtySinceRender).toBe(false)
      expect(renderer.framesInFlight()).toBe(0)
      expect(raf.size).toBe(0)
      flushSync(() => root.unmount())
      roots.pop()
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
      vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
      if (document.timeline) {
        vi.spyOn(document.timeline, 'currentTime', 'get').mockImplementation(() => timelineNow)
      }
    }
  })

  it('drops post-dispose and post-loss completions and microtasks with zero extra draws', async () => {
    const { gpu, raf, host, internal, root } = await mountDemandCanvas('proto-dispose')
    timelineNow = 16
    raf.drain()
    host.invalidate()
    raf.tickFrame()
    host.invalidate()
    raf.tickFrame()
    host.invalidate()
    raf.tickFrame() // Waiting on GPU completion
    internal.drawBeforePaint() // Queued microtask

    const rendersBeforeDispose = host.renderCount
    flushSync(() => root.unmount())
    roots.pop()
    await Promise.resolve()
    while (gpu.pendingCompletions.length > 0) await gpu.completeOne()
    raf.drain()

    expect(host.renderCount).toBe(rendersBeforeDispose)
    expect(raf.size).toBe(0)
    expect(internal.reveals.size).toBe(0)
  })

  it('drops queued completions on device.lost, remounts a fresh generation, and isolates submits (#12)', async () => {
    const { gpu, raf, host, internal, renderer } = await mountDemandCanvas('proto-device-loss')
    const gen0 = gpu.generations[0]!
    timelineNow = 16
    raf.drain()
    host.invalidate()
    raf.tickFrame()
    host.invalidate()
    raf.tickFrame()
    host.invalidate()
    raf.tickFrame()
    const submitsBeforeLoss = gen0.submits
    // Queue drawBeforePaint BEFORE device.lost resolves (mirrors real loss racing a pending microtask).
    internal.drawBeforePaint()
    gen0.triggerLost('synthetic device loss')
    await vi.waitFor(() => expect(gpu.generations.length).toBe(2))
    const gen1 = gpu.generations[1]!
    const gen0SubmitsAfterLoss = gen0.submits
    expect(gen0SubmitsAfterLoss - submitsBeforeLoss).toBeLessThanOrEqual(1)
    expect(host.renderer).not.toBeNull()
    expect(host.renderer).not.toBe(renderer)
    while (gen0.pendingCompletions.length > 0) await gen0.completeOne()
    raf.drain()
    while (gen1.pendingCompletions.length > 0) await gen1.completeOne()
    expect(gen0.submits).toBe(gen0SubmitsAfterLoss)
    expect(gen1.submits).toBeGreaterThan(0)
    expect(host.workClaims()).toBe(0)
    expect(internal.reveals.size).toBe(0)
  })

  it('skips a queued GPU-completion wake if an earlier listener switches to manual mode (#5/#8)', async () => {
    const { gpu, raf, renderer, host, root } = await mountDemandCanvas('proto-cancel-in-listener')
    timelineNow = 16
    raf.drain()
    while (gpu.pendingCompletions.length > 0) await gpu.completeOne()
    renderer.onFrameComplete(() => {
      flushSync(() => {
        root.render(createElement(SurfaceCanvas, { id: 'proto-cancel-in-listener', frameloop: 'manual' }))
      })
    })
    host.invalidate()
    raf.tickFrame()
    host.invalidate()
    raf.tickFrame()
    const beforeCap = host.renderCount
    host.invalidate()
    raf.tickFrame()
    await gpu.completeOne()
    raf.drain()
    expect(host.renderCount).toBe(beforeCap)
    expect(raf.schedulerSize).toBe(0)
  })

  it('wakes the scheduler even when an earlier onFrameComplete listener throws (#5)', async () => {
    const { gpu, raf, renderer, host } = await mountDemandCanvas('proto-throwing-listener')
    timelineNow = 16
    raf.drain()
    while (gpu.pendingCompletions.length > 0) await gpu.completeOne()
    const reported: Error[] = []
    vi.stubGlobal('reportError', (err: Error) => reported.push(err))
    renderer.onFrameComplete(() => { throw new Error('listener boom') })
    host.invalidate()
    raf.tickFrame()
    host.invalidate()
    raf.tickFrame()
    const beforeCap = host.renderCount
    host.invalidate()
    raf.tickFrame()
    await gpu.completeOne()
    expect(reported).toHaveLength(1)
    expect(reported[0]?.message).toBe('listener boom')
    expect(raf.schedulerSize).toBe(1)
    raf.tickFrame()
    expect(host.renderCount).toBe(beforeCap + 1)
    while (gpu.pendingCompletions.length > 0) await gpu.completeOne()
  })

  it('cancels a queued drawBeforePaint microtask when switched synchronously to manual mode (#8)', async () => {
    const { gpu, raf, host, internal, root } = await mountDemandCanvas('proto-manual-switch')
    timelineNow = 16
    raf.drain()
    while (gpu.pendingCompletions.length > 0) await gpu.completeOne()
    const beforeSwitch = host.renderCount
    internal.drawBeforePaint()
    flushSync(() => {
      root.render(createElement(SurfaceCanvas, { id: 'proto-manual-switch', frameloop: 'manual' }))
    })
    await Promise.resolve()
    expect(host.renderCount).toBe(beforeSwitch)
  })

  it('fails quiescence and liveness assertions on deliberate leaked-claim and dropped-wake faults (#12)', async () => {
    const { gpu, raf, renderer, host } = await mountDemandCanvas('proto-faults')
    timelineNow = 16
    raf.drain()
    while (gpu.pendingCompletions.length > 0) await gpu.completeOne()

    // Fault 1: leaked work claim prevents quiescence even as GPU frames keep completing
    const release = host.claimWork()
    const checkQuiescent = async () => {
      for (let i = 0; i < 4; i++) {
        while (gpu.pendingCompletions.length > 0) await gpu.completeOne()
        raf.tickFrame()
      }
      if (raf.schedulerSize > 0) throw new Error('scheduler did not quiesce')
    }
    await expect(checkQuiescent()).rejects.toThrow(/did not quiesce/)
    release()
    for (let i = 0; i < 6; i++) {
      while (gpu.pendingCompletions.length > 0) await gpu.completeOne()
      if (raf.size > 0) raf.tickFrame()
    }
    expect(raf.schedulerSize).toBe(0)

    // Fault 2: dropping the wake callback after a real GPU completion stalls the pending invalidation
    const origWait = renderer.onFrameComplete
    renderer.onFrameComplete = () => () => {}
    host.invalidate()
    raf.tickFrame()
    host.invalidate()
    raf.tickFrame()
    const beforeCap = host.renderCount
    host.invalidate()
    raf.tickFrame()
    await gpu.completeOne()
    raf.tickFrame()
    renderer.onFrameComplete = origWait
    const checkServed = () => {
      if (host.renderCount === beforeCap) throw new Error('invalidation lost wake after GPU completion')
    }
    expect(checkServed).toThrow(/lost wake after GPU completion/)
  })
})

// @vitest-environment happy-dom
//
// Cost-aware structural budgets for `/gpu` using `stubRenderer().ops`.
//
// Exercises real `gpuEngine`, real `createGpuSurfaceTexture`, real manifest
// material pipelines, and a real `<SurfaceCanvas frameloop="demand" />` against
// the checking device double so assertions verify actual GPU-facing work
// rather than test-double arithmetic. Deliberate faults run through the exact
// same scenarios and must trip the same budget assertions.

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCaptureEngine, type CaptureEngine, type DomPaintReceipt, type DomTextureSource } from '@munari/core'
import { useGpuDomTexture } from './dynamicTextures'
import * as realGpuEngine from './gpuEngine'
import { tickSurfaces } from './gpuEngine'
import { beginGpuFrame, endGpuFrame } from './gpuRetire'
import { asGpu, makeTestManifest, stubRenderer } from './gpuTestDoubles'
import { getOrCreateGpuHost, hostInternals, type SurfaceFrame } from './host'
import { loadPlaneNormals } from './planeAttributes'
import { Surface } from './Surface'
import { SurfaceCanvas } from './SurfaceCanvas'
import { roots, sizeViewport } from './surfaceLandingTestHost'
import { createGpuSurfaceTexture, type GpuRenderer } from './webgpu'
import { drawBindings } from './webgpuDraws'

function makeFrame(viewport: SurfaceFrame['viewport'], elapsedMs: number): SurfaceFrame {
  return {
    dtMs: 8.33,
    elapsedMs,
    nowMs: elapsedMs,
    viewport,
    items: [],
    surfaceDrawOrder: new Set(),
    drewColor: new Set(),
    runsOnFrame: false,
    showsCamera: false,
    usesKeyLight: false,
  }
}

function makeFakeSource(sourceId: number, width: number, height: number) {
  const host = document.createElement('div')
  const element = document.createElement('div')
  host.append(element)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  let paintCount = 1
  const listeners = new Set<(receipt: DomPaintReceipt) => void>()
  let receipt: DomPaintReceipt = {
    frame: { sourceId, generation: 1 },
    paintedSize: [width, height],
    anchors: { status: 'measured', boxes: {} },
    storeSize: [width, height],
    boxStore: [width, height],
    changesDuringPaint: 0,
    readAt: null,
    read: 1,
  }
  const source: DomTextureSource = {
    sourceId,
    canvas,
    host,
    element,
    drawTrailsPaint: true,
    drawsBrowserPaint: true,
    setHostPainted() {},
    repaint() {},
    setLive() {},
    hearInput: () => () => {},
    swapContent: (swap) => { swap(); return false },
    scale: () => 1,
    rasterScale: () => [1, 1],
    size: () => [width, height],
    boxStore: () => [width, height],
    paintPlacement: () => ({ origin: [0, 0], pitch: [1, 1], footprint: [1, 1] }),
    paintedSize: () => [width, height],
    currentPaint: () => receipt,
    nextRead: () => paintCount + 1,
    subscribePaint: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    subscribeRecut: () => () => {},
    setScale() {},
    setRasterScale() {},
    setSize: () => false,
    setPad: () => false,
    resettle() {},
    painted: () => true,
    paintCount: () => paintCount,
    dispose() { listeners.clear() },
  }
  return {
    source,
    publish() {
      paintCount += 1
      receipt = { ...receipt, frame: { sourceId, generation: paintCount }, read: paintCount }
      for (const listener of [...listeners]) listener(receipt)
    },
  }
}

function makeEngineDouble() {
  const created: ReturnType<typeof makeFakeSource>[] = []
  let nextId = 1
  const engine: CaptureEngine = {
    name: 'html-in-canvas',
    native: true,
    honorsSurfaceLive: true,
    available: () => true,
    refusal: 'unavailable',
    createSource: (_content, width, height) => {
      const handle = makeFakeSource(nextId++, width, height)
      created.push(handle)
      return handle.source
    },
  }
  return { engine, created }
}

function completeFrame(frame: SurfaceFrame) {
  for (const item of frame.items) {
    item.onPassComplete?.({ colorWritten: item.colorWrite, triangles: 2 })
  }
}

function mountWarmPair(canvasId: string, matName: string) {
  const capture = makeEngineDouble()
  setCaptureEngine(capture.engine)
  const host = getOrCreateGpuHost(canvasId)
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('The host has no internals')
  const stub = stubRenderer()
  host.renderer = stub.renderer
  host.canvas = document.createElement('canvas')
  sizeViewport(host)
  internal.setEngine(realGpuEngine)

  let siblingX = 0
  let activeManifest = makeTestManifest(matName)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  const renderTree = () => {
    flushSync(() => {
      root.render(
        createElement(
          'div',
          null,
          createElement(Surface<{ readonly v: number }>, { canvasId, inScene: true, size: [120, 80], material: activeManifest }, createElement('div', null, 'still')),
          createElement(
            Surface<{ readonly v: number }>,
            {
              canvasId,
              inScene: true,
              size: [120, 80],
              material: activeManifest,
              onFrame: (ctx) => {
                ctx.setPose({ ...ctx.basePose, x: siblingX })
                return false
              },
            },
            createElement('div', null, 'mover'),
          ),
        ),
      )
    })
  }
  renderTree()
  return {
    host,
    internal,
    stub,
    capture,
    setSiblingX: (x: number) => { siblingX = x },
    swapManifest: (nextName: string) => {
      activeManifest = makeTestManifest(nextName)
      renderTree()
    },
  }
}

function assertWarmZero(ops: ReturnType<typeof stubRenderer>['ops']) {
  expect(ops.copies).toBe(0)
  expect(ops.textureWrites).toBe(0)
  expect(ops.textureAllocations).toBe(0)
  expect(ops.bufferAllocations).toBe(0)
  expect(ops.otherBufferWrites).toBe(0)
  expect(ops.mipCalls).toBe(0)
  expect(ops.pipelineCreations).toBe(0)
  expect(ops.pipelineCacheMisses).toBe(0)
  expect(ops.bindGroupCreations).toBe(0)
}

function installCanvasGpu(stub: ReturnType<typeof stubRenderer>) {
  const { device } = stub.renderer
  Object.assign(device, {
    lost: new Promise<GPUDeviceLostInfo>(() => {}),
    addEventListener() {},
    pushErrorScope() {},
    popErrorScope: async () => null,
    destroy() {},
  })
  const queue = device.queue
  queue.onSubmittedWorkDone = async () => {}
  class FakeGpuCanvasContext {
    configure() {}
    getCurrentTexture() { return device.createTexture({ size: [800, 600], format: 'bgra8unorm', usage: 0 }) }
  }
  const adapter = asGpu<GPUAdapter>({
    info: asGpu<GPUAdapterInfo>({ isFallbackAdapter: false }),
    features: asGpu<GPUSupportedFeatures>({ has: () => false }),
    limits: asGpu<GPUSupportedLimits>({ maxTextureDimension2D: 8192 }),
    requestDevice: async () => device,
  })
  vi.stubGlobal('GPUCanvasContext', FakeGpuCanvasContext)
  vi.stubGlobal('navigator', {
    gpu: { requestAdapter: async () => adapter, getPreferredCanvasFormat: () => 'bgra8unorm' as const },
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => asGpu<RenderingContext>(new FakeGpuCanvasContext()))
}

describe('gpu structural operation budgets', () => {
  let timelineNow = 0

  beforeEach(async () => {
    timelineNow = 0
    Object.defineProperty(document, 'getAnimations', { configurable: true, value: () => [] })
    await loadPlaneNormals()
    vi.spyOn(document, 'timeline', 'get').mockImplementation(() => asGpu<DocumentTimeline>({ currentTime: timelineNow }))
  })

  afterEach(() => {
    for (const root of roots.splice(0)) flushSync(() => root.unmount())
    setCaptureEngine(null)
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    Reflect.deleteProperty(document, 'getAnimations')
    document.body.replaceChildren()
  })

  it('uses real cold work, then zero uploads, allocations, pipelines, or bind groups when a sibling moves', async () => {
    const pair = mountWarmPair('budget-real-warm', 'warm-mat')
    const surfaces = [...pair.internal.surfaces.values()]
    expect(surfaces).toHaveLength(2)

    await vi.waitFor(() => expect(pair.stub.ops.pipelineCreations).toBeGreaterThan(0))
    for (let i = 0; i < 6; i++) await Promise.resolve()
    const f1 = makeFrame(pair.host.viewport, 8)
    tickSurfaces(f1, surfaces)
    expect(pair.stub.ops.copies).toBeGreaterThan(0)
    expect(pair.stub.ops.textureAllocations).toBeGreaterThan(0)
    expect(pair.stub.ops.bindGroupCreations).toBeGreaterThan(0)
    completeFrame(f1)

    // Drain trailing paint uploads and settle crossing into 'gl'.
    const f2 = makeFrame(pair.host.viewport, 16)
    tickSurfaces(f2, surfaces)
    completeFrame(f2)
    const f3 = makeFrame(pair.host.viewport, 600)
    tickSurfaces(f3, surfaces)
    expect(f3.items).toHaveLength(2)
    for (const item of f3.items) expect(drawBindings(item)).not.toBeNull()
    completeFrame(f3)

    const beforeX = surfaces[1]?.worldMat()[12] ?? 0
    pair.stub.resetOps()
    pair.setSiblingX(48)
    const warmFrame = makeFrame(pair.host.viewport, 616)
    tickSurfaces(warmFrame, surfaces)
    expect(warmFrame.items).toHaveLength(2)
    for (const item of warmFrame.items) expect(drawBindings(item)).not.toBeNull()
    expect(surfaces[1]?.worldMat()[12]).not.toBe(beforeX)
    assertWarmZero(pair.stub.ops)
  })

  it('trips the warm budget on a planted extra paint or material swap in the same scenario', async () => {
    const pair = mountWarmPair('budget-fault-warm', 'fault-mat-a')
    const surfaces = [...pair.internal.surfaces.values()]
    await vi.waitFor(() => expect(pair.stub.ops.pipelineCreations).toBeGreaterThan(0))
    for (const at of [8, 16, 600]) {
      const f = makeFrame(pair.host.viewport, at)
      tickSurfaces(f, surfaces)
      completeFrame(f)
    }

    pair.stub.resetOps()
    pair.capture.created[0]?.publish()
    tickSurfaces(makeFrame(pair.host.viewport, 616), surfaces)
    expect(() => assertWarmZero(pair.stub.ops)).toThrow(/to be \+0/)
    expect(pair.stub.ops.copies).toBe(1)

    pair.stub.resetOps()
    pair.swapManifest('fault-mat-b')
    await vi.waitFor(() => expect(pair.stub.ops.pipelineCreations).toBeGreaterThan(0))
    expect(() => assertWarmZero(pair.stub.ops)).toThrow(/to be \+0/)
  })

  it('goes idle with zero submits on a real demand SurfaceCanvas and catches a leaked work claim', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    const stub = stubRenderer()
    installCanvasGpu(stub)
    const rafQueue: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb)
      return rafQueue.length
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const ready: GpuRenderer[] = []
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    flushSync(() => {
      root.render(createElement(SurfaceCanvas, { id: 'budget-demand-idle', frameloop: 'demand', onReady: (r) => ready.push(r) }))
    })

    await vi.waitFor(() => expect(ready).toHaveLength(1))
    const host = getOrCreateGpuHost('budget-demand-idle')
    for (let i = 0; i < 6 && rafQueue.length > 0; i++) {
      timelineNow = 16 * (i + 1)
      const batch = rafQueue.splice(0)
      for (const cb of batch) cb(timelineNow)
    }
    expect(host.renderCount).toBeGreaterThan(0)
    expect(host.workClaims()).toBe(0)
    expect(rafQueue).toHaveLength(0)

    const settledRenders = host.renderCount
    stub.resetOps()
    // Advance one more idle check: nothing should schedule or submit.
    timelineNow += 16
    const idleBatch = rafQueue.splice(0)
    for (const cb of idleBatch) cb(timelineNow)
    expect(stub.ops.submits).toBe(0)
    expect(host.renderCount).toBe(settledRenders)

    // Deliberate fault: a leaked work claim must keep scheduling and submitting.
    const releaseLeak = host.claimWork()
    expect(rafQueue.length).toBeGreaterThan(0)
    timelineNow += 16
    const leakedBatch = rafQueue.splice(0)
    for (const cb of leakedBatch) cb(timelineNow)
    expect(host.renderCount).toBe(settledRenders + 1)
    expect(stub.ops.submits).toBeGreaterThan(0)
    releaseLeak()
  })

  it('orders copyExternalImageToTexture before generateMipmaps and skips mips when disabled', () => {
    const stub = stubRenderer()
    const order: string[] = []
    const origCopy = stub.renderer.device.queue.copyExternalImageToTexture
    const origMip = stub.renderer.generateMipmaps
    stub.renderer.device.queue.copyExternalImageToTexture = (
      source: GPUCopyExternalImageSourceInfo,
      destination: GPUCopyExternalImageDestInfo,
      size: GPUExtent3D | Iterable<number>,
    ) => {
      order.push('copy')
      // SAFETY: syncUpload passes a [w, h] tuple matching GPUExtent3D.
      origCopy(source, destination, size as GPUExtent3D)
    }
    stub.renderer.generateMipmaps = (tex, mipCount) => {
      order.push(`mips:${mipCount}`)
      origMip(tex, mipCount)
    }

    const { source, publish } = makeFakeSource(1, 64, 64)
    const paint1 = source.currentPaint()
    if (!paint1) throw new Error('missing initial receipt')
    const tex = createGpuSurfaceTexture(stub.renderer)

    tex.syncUpload(source, paint1, true)
    expect(order).toEqual(['copy', 'mips:7'])
    expect(stub.ops.copies).toBe(1)
    expect(stub.ops.mipCalls).toBe(1)

    stub.resetOps()
    order.length = 0
    publish()
    const paint2 = source.currentPaint()
    if (!paint2) throw new Error('missing second receipt')
    tex.syncUpload(source, paint2, false)
    expect(order).toEqual(['copy'])
    expect(stub.ops.copies).toBe(1)
    expect(stub.ops.mipCalls).toBe(0)
    tex.dispose()
  })

  it('shares one upload across two same-frame consumers, runs one trailing upload next frame, then zero', () => {
    const capture = makeEngineDouble()
    setCaptureEngine(capture.engine)
    const stub = stubRenderer()
    let getView!: (renderer: GpuRenderer) => GPUTextureView | null
    function Probe() {
      const dom = useGpuDomTexture({ size: [64, 64], mipmaps: false })
      getView = dom.getView
      return null
    }
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    flushSync(() => root.render(createElement(Probe)))

    // Frame 1: two consumers inside one GPU frame share one initial upload.
    stub.resetOps()
    beginGpuFrame(stub.renderer.device)
    const v1a = getView(stub.renderer)
    const v1b = getView(stub.renderer)
    expect(v1a).not.toBeNull()
    expect(v1b).toBe(v1a)
    expect(stub.ops.copies).toBe(1)
    endGpuFrame(stub.renderer.device)

    // Frame 2 (decision #60): two consumers share the single trailing upload.
    stub.resetOps()
    beginGpuFrame(stub.renderer.device)
    expect(getView(stub.renderer)).not.toBeNull()
    expect(getView(stub.renderer)).not.toBeNull()
    expect(stub.ops.copies).toBe(1)
    endGpuFrame(stub.renderer.device)

    // Frame 3: settled with zero uploads across both consumers.
    stub.resetOps()
    beginGpuFrame(stub.renderer.device)
    expect(getView(stub.renderer)).not.toBeNull()
    expect(getView(stub.renderer)).not.toBeNull()
    expect(stub.ops.copies).toBe(0)
    endGpuFrame(stub.renderer.device)
  })
})

// @vitest-environment happy-dom
//
// GPU resource-lifetime sanitizer self-check & bounded lifecycle explorer.
//
// Proves `stubRenderer()` catches use-after-destroy across immediate queue
// writes and encode-then-destroy-before-submit, then drives real `/gpu`
// `Surface`, `createPlaneGeometry`, `deformGpuGeometry`, `encodeDrawItem`,
// `host` frame lifecycle, and `freeAfterFrame` across mutation boundaries.

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { edgeLight } from './edgeLightEffect'
import { createGpuDataTexture } from './gpuDataTexture'
import { createFrameRing } from './frameUniforms'
import { createEdgeLightPageCuts } from './edgeLightPageCuts'
import { beginGpuFrame, endGpuFrame, flushGpuRetirements, retireGpuResource } from './gpuRetire'
import { asGpu, makeWatchedVideo, stubRenderer } from './gpuTestDoubles'
import { getOrCreateGpuHost, hostInternals, type SurfaceFrame } from './host'
import { loadPlaneNormals } from './planeAttributes'
import { Surface } from './Surface'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'
import { getShadowPool } from './surfaceShadowPool'
import { tickSurfaces } from './gpuEngine'
import { roots, sizeViewport } from './surfaceLandingTestHost'
import { createGpuSurfaceTexture, createPlaneGeometry, deformGpuGeometry, type GpuMaterial } from './webgpu'
import { admitDraws, encodeDrawItem } from './webgpuDraws'

const FRAME_MS = 16
let frameTime = 0

function makeLiveMaterial(device: GPUDevice, id: string): GpuMaterial {
  const uniformBuf = device.createBuffer({ size: 16, usage: 0 })
  const tex = device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: 0 })
  const view = tex.createView()
  const bg = device.createBindGroup({
    layout: asGpu<GPUBindGroupLayout>({}),
    entries: [
      { binding: 0, resource: { buffer: uniformBuf } },
      { binding: 1, resource: view },
    ],
  })
  const pipeline = asGpu<GPURenderPipeline>({ label: `pipe-${id}` })
  return asGpu<GpuMaterial>({
    ready: Promise.resolve(),
    isReady: () => true,
    isPending: () => false,
    usesDynamicFrameOffset: false,
    extraAttributes: [{ location: 15, stride: 16, source: 'plane' }],
    ensureBindGroup: () => bg,
    pipelineFor: () => pipeline,
    writeCustomUniforms() {},
    updateFrameUniforms() {},
    dispose() {
      uniformBuf.destroy()
      tex.destroy()
    },
  })
}

describe('GPU resource-lifetime checking substitute', () => {
  it('throws on queue.writeBuffer, copyExternalImageToTexture, and destroy-between-encode-and-submit', () => {
    const stub = stubRenderer()
    const { device } = stub.renderer

    const buf = device.createBuffer({ size: 64, usage: 0 })
    buf.destroy()
    expect(() => device.queue.writeBuffer(buf, 0, new ArrayBuffer(4))).toThrow(/destroyed buffer/)

    const tex = device.createTexture({ size: [4, 4], format: 'rgba8unorm', usage: 0 })
    tex.destroy()
    expect(() =>
      device.queue.copyExternalImageToTexture(
        { source: document.createElement('canvas') },
        { texture: tex },
        [4, 4],
      ),
    ).toThrow(/destroyed texture/)

    const vertexBuf = device.createBuffer({ size: 64, usage: 0 })
    const indexBuf = device.createBuffer({ size: 32, usage: 0 })
    const passTex = device.createTexture({ size: [4, 4], format: 'rgba8unorm', usage: 0 })
    const passView = passTex.createView()
    const bg = device.createBindGroup({
      layout: asGpu<GPUBindGroupLayout>({}),
      entries: [{ binding: 0, resource: passView }],
    })
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginRenderPass({ colorAttachments: [] })
    pass.setVertexBuffer(0, vertexBuf)
    pass.setIndexBuffer(indexBuf, 'uint32')
    pass.setBindGroup(0, bg)
    pass.drawIndexed(6)
    pass.end()
    const cmd = encoder.finish()

    // Destroy AFTER encode, BEFORE queue.submit.
    vertexBuf.destroy()
    expect(() => device.queue.submit([cmd])).toThrow(/queue\.submit.*destroyed buffer/)

    // Same check for a texture referenced through a bind group.
    const encoder2 = device.createCommandEncoder()
    const pass2 = encoder2.beginRenderPass({ colorAttachments: [] })
    pass2.setBindGroup(0, bg)
    pass2.end()
    const cmd2 = encoder2.finish()
    passTex.destroy()
    expect(() => device.queue.submit([cmd2])).toThrow(/queue\.submit.*destroyed texture/)

    indexBuf.destroy()
    expect(stub.resources.liveBuffers.size).toBe(0)
    expect(stub.resources.liveTextures.size).toBe(0)
  })
})

describe('GPU resource-lifetime bounded lifecycle explorer', () => {
  beforeEach(async () => {
    const fixture = makeCrossingTestCapture(vi.fn())
    fixture.capture.painted = true
    fixture.capture.paintCount = 1
    setCaptureEngine(fixture.engine)
    Object.defineProperty(document, 'getAnimations', { configurable: true, value: () => [] })
    await loadPlaneNormals()
    await edgeLight().kind.load.settled()
    vi.spyOn(document, 'timeline', 'get').mockImplementation(() => asGpu<DocumentTimeline>({ currentTime: frameTime }))
  })

  afterEach(() => {
    for (const root of roots.splice(0)) flushSync(() => root.unmount())
    setCaptureEngine(null)
    vi.restoreAllMocks()
    Reflect.deleteProperty(document, 'getAnimations')
    document.body.replaceChildren()
  })

  type Mutation = 'remove' | 'resize' | 'segments' | 'toggle-inScene' | 'swap-material'
  type Target = 'self' | 'sibling' | 'earlier-sibling'

  async function runLifecycle(opts: {
    canvasId: string
    mutation: Mutation
    target: Target
    abandonFrame: boolean
    loseRenderer: boolean
  }) {
    const host = getOrCreateGpuHost(opts.canvasId)
    const internal = hostInternals.get(host)
    if (!internal) throw new Error('The host has no internals')
    const stub = stubRenderer()
    const { renderer } = stub
    host.renderer = renderer
    host.canvas = document.createElement('canvas')
    sizeViewport(host)
    internal.setEngine({ ...makeCrossingTestEngine(), createPlaneGeometry, deformGpuGeometry })

    const matA = { create: () => makeLiveMaterial(renderer.device, 'A') }
    const matB = { create: () => makeLiveMaterial(renderer.device, 'B') }

    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)

    let frameIdx = 0
    let mutated = false
    interface SheetState {
      mounted: boolean
      height: number
      segments: readonly [number, number]
      inScene: boolean
      useAltMat: boolean
    }
    const makeSheet = (): SheetState => ({ mounted: true, height: 120, segments: [8, 8], inScene: true, useAltMat: false })
    const sheets = {
      a: makeSheet(),
      b: makeSheet(),
    }

    const applyMutation = () => {
      if (mutated) return
      mutated = true
      const victim = opts.target === 'sibling' ? sheets.b : sheets.a
      if (opts.mutation === 'remove') victim.mounted = false
      else if (opts.mutation === 'resize') victim.height = 156
      else if (opts.mutation === 'segments') victim.segments = [12, 10]
      else if (opts.mutation === 'toggle-inScene') victim.inScene = false
      else if (opts.mutation === 'swap-material') victim.useAltMat = true
      renderTree()
    }

    const renderTree = () => {
      const children = (['a', 'b'] as const)
        .filter(k => sheets[k].mounted)
        .map(k => {
          const s = sheets[k]
          const drivesMutation = opts.target === 'earlier-sibling' ? k === 'b' : k === 'a'
          return createElement(Surface, {
            key: k,
            canvasId: opts.canvasId,
            inScene: s.inScene,
            size: [200, s.height],
            segments: s.segments,
            materialFactory: s.useAltMat ? matB : matA,
            effects: [edgeLight()],
            onFrame: drivesMutation
              ? ({ deform }) => {
                  deform((x, y) => ({ x, y, z: (10 + frameIdx) * Math.sin(x / 40) }))
                  if (frameIdx === 2) applyMutation()
                }
              : undefined,
          }, createElement('div', null, `Sheet-${k}`))
        })
      flushSync(() => root.render(createElement('div', null, ...children)))
    }

    renderTree()
    await new Promise(resolve => setTimeout(resolve, 0))
    renderTree()
    await new Promise(resolve => setTimeout(resolve, 0))

    while (frameIdx < 4) {
      frameIdx += 1
      frameTime += FRAME_MS
      internal.beginRenderFrame(frameTime)
      const frame: SurfaceFrame = {
        dtMs: FRAME_MS,
        elapsedMs: frameIdx * FRAME_MS,
        nowMs: frameTime,
        viewport: host.viewport,
        items: [],
        surfaceDrawOrder: new Set(),
        drewColor: new Set(),
        runsOnFrame: false,
        showsCamera: false,
        usesKeyLight: false,
      }
      const surfaces = [...internal.surfaces.values()]
      tickSurfaces(frame, surfaces, surfaces.map(() => new DOMRect(20, 80, 200, 120)))

      const bindDraw = (item: (typeof frame.items)[number]) => {
        if (!item.view || item.geometry.indexCount < 3) return null
        const pipe = item.material.pipelineFor(item.colorWrite)
        if (!pipe) return null
        const bg = item.material.ensureBindGroup(item.view, item.sampler)
        if (!bg) return null
        return { pipe, bg, extras: item.material.extraBindGroups?.() }
      }
      const admission = admitDraws(frame.items, false, bindDraw, frameTime)
      const encoder = renderer.device.createCommandEncoder()
      const pass = encoder.beginRenderPass({ colorAttachments: [] })
      for (const item of frame.items) {
        if (!admission.draws(item)) continue
        const receipt = encodeDrawItem(pass, item, 0, null, bindDraw, false)
        if (receipt) item.onPassComplete?.(receipt)
      }
      pass.end()
      const cmd = encoder.finish()

      const abandonThisFrame = opts.abandonFrame && frameIdx === 2
      if (!abandonThisFrame) {
        internal.frameSubmitted()
        renderer.device.queue.submit([cmd])
      }
      if (opts.loseRenderer && frameIdx === 2) {
        for (const s of [...internal.surfaces.values()]) s.onRendererLost()
      }
      internal.endRenderFrame()
    }

    flushSync(() => root.unmount())
    host.renderer = null
    internal.setEngine(null)
    return {
      mutated,
      liveBuffers: stub.resources.liveBuffers.size,
      liveTextures: stub.resources.liveTextures.size,
    }
  }

  const mutations: readonly Mutation[] = ['remove', 'resize', 'segments', 'toggle-inScene', 'swap-material']
  const targets: readonly Target[] = ['self', 'sibling', 'earlier-sibling']

  for (const mutation of mutations) {
    for (const target of targets) {
      it(`keeps encoded resources live and leaks none on ${mutation} (${target})`, async () => {
        const res = await runLifecycle({
          canvasId: `lifetime-${mutation}-${target}`,
          mutation,
          target,
          abandonFrame: false,
          loseRenderer: false,
        })
        expect(res).toEqual({ mutated: true, liveBuffers: 0, liveTextures: 0 })
      })
    }
  }

  it('flushes deferred disposals cleanly on abandoned frames and renderer loss', async () => {
    for (const mutation of ['remove', 'resize', 'swap-material'] as const) {
      const abandoned = await runLifecycle({
        canvasId: `lifetime-abandon-${mutation}`,
        mutation,
        target: 'self',
        abandonFrame: true,
        loseRenderer: false,
      })
      expect(abandoned).toEqual({ mutated: true, liveBuffers: 0, liveTextures: 0 })

      const lost = await runLifecycle({
        canvasId: `lifetime-lost-${mutation}`,
        mutation,
        target: 'self',
        abandonFrame: false,
        loseRenderer: true,
      })
      expect(lost).toEqual({ mutated: true, liveBuffers: 0, liveTextures: 0 })
    }
  })
})

describe('mid-frame GPU retirement across primitive seams', () => {
  function encodeBuffer(device: GPUDevice, buffer: GPUBuffer): GPUCommandBuffer {
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginRenderPass({ colorAttachments: [] })
    pass.setVertexBuffer(0, buffer)
    pass.end()
    return encoder.finish()
  }

  function encodeView(device: GPUDevice, view: GPUTextureView): GPUCommandBuffer {
    const bg = device.createBindGroup({
      layout: asGpu<GPUBindGroupLayout>({}),
      entries: [{ binding: 0, resource: view }],
    })
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginRenderPass({ colorAttachments: [] })
    pass.setBindGroup(0, bg)
    pass.end()
    return encoder.finish()
  }

  it('keeps surfacePlane extra and index buffers alive until endGpuFrame', () => {
    const stub = stubRenderer()
    const { device } = stub.renderer
    const geo = createPlaneGeometry(device, 100, 100, 2, 2)
    geo.setExtraAttribute(0, new Float32Array(geo.vertexCount * 4))
    const oldExtra = geo.extraBuffers.get(0)!
    geo.drawTriangles({ indices: new Uint32Array([0, 1, 2]), box: { first: 0, count: 3 } })
    const oldIndex = geo.indexBuffer

    beginGpuFrame(device)
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginRenderPass({ colorAttachments: [] })
    pass.setVertexBuffer(0, oldExtra)
    pass.setIndexBuffer(oldIndex, 'uint32')
    pass.end()
    const cmd = encoder.finish()

    geo.setExtraAttribute(0, new Float32Array(geo.vertexCount * 8))
    geo.drawTriangles({ indices: new Uint32Array([0, 1, 2, 2, 3, 0]), box: { first: 0, count: 6 } })
    expect(() => device.queue.submit([cmd])).not.toThrow()
    expect(stub.resources.destroyedBuffers.has(oldExtra)).toBe(false)
    expect(stub.resources.destroyedBuffers.has(oldIndex)).toBe(false)

    endGpuFrame(device)
    expect(stub.resources.destroyedBuffers.has(oldExtra)).toBe(true)
    expect(stub.resources.destroyedBuffers.has(oldIndex)).toBe(true)

    geo.dispose()
    expect(stub.resources.liveBuffers.size).toBe(0)
  })

  it('keeps gpuGeometry surface texture alive across mid-frame reallocation', () => {
    const stub = stubRenderer()
    const { device } = stub.renderer
    const tex = createGpuSurfaceTexture(stub.renderer)
    const canvas = document.createElement('canvas')
    canvas.width = 100
    canvas.height = 100
    const paint = {
      frame: { sourceId: 1, generation: 1 },
      paintedSize: [100, 100] as const,
      anchors: { status: 'measured' as const, boxes: {} },
      storeSize: [100, 100] as const,
      boxStore: [100, 100] as const,
      changesDuringPaint: 0,
      readAt: null,
      read: 1,
    }
    const source = makeCrossingTestCapture(() => {}).engine.createSource('<div></div>', 100, 100)
    source.canvas.width = 100
    source.canvas.height = 100
    tex.syncUpload(source, paint, false)

    beginGpuFrame(device)
    const oldView = tex.view('rgba8unorm')!
    const cmd = encodeView(device, oldView)

    source.canvas.width = 240
    source.canvas.height = 160
    tex.syncUpload(source, { ...paint, frame: { sourceId: 1, generation: 2 }, read: 2 }, false)
    expect(() => device.queue.submit([cmd])).not.toThrow()
    expect(stub.resources.destroyedTextures.size).toBe(0)

    endGpuFrame(device)
    expect(stub.resources.destroyedTextures.size).toBe(1)

    tex.dispose()
    source.dispose()
    expect(stub.resources.liveTextures.size).toBe(0)
  })

  it('keeps surfaceShadowPool, frameRing, and edgeLightPageCuts buffers alive across mid-frame growth', () => {
    const stub = stubRenderer()
    const { device } = stub.renderer

    const pool = getShadowPool(stub.renderer)
    const oldPoolBuf = pool.buffer
    const ring = createFrameRing(device)
    const oldRingBuf = ring.buffer
    const cuts = createEdgeLightPageCuts(stub.renderer, asGpu<GPUBindGroupLayout>({}), oldRingBuf, () => {})
    const oldCutsBuf = stub.resources.liveBuffers.size

    beginGpuFrame(device)
    const cmdPool = encodeBuffer(device, oldPoolBuf)
    const cmdRing = encodeBuffer(device, oldRingBuf)

    for (let i = 0; i < 40; i++) pool.allocate()
    ring.ensureCapacity(64)
    cuts.dispose()
    expect(oldCutsBuf).toBeGreaterThan(0)
    expect(() => device.queue.submit([cmdPool, cmdRing])).not.toThrow()
    expect(stub.resources.destroyedBuffers.has(oldPoolBuf)).toBe(false)
    expect(stub.resources.destroyedBuffers.has(oldRingBuf)).toBe(false)

    endGpuFrame(device)
    expect(stub.resources.destroyedBuffers.has(oldPoolBuf)).toBe(true)
    expect(stub.resources.destroyedBuffers.has(oldRingBuf)).toBe(true)

    ring.dispose()
    stub.renderer.dispose()
    expect(stub.resources.liveBuffers.size).toBe(0)
  })

  it('keeps gpuDataTexture and videoCopy textures alive across mid-frame resize and release', async () => {
    const { createVideoCopy } = await import('./videoCopy')
    const stub = stubRenderer()
    const { device } = stub.renderer

    const dataTex = createGpuDataTexture('r8unorm')
    dataTex.update(4, 3, new Uint8Array(12))
    const oldDataView = dataTex.getView(stub.renderer)!

    const videoCopy = createVideoCopy(device, 'srgb')
    const watched = makeWatchedVideo(320, 180)
    watched.present()
    const oldVideoView = videoCopy.view(watched.video)!

    beginGpuFrame(device)
    const cmd = encodeView(device, oldDataView)
    const cmdVideo = encodeView(device, oldVideoView)

    dataTex.update(8, 6, new Uint8Array(48))
    dataTex.getView(stub.renderer)
    dataTex.dispose()

    watched.resize(640, 360)
    watched.present()
    videoCopy.view(watched.video)
    videoCopy.release()

    expect(() => device.queue.submit([cmd, cmdVideo])).not.toThrow()
    expect(stub.resources.destroyedTextures.size).toBe(0)

    endGpuFrame(device)
    expect(stub.resources.liveTextures.size).toBe(0)
  })

  it('defers destruction across nested frames until the outermost endGpuFrame and flushes on dispose', () => {
    const stub = stubRenderer()
    const { device } = stub.renderer
    const bufA = device.createBuffer({ size: 16, usage: 0 })
    const bufB = device.createBuffer({ size: 16, usage: 0 })

    beginGpuFrame(device)
    beginGpuFrame(device)
    retireGpuResource(device, bufA)
    endGpuFrame(device)
    expect(stub.resources.destroyedBuffers.has(bufA)).toBe(false)
    endGpuFrame(device)
    expect(stub.resources.destroyedBuffers.has(bufA)).toBe(true)

    beginGpuFrame(device)
    retireGpuResource(device, bufB)
    expect(stub.resources.destroyedBuffers.has(bufB)).toBe(false)
    flushGpuRetirements(device)
    expect(stub.resources.destroyedBuffers.has(bufB)).toBe(true)
    expect(stub.resources.liveBuffers.size).toBe(0)
  })
})

import type { CaptureEngine } from '@munari/core'
import { flushGpuRetirements } from './gpuRetire'
import type { CachedPipelines, GpuRenderer } from './gpuGeometry'
import type { GpuMaterial, GpuPassReceipt } from './gpuDrawTypes'
import { getOrCreateGpuHost, type RegisteredSurface } from './host'
import type { MaterialManifest } from './manifest'

export function asGpu<T>(partial: Partial<T>): T {
  // SAFETY: test double implements only the WebGPU members exercised by the dynamic texture and video copy tests.
  return partial as T
}

export function boxAtStyleOffsets(this: HTMLElement): DOMRect {
  return new DOMRect(Number.parseFloat(this.style.left) || 0, Number.parseFloat(this.style.top) || 0, 0, 0)
}

export const nativeCapture: CaptureEngine = {
  name: 'html-in-canvas',
  native: true,
  honorsSurfaceLive: true,
  available: () => true,
  refusal: 'unused',
  createSource: () => { throw new Error('unused') },
}

export function stubView(id: string) {
  const host = getOrCreateGpuHost(id)
  Object.assign(host.viewport, { width: 800, height: 600 })
  host.viewport.proj.set([1 / 400, 0, 0, 0, 0, 1 / 300, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1])
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600)
  host.canvas = canvas
  return { host, canvas }
}

export function trusted<E extends Event>(event: E): E {
  Object.defineProperty(event, 'isTrusted', { value: true })
  return event
}

interface StubRendererOptions {
  readonly omitImportExternalTexture?: boolean
  readonly shouldThrowImport?: (desc: GPUExternalTextureDescriptor) => boolean
  readonly shouldThrowCopy?: () => boolean
}

interface RecordedCopy {
  readonly source: GPUCopyExternalImageSourceInfo
  readonly destination: GPUCopyExternalImageDestInfo
  readonly size: readonly number[]
}

export function stubRenderer(options: StubRendererOptions = {}) {
  const createdTextures: { width: number; height: number; format: GPUTextureFormat; usage: number; destroyed: boolean }[] = []
  const copies: RecordedCopy[] = []
  const writes: { width: number; height: number; bytesPerRow: number; len: number }[] = []
  const bufferWrites: number[][] = []
  const bindGroupLayouts: GPUBindGroupLayoutEntry[][] = []
  const bindGroups: GPUBindGroupEntry[][] = []
  const pipelineCacheKeys: string[] = []
  const importedExternal: GPUExternalTextureDescriptor[] = []
  const beforeSubmitHandlers: (() => void)[] = []
  const disposeHandlers: (() => void)[] = []
  const samplingDraws: ((receipt: GpuPassReceipt, owner?: string) => void)[] = []
  const currentExternal = new Map<unknown, GPUExternalTexture>()
  const pipelineCache = new Map<string, Promise<CachedPipelines>>()
  let extSeq = 0
  const ops = {
    textureAllocations: 0,
    bufferAllocations: 0,
    bindGroupCreations: 0,
    pipelineCreations: 0,
    pipelineCacheMisses: 0,
    copies: 0,
    textureWrites: 0,
    mipCalls: 0,
    bufferWrites: 0,
    frameUniformWrites: 0,
    otherBufferWrites: 0,
    renderPasses: 0,
    submits: 0,
  }
  const resetOps = () => {
    ops.textureAllocations = 0
    ops.bufferAllocations = 0
    ops.bindGroupCreations = 0
    ops.pipelineCreations = 0
    ops.pipelineCacheMisses = 0
    ops.copies = 0
    ops.textureWrites = 0
    ops.mipCalls = 0
    ops.bufferWrites = 0
    ops.frameUniformWrites = 0
    ops.otherBufferWrites = 0
    ops.renderPasses = 0
    ops.submits = 0
  }

  // Resource-lifetime tracking: rejects any use of a device-created resource after `.destroy()`,
  // including resources that were alive during pass encoding and destroyed before `queue.submit()`.
  const liveBuffers = new Set<GPUBuffer>()
  const destroyedBuffers = new Set<GPUBuffer>()
  const liveTextures = new Set<GPUTexture>()
  const destroyedTextures = new Set<GPUTexture>()
  const viewOwners = new WeakMap<GPUTextureView, GPUTexture>()
  const bindGroupDeps = new WeakMap<GPUBindGroup, { buffers: GPUBuffer[]; textures: GPUTexture[] }>()
  const commandDeps = new WeakMap<GPUCommandBuffer, { buffers: Set<GPUBuffer>; textures: Set<GPUTexture> }>()

  const assertLiveBuffer = (buf: GPUBuffer | null | undefined, op: string) => {
    if (buf && destroyedBuffers.has(buf)) {
      throw new Error(`WebGPU lifetime violation: ${op} used destroyed buffer`)
    }
  }
  const assertLiveTexture = (tex: GPUTexture | null | undefined, op: string) => {
    if (tex && destroyedTextures.has(tex)) {
      throw new Error(`WebGPU lifetime violation: ${op} used destroyed texture`)
    }
  }
  const assertLiveView = (view: GPUTextureView | null | undefined, op: string): GPUTexture | undefined => {
    if (!view) return undefined
    const owner = viewOwners.get(view)
    assertLiveTexture(owner, op)
    return owner
  }
  const assertLiveBindGroup = (bg: GPUBindGroup | null | undefined, op: string) => {
    if (!bg) return undefined
    const deps = bindGroupDeps.get(bg)
    if (!deps) return undefined
    for (const buf of deps.buffers) assertLiveBuffer(buf, op)
    for (const tex of deps.textures) assertLiveTexture(tex, op)
    return deps
  }

  const importExternalTexture = options.omitImportExternalTexture
    ? undefined
    : (desc: GPUExternalTextureDescriptor) => {
        importedExternal.push(desc)
        if (options.shouldThrowImport?.(desc)) {
          throw new Error('Synthetic importExternalTexture failure')
        }
        const held = currentExternal.get(desc.source)
        if (held) return held
        extSeq += 1
        const ext = asGpu<GPUExternalTexture>({ label: `ext-${extSeq}` })
        currentExternal.set(desc.source, ext)
        return ext
      }

  const devicePartial: Partial<GPUDevice> = {
    limits: asGpu<GPUSupportedLimits>({ minUniformBufferOffsetAlignment: 256 }),
    createTexture(desc: GPUTextureDescriptor) {
      ops.textureAllocations += 1
      const size = Array.isArray(desc.size) ? desc.size : [1, 1]
      const rec = { width: Number(size[0] ?? 1), height: Number(size[1] ?? 1), format: desc.format, usage: desc.usage, destroyed: false }
      createdTextures.push(rec)
      const tex = asGpu<GPUTexture>({
        width: rec.width,
        height: rec.height,
        createView: () => {
          assertLiveTexture(tex, 'texture.createView')
          const view = asGpu<GPUTextureView>({ label: `view-${rec.width}x${rec.height}` })
          viewOwners.set(view, tex)
          return view
        },
        destroy: () => {
          rec.destroyed = true
          if (liveTextures.delete(tex)) destroyedTextures.add(tex)
        },
      })
      liveTextures.add(tex)
      return tex
    },
    createSampler: () => asGpu<GPUSampler>({ label: 'sampler' }),
    createBuffer: (desc: GPUBufferDescriptor) => {
      ops.bufferAllocations += 1
      const buf = asGpu<GPUBuffer>({
        size: desc.size,
        destroy() {
          if (liveBuffers.delete(buf)) destroyedBuffers.add(buf)
        },
      })
      liveBuffers.add(buf)
      return buf
    },
    createBindGroupLayout(desc: GPUBindGroupLayoutDescriptor) {
      const list = [...desc.entries]
      bindGroupLayouts.push(list)
      return asGpu<GPUBindGroupLayout>({ label: 'bgl' })
    },
    createBindGroup(desc: GPUBindGroupDescriptor) {
      ops.bindGroupCreations += 1
      const entries = [...desc.entries]
      bindGroups.push(entries)
      const buffers: GPUBuffer[] = []
      const textures: GPUTexture[] = []
      for (const entry of entries) {
        const resource = entry.resource
        if (!resource) continue
        if ('buffer' in resource) {
          assertLiveBuffer(resource.buffer, 'device.createBindGroup')
          if (liveBuffers.has(resource.buffer)) buffers.push(resource.buffer)
        } else {
          // SAFETY: resource is a GPUBindingResource without a `buffer` field; weak-map lookup matches only tracked GPUTextureViews.
          const owner = assertLiveView(resource as GPUTextureView, 'device.createBindGroup')
          if (owner) textures.push(owner)
        }
      }
      const bg = asGpu<GPUBindGroup>({ label: `bg-${bindGroups.length}` })
      bindGroupDeps.set(bg, { buffers, textures })
      return bg
    },
    createPipelineLayout: () => asGpu<GPUPipelineLayout>({ label: 'pl' }),
    createShaderModule: () => asGpu<GPUShaderModule>({}),
    createRenderPipelineAsync: async (desc: GPURenderPipelineDescriptor) => {
      ops.pipelineCreations += 1
      return asGpu<GPURenderPipeline>({ label: desc.label ?? '' })
    },
    createCommandEncoder: () => {
      const buffers = new Set<GPUBuffer>()
      const textures = new Set<GPUTexture>()
      const recordView = (view: GPUTextureView | null | undefined, op: string) => {
        const owner = assertLiveView(view, op)
        if (owner) textures.add(owner)
      }
      return asGpu<GPUCommandEncoder>({
        beginRenderPass(desc: GPURenderPassDescriptor) {
          ops.renderPasses += 1
          for (const attachment of desc.colorAttachments) {
            if (attachment?.view) {
              // SAFETY: attachment.view is a GPUTextureView when not a GPUTexture; weak-map lookup safely ignores untracked objects.
              recordView(attachment.view as GPUTextureView, 'beginRenderPass.colorAttachment')
            }
            if (attachment?.resolveTarget) {
              // SAFETY: resolveTarget is a GPUTextureView when not a GPUTexture; weak-map lookup safely ignores untracked objects.
              recordView(attachment.resolveTarget as GPUTextureView, 'beginRenderPass.resolveTarget')
            }
          }
          if (desc.depthStencilAttachment?.view) {
            // SAFETY: depthStencilAttachment.view is a GPUTextureView when not a GPUTexture; weak-map lookup safely ignores untracked objects.
            recordView(desc.depthStencilAttachment.view as GPUTextureView, 'beginRenderPass.depthStencilAttachment')
          }
          return asGpu<GPURenderPassEncoder>({
            setPipeline() {},
            setViewport() {},
            setScissorRect() {},
            setBindGroup(_index: number, bg: GPUBindGroup | null | undefined) {
              const deps = assertLiveBindGroup(bg, 'pass.setBindGroup')
              if (!deps) return
              for (const buf of deps.buffers) buffers.add(buf)
              for (const tex of deps.textures) textures.add(tex)
            },
            setVertexBuffer(_slot: number, buf: GPUBuffer | null | undefined) {
              assertLiveBuffer(buf, 'pass.setVertexBuffer')
              if (buf && liveBuffers.has(buf)) buffers.add(buf)
            },
            setIndexBuffer(buf: GPUBuffer) {
              assertLiveBuffer(buf, 'pass.setIndexBuffer')
              if (liveBuffers.has(buf)) buffers.add(buf)
            },
            draw() {},
            drawIndexed() {},
            end() {},
          })
        },
        finish() {
          const cmd = asGpu<GPUCommandBuffer>({ label: 'cmd' })
          commandDeps.set(cmd, { buffers, textures })
          return cmd
        },
      })
    },
    queue: asGpu<GPUQueue>({
      copyExternalImageToTexture(source: GPUCopyExternalImageSourceInfo, destination: GPUCopyExternalImageDestInfo, size: GPUExtent3D | Iterable<number>) {
        assertLiveTexture(destination.texture, 'queue.copyExternalImageToTexture')
        if (options.shouldThrowCopy?.()) {
          const err = new Error('Synthetic copyExternalImageToTexture failure')
          err.name = 'OperationError'
          throw err
        }
        ops.copies += 1
        copies.push({ source, destination, size: Array.isArray(size) ? [...size] : [] })
      },
      writeBuffer(buf: GPUBuffer, _off: number, data: AllowSharedBufferSource) {
        assertLiveBuffer(buf, 'queue.writeBuffer')
        ops.bufferWrites += 1
        if (buf === frameUniformBuffer) ops.frameUniformWrites += 1
        else ops.otherBufferWrites += 1
        if (data instanceof ArrayBuffer) bufferWrites.push([...new Uint8Array(data)])
      },
      writeTexture(dst: GPUTexelCopyTextureInfo, data: AllowSharedBufferSource, layout: GPUTexelCopyBufferLayout, size: GPUExtent3D | Iterable<number>) {
        assertLiveTexture(dst.texture, 'queue.writeTexture')
        ops.textureWrites += 1
        const s = Array.isArray(size) ? size : [...(Symbol.iterator in size ? size : [1, 1])]
        const viewLen = ArrayBuffer.isView(data) ? data.byteLength : data.byteLength
        writes.push({
          width: Number(s[0] ?? 1),
          height: Number(s[1] ?? 1),
          bytesPerRow: layout.bytesPerRow ?? 0,
          len: viewLen,
        })
      },
      submit(commandBuffers: Iterable<GPUCommandBuffer>) {
        ops.submits += 1
        for (const cmd of commandBuffers) {
          const deps = commandDeps.get(cmd)
          if (!deps) continue
          for (const buf of deps.buffers) assertLiveBuffer(buf, 'queue.submit')
          for (const tex of deps.textures) assertLiveTexture(tex, 'queue.submit')
        }
      },
    }),
  }
  if (importExternalTexture) devicePartial.importExternalTexture = importExternalTexture
  const device = asGpu<GPUDevice>(devicePartial)

  const dummyBg = asGpu<GPUBindGroup>({})
  const dummyBgl = asGpu<GPUBindGroupLayout>({})
  const frameUniformBuffer = asGpu<GPUBuffer>({})
  const renderer = asGpu<GpuRenderer>({
    device,
    format: 'bgra8unorm',
    isFallbackAdapter: false,
    maxTextureDimension2D: 8192,
    surfaceBindGroupLayout: dummyBgl,
    customBindGroupLayout: dummyBgl,
    emptyBindGroupLayout: dummyBgl,
    backdropBindGroupLayout: dummyBgl,
    dummyBackdropBindGroup: dummyBg,
    emptyBindGroup: dummyBg,
    frameUniformBuffer,
    validationErrors: [],
    getOrCreatePipelines(key, build) {
      pipelineCacheKeys.push(key)
      let compiled = pipelineCache.get(key)
      if (!compiled) {
        ops.pipelineCacheMisses += 1
        compiled = build()
        pipelineCache.set(key, compiled)
      }
      return compiled
    },
    prepareBackdropBlur: async () => {},
    prepareSolidFrames: async () => {},
    onBeforeSubmit(fn: () => void) {
      beforeSubmitHandlers.push(fn)
      return () => {
        const at = beforeSubmitHandlers.indexOf(fn)
        if (at >= 0) beforeSubmitHandlers.splice(at, 1)
      }
    },
    onDispose(fn: () => void) {
      disposeHandlers.push(fn)
      return () => {
        const at = disposeHandlers.indexOf(fn)
        if (at >= 0) disposeHandlers.splice(at, 1)
      }
    },
    onSamplingDrawComplete(fn: (receipt: GpuPassReceipt, owner?: string) => void) {
      samplingDraws.push(fn)
    },
    markSamplePending() {},
    resize() {},
    generateMipmaps() {
      ops.mipCalls += 1
    },
    render: () => {
      for (const fn of [...beforeSubmitHandlers]) fn()
      return 0
    },
    simulateDeviceLoss() {},
    dispose() {
      for (const fn of disposeHandlers) fn()
      flushGpuRetirements(device)
    },
  })

  return {
    renderer,
    createdTextures,
    writes,
    bufferWrites,
    bindGroupLayouts,
    bindGroups,
    pipelineCacheKeys,
    importedExternal,
    copies,
    samplingDraws,
    beforeSubmitHandlers,
    disposeHandlers,
    ops,
    resetOps,
    resources: {
      liveBuffers,
      destroyedBuffers,
      liveTextures,
      destroyedTextures,
    },
    presentNewVideoFrames: () => currentExternal.clear(),
  }
}

export function makeTestManifest(name: string, needsBackdrop = false): MaterialManifest<{ readonly v: number }> {
  return {
    version: 4,
    name,
    wgsl: `@group(0) @binding(0) var<uniform> f: vec4f; // ${name}`,
    sampleViewFormat: 'rgba8unorm',
    needsBackdrop,
    attributes: [
      { name: 'position', location: 0, format: 'float32x3', stride: 12 },
      { name: 'uv', location: 1, format: 'float32x2', stride: 8 },
    ],
    customUniforms: {
      byteSize: 16,
      initial: { v: 1 },
      pack(val, view, base) {
        view.setFloat32(base, val.v, true)
      },
    },
    cullMode: 'none',
    depthWrite: false,
    depthTest: true,
  }
}

export function makeVideoDouble(readyState: number, width = 320, height = 180): HTMLVideoElement {
  return asGpu<HTMLVideoElement>({ readyState, videoWidth: width, videoHeight: height })
}

interface WatchedVideo {
  readonly video: HTMLVideoElement
  readonly present: () => void
  readonly setReadyState: (readyState: number) => void
  readonly resize: (width: number, height: number) => void
  readonly pendingCallbacks: () => number
}

export function makeWatchedVideo(width = 640, height = 360): WatchedVideo {
  const state = { readyState: 4, videoWidth: width, videoHeight: height }
  const callbacks = new Map<number, VideoFrameRequestCallback>()
  let nextHandle = 1
  let presentedFrames = 0
  const video = asGpu<HTMLVideoElement>({
    get readyState() {
      return state.readyState
    },
    get videoWidth() {
      return state.videoWidth
    },
    get videoHeight() {
      return state.videoHeight
    },
    requestVideoFrameCallback(cb: VideoFrameRequestCallback) {
      const handle = nextHandle++
      callbacks.set(handle, cb)
      return handle
    },
    cancelVideoFrameCallback(handle: number) {
      callbacks.delete(handle)
    },
  })
  return {
    video,
    present() {
      presentedFrames += 1
      const pending = [...callbacks.values()]
      callbacks.clear()
      for (const cb of pending) {
        cb(0, asGpu<VideoFrameCallbackMetadata>({ presentedFrames, width: state.videoWidth, height: state.videoHeight }))
      }
    },
    setReadyState(readyState) {
      state.readyState = readyState
    },
    resize(w, h) {
      state.videoWidth = w
      state.videoHeight = h
    },
    pendingCallbacks: () => callbacks.size,
  }
}

export function drawOnce(mat: GpuMaterial) {
  const pipeline = mat.pipelineFor(true)
  return { pipeline, groups: mat.extraBindGroups?.() ?? [] }
}
export function makeTestSurface(
  overrides: Partial<RegisteredSurface> & { readonly element: () => HTMLElement },
): RegisteredSurface {
  const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  const stubBuf = asGpu<GPUBuffer>({})
  const stubGeo = {
    positions: new Float32Array([-50, -50, 0, 50, -50, 0, 50, 50, 0, -50, 50, 0]),
    uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    vertexCount: 4,
    indexCount: 6,
    boxIndices: { first: 0, count: 6 },
    posBuffer: stubBuf,
    uvBuffer: stubBuf,
    indexBuffer: stubBuf,
    extraBuffers: new Map(),
    bounds: { minX: -50, minY: -50, minZ: 0, maxX: 50, maxY: 50, maxZ: 0 },
    deformed: false,
    positionsVersion: 0,
    updatePositions() {},
    drawTriangles() {},
    setExtraAttribute() {},
    dispose() {},
  }
  return {
    id: 's1',
    pointerEvents: () => 'geometry',
    pointerRoute: () => 'relay',
    exclusive: () => true,
    deformed: () => false,
    hears: () => true,
    observesKeyLight: () => false,
    sourceHost: () => null,
    captureRoot: overrides.element,
    pageEl: () => null,
    placeEl: () => null,
    resting: () => false,
    size: () => [100, 100],
    radii: () => [0, 0, 0, 0],
    geometry: () => stubGeo,
    worldMat: identity,
    invWorldMat: identity,
    onRendererLost() {},
    drawsInScene: () => false,
    hasSamplers: () => false,
    submitted() {},
    upload: () => null,
    tick: () => null,
    ...overrides,
  }
}

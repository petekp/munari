import { describe, expect, it } from 'vitest'
import type { CachedPipelines, GpuRenderer } from './gpuGeometry'
import { createDynamicManifestDriver, createGpuDataTexture, importExternalVideoTexture } from './dynamicTextures'
import { unlitSurfaceManifest, type MaterialManifest } from './manifest'
import { isManifestMaterial } from './surfaceDom'

function asGpu<T>(partial: Partial<T>): T {
  // SAFETY: test double implements only the WebGPU members exercised by dynamicTextures tests.
  return partial as T
}

interface StubRendererOptions {
  readonly omitImportExternalTexture?: boolean
  readonly shouldThrowImport?: (desc: GPUExternalTextureDescriptor) => boolean
}

function stubRenderer(options: StubRendererOptions = {}) {
  const createdTextures: { width: number; height: number; format: GPUTextureFormat; destroyed: boolean }[] = []
  const writes: { width: number; height: number; bytesPerRow: number; len: number }[] = []
  const bufferWrites: number[][] = []
  const bindGroupLayouts: GPUBindGroupLayoutEntry[][] = []
  const bindGroups: GPUBindGroupEntry[][] = []
  const pipelineCacheKeys: string[] = []
  const importedExternal: GPUExternalTextureDescriptor[] = []
  const disposeHandlers: (() => void)[] = []
  const currentExternal = new Map<unknown, GPUExternalTexture>()
  let extSeq = 0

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
    createTexture(desc: GPUTextureDescriptor) {
      const size = Array.isArray(desc.size) ? desc.size : [1, 1]
      const rec = { width: Number(size[0] ?? 1), height: Number(size[1] ?? 1), format: desc.format, destroyed: false }
      createdTextures.push(rec)
      return asGpu<GPUTexture>({
        width: rec.width,
        height: rec.height,
        createView: () => asGpu<GPUTextureView>({ label: `view-${rec.width}x${rec.height}` }),
        destroy: () => {
          rec.destroyed = true
        },
      })
    },
    createSampler: () => asGpu<GPUSampler>({ label: 'sampler' }),
    createBuffer: () => asGpu<GPUBuffer>({ destroy() {} }),
    createBindGroupLayout(desc: GPUBindGroupLayoutDescriptor) {
      const list = [...desc.entries]
      bindGroupLayouts.push(list)
      return asGpu<GPUBindGroupLayout>({ label: 'bgl' })
    },
    createBindGroup(desc: GPUBindGroupDescriptor) {
      const entries = [...desc.entries]
      bindGroups.push(entries)
      return asGpu<GPUBindGroup>({ label: `bg-${bindGroups.length}` })
    },
    createPipelineLayout: () => asGpu<GPUPipelineLayout>({ label: 'pl' }),
    createShaderModule: () => asGpu<GPUShaderModule>({}),
    createRenderPipelineAsync: async () => asGpu<GPURenderPipeline>({}),
    queue: asGpu<GPUQueue>({
      writeBuffer(_buf: GPUBuffer, _off: number, data: AllowSharedBufferSource) {
        if (data instanceof ArrayBuffer) bufferWrites.push([...new Uint8Array(data)])
      },
      writeTexture(_dst: GPUTexelCopyTextureInfo, data: AllowSharedBufferSource, layout: GPUTexelCopyBufferLayout, size: GPUExtent3D | Iterable<number>) {
        const s = Array.isArray(size) ? size : [...(Symbol.iterator in size ? size : [1, 1])]
        const viewLen = ArrayBuffer.isView(data) ? data.byteLength : data.byteLength
        writes.push({
          width: Number(s[0] ?? 1),
          height: Number(s[1] ?? 1),
          bytesPerRow: layout.bytesPerRow ?? 0,
          len: viewLen,
        })
      },
    }),
  }
  if (importExternalTexture) devicePartial.importExternalTexture = importExternalTexture
  const device = asGpu<GPUDevice>(devicePartial)

  const dummyBg = asGpu<GPUBindGroup>({})
  const dummyBgl = asGpu<GPUBindGroupLayout>({})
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
    frameUniformBuffer: asGpu<GPUBuffer>({}),
    validationErrors: [],
    getOrCreatePipelines: async (key) => {
      pipelineCacheKeys.push(key)
      return {
        color: asGpu<GPURenderPipeline>({ label: `color:${key}` }),
        warm: asGpu<GPURenderPipeline>({ label: `warm:${key}` }),
      } satisfies CachedPipelines
    },
    prepareBackdropBlur: async () => {},
    onDispose(fn: () => void) {
      disposeHandlers.push(fn)
    },
    resize() {},
    generateMipmaps() {},
    render: () => 0,
    simulateDeviceLoss() {},
    dispose() {
      for (const fn of disposeHandlers) fn()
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
    presentNewVideoFrames: () => currentExternal.clear(),
  }
}

function makeTestManifest(name: string, needsBackdrop = false): MaterialManifest<{ readonly v: number }> {
  return {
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

function makeVideoDouble(readyState: number, width = 320, height = 180): HTMLVideoElement {
  return asGpu<HTMLVideoElement>({ readyState, videoWidth: width, videoHeight: height })
}

describe('dynamicTextures', () => {
  it('uploads byte data lazily per renderer and destroys on dispose', () => {
    const stub = stubRenderer()
    const dataTex = createGpuDataTexture('r8unorm')
    expect(dataTex.getView(stub.renderer)).toBeNull()

    dataTex.update(4, 3, new Uint8Array(12).fill(128))
    const v1 = dataTex.getView(stub.renderer)
    expect(v1).not.toBeNull()
    expect(stub.writes).toEqual([{ width: 4, height: 3, bytesPerRow: 4, len: 12 }])

    dataTex.dispose()
    expect(stub.createdTextures[0]?.destroyed).toBe(true)
  })

  it('rebinds @group(1) when a dynamic view changes and uses 1x1 fallback until ready', () => {
    const stub = stubRenderer()
    let currentView: GPUTextureView | null = null
    const manifest: MaterialManifest<{ readonly v: number }> = {
      name: 'dyn-test',
      wgsl: '@group(0) @binding(0) var<uniform> f: vec4f;',
      sampleViewFormat: 'rgba8unorm',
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

    const driver = createDynamicManifestDriver(manifest, [
      { textureBinding: 2, samplerBinding: 1, getView: () => currentView },
    ])
    const mat = driver.factory.create(stub.renderer)
    expect(isManifestMaterial(mat)).toBe(true)
    if (isManifestMaterial<{ readonly v: number }>(mat)) {
      mat.setUniforms({ v: 42 })
    }
    const lastWrite = stub.bufferWrites[stub.bufferWrites.length - 1] ?? []
    expect(lastWrite.length).toBeGreaterThan(0)
    expect(new DataView(new Uint8Array(lastWrite).buffer).getFloat32(0, true)).toBe(42)
    const firstGroups = mat.extraBindGroups?.()
    expect(firstGroups?.length).toBe(1)
    expect(stub.bindGroupLayouts[0]?.map((e) => e.binding)).toEqual([0, 1, 2])
    expect(stub.bindGroups.length).toBe(1)

    expect(mat.extraBindGroups?.()[0]).toBe(firstGroups?.[0])

    currentView = asGpu<GPUTextureView>({ label: 'live-emitter' })
    const secondGroups = mat.extraBindGroups?.()
    expect(secondGroups?.[0]).not.toBe(firstGroups?.[0])
    expect(stub.bindGroups.length).toBe(2)

    mat.dispose()
    stub.renderer.dispose()
  })

  it('imports external video sources per draw, rebinds only when the import changes, and separates cache keys by kind', async () => {
    const stub = stubRenderer()
    const videoA = makeVideoDouble(2, 640, 360)
    const videoB = makeVideoDouble(4, 1280, 720)
    let currentVideo: HTMLVideoElement | null = videoA

    const manifest = makeTestManifest('ext-video-test')
    const extDriver = createDynamicManifestDriver(manifest, [
      { kind: 'external-texture', textureBinding: 5, samplerBinding: 4, colorSpace: 'srgb', getSource: () => currentVideo },
    ])
    const tex2dDriver = createDynamicManifestDriver(manifest, [
      { textureBinding: 5, samplerBinding: 4, getView: () => null },
    ])

    const extMat = extDriver.factory.create(stub.renderer)
    const texMat = tex2dDriver.factory.create(stub.renderer)
    await Promise.all([extMat.ready, texMat.ready])

    expect(stub.bindGroupLayouts.length).toBe(2)
    expect(stub.bindGroupLayouts[0]).toContainEqual({ binding: 5, visibility: 0x3, externalTexture: {} })
    expect(stub.bindGroupLayouts[1]).toContainEqual({
      binding: 5,
      visibility: 0x3,
      texture: { sampleType: 'float', viewDimension: '2d' },
    })
    expect(stub.pipelineCacheKeys.length).toBe(2)
    expect(stub.pipelineCacheKeys[0]).not.toBe(stub.pipelineCacheKeys[1])

    // Single draw pass (`pipelineFor` -> `extraBindGroups`) imports once and passes colorSpace.
    const pipe1 = extMat.pipelineFor(true)
    expect(pipe1).not.toBeNull()
    const bg1 = extMat.extraBindGroups?.() ?? []
    expect(bg1.length).toBe(1)
    expect(stub.importedExternal).toEqual([{ source: videoA, colorSpace: 'srgb' }])

    const pipe2 = extMat.pipelineFor(true)
    expect(pipe2).not.toBeNull()
    const bg2 = extMat.extraBindGroups?.() ?? []
    expect(bg2).toEqual(bg1)
    expect(stub.importedExternal.length).toBe(2)

    stub.presentNewVideoFrames()
    extMat.pipelineFor(true)
    const bg3 = extMat.extraBindGroups?.() ?? []
    expect(bg3.length).toBe(1)
    expect(bg3[0]).not.toBe(bg1[0])
    expect(stub.importedExternal.length).toBe(3)

    // Out-of-band extraBindGroups() without pipelineFor() never binds stale or mismatched resources.
    expect(extMat.extraBindGroups?.()).toEqual([])

    // Swapping to another HTMLVideoElement binds the new source in the next draw.
    currentVideo = videoB
    extMat.pipelineFor(true)
    const bgB = extMat.extraBindGroups?.() ?? []
    expect(stub.importedExternal[3]).toEqual({ source: videoB, colorSpace: 'srgb' })
    expect(bgB[0]).not.toBe(bg3[0])

    extMat.dispose()
    texMat.dispose()
    stub.renderer.dispose()
  })

  it('switches cleanly to an explicit compatible poster fallback, handles spread wrappers, and warns once per failing source', async () => {
    let shouldFail = false
    const stub = stubRenderer({
      shouldThrowImport: () => {
        if (!shouldFail) return false
        const err = new Error('Cross-origin video requires CORS')
        err.name = 'SecurityError'
        throw err
      },
    })
    let currentVideo: HTMLVideoElement | null = makeVideoDouble(0, 0, 0)
    const posterView = asGpu<GPUTextureView>({ label: 'poster-only' })

    const primaryManifest = makeTestManifest('glass-ext', true)
    const fallbackManifest = makeTestManifest('glass-poster-only', true)
    const fallbackDriver = createDynamicManifestDriver(fallbackManifest, [
      { textureBinding: 3, samplerBinding: 4, getView: () => posterView },
    ])
    const driver = createDynamicManifestDriver(
      primaryManifest,
      [
        { textureBinding: 3, samplerBinding: 4, getView: () => posterView },
        { kind: 'external-texture', textureBinding: 5, getSource: () => currentVideo },
      ],
      { fallback: fallbackDriver },
    )

    const mat = driver.factory.create(stub.renderer)
    await mat.ready
    expect(mat.isReady()).toBe(true)

    // Spread-wrapping (`{ ...mat, dispose() {} }`, as consumers do) preserves static pass metadata & switching.
    const wrapped = { ...mat, dispose() { mat.dispose() } }
    expect(wrapped.needsBackdrop).toBe(true)

    // Forwards custom uniforms to both primary and fallback materials.
    driver.writeUniforms(mat, { v: 99 })
    const writtenValues = stub.bufferWrites.slice(-2).map((bytes) => new DataView(new Uint8Array(bytes).buffer).getFloat32(0, true))
    expect(writtenValues).toEqual([99, 99])

    // Unready video (readyState === 0) draws through fallback pipeline & skips primary external import.
    const fallbackPipe = wrapped.pipelineFor(true)
    expect(fallbackPipe?.label).toContain('glass-poster-only')
    expect(wrapped.extraBindGroups?.().length).toBe(1)
    expect(stub.importedExternal.length).toBe(0)

    // Ready video switches back to primary pipeline synchronously (e.g. settleGpuFrames loop).
    currentVideo = makeVideoDouble(3, 1280, 720)
    const readyPipe = wrapped.pipelineFor(true)
    expect(readyPipe?.label).toContain('glass-ext')
    expect(wrapped.extraBindGroups?.().length).toBe(1)
    expect(stub.importedExternal.length).toBe(1)

    // Throwing import warns once per (source, error.name) in dev and falls back cleanly across repeated draws.
    shouldFail = true
    const warnings: string[] = []
    const origWarn = console.warn
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '))
    }
    try {
      const recovered1 = wrapped.pipelineFor(true)
      wrapped.extraBindGroups?.()
      const recovered2 = wrapped.pipelineFor(true)
      wrapped.extraBindGroups?.()
      expect(recovered1?.label).toContain('glass-poster-only')
      expect(recovered2?.label).toContain('glass-poster-only')
      expect(warnings.length).toBe(1)
      expect(warnings[0]).toContain('SecurityError')
    } finally {
      console.warn = origWarn
    }

    // Also supports plain static manifests such as unlitSurfaceManifest when compatible.
    const unlitFallbackDriver = createDynamicManifestDriver(
      makeTestManifest('plain-ext', false),
      [{ kind: 'external-texture', textureBinding: 5, getSource: () => null }],
      { fallback: unlitSurfaceManifest },
    )
    const unlitFallbackMat = unlitFallbackDriver.factory.create(stub.renderer)
    await unlitFallbackMat.ready
    expect(unlitFallbackMat.needsBackdrop).toBe(false)
    expect(unlitFallbackMat.pipelineFor(true)).not.toBeNull()
    expect(unlitFallbackMat.extraBindGroups?.()).toEqual([])

    unlitFallbackMat.dispose()
    wrapped.dispose()
    stub.renderer.dispose()
  })

  it('rejects incompatible fallback manifests and 2D-only fallback options upfront', () => {
    const baseManifest = makeTestManifest('primary', false)
    expect(() =>
      createDynamicManifestDriver(
        baseManifest,
        [{ textureBinding: 5, getView: () => null }],
        { fallback: makeTestManifest('unused-2d', false) },
      ),
    ).toThrow(/requires at least one/)

    expect(() =>
      createDynamicManifestDriver(
        baseManifest,
        [{ kind: 'external-texture', textureBinding: 5, getSource: () => null }],
        { fallback: makeTestManifest('wrong-backdrop', true) },
      ),
    ).toThrow(/needsBackdrop/)

    const wrongFmtManifest: MaterialManifest<{ readonly v: number }> = {
      ...baseManifest,
      sampleViewFormat: 'rgba8unorm-srgb',
    }
    expect(() =>
      createDynamicManifestDriver(
        baseManifest,
        [{ kind: 'external-texture', textureBinding: 5, getSource: () => null }],
        { fallback: wrongFmtManifest },
      ),
    ).toThrow(/sampleViewFormat/)

    const wrongAttrManifest: MaterialManifest<{ readonly v: number }> = {
      ...baseManifest,
      attributes: [
        ...baseManifest.attributes,
        { name: 'seed', location: 2, format: 'float32', stride: 4 },
      ],
    }
    expect(() =>
      createDynamicManifestDriver(
        baseManifest,
        [{ kind: 'external-texture', textureBinding: 5, getSource: () => null }],
        { fallback: wrongAttrManifest },
      ),
    ).toThrow(/attributes/)
  })

  it('uses a closed-on-dispose VideoFrame fallback when fallback option is omitted, or skips cleanly if importExternalTexture is absent', async () => {
    const stub = stubRenderer()
    let closedCount = 0
    const origVideoFrame = globalThis.VideoFrame
    class FakeVideoFrame {
      readonly codedWidth = 2
      readonly codedHeight = 2
      close() {
        closedCount += 1
      }
    }
    Object.defineProperty(globalThis, 'VideoFrame', {
      value: FakeVideoFrame,
      configurable: true,
      writable: true,
    })
    try {
      const driver = createDynamicManifestDriver(makeTestManifest('no-explicit-fallback'), [
        { kind: 'external-texture', textureBinding: 5, getSource: () => null },
      ])
      const mat = driver.factory.create(stub.renderer)
      await mat.ready

      expect(mat.pipelineFor(true)).not.toBeNull()
      expect(mat.extraBindGroups?.().length).toBe(1)
      expect(stub.importedExternal.length).toBe(1)
      expect(stub.importedExternal[0]?.source).toBeInstanceOf(FakeVideoFrame)

      mat.dispose()
      stub.renderer.dispose()
      expect(closedCount).toBe(1)
    } finally {
      if (origVideoFrame === undefined) Reflect.deleteProperty(globalThis, 'VideoFrame')
      else Object.defineProperty(globalThis, 'VideoFrame', { value: origVideoFrame, configurable: true, writable: true })
    }

    // Even with a ready HTMLVideoElement, a device lacking importExternalTexture skips cleanly rather than binding 2D.
    const noImportStub = stubRenderer({ omitImportExternalTexture: true })
    const readyVideo = makeVideoDouble(2, 640, 360)
    const skipDriver = createDynamicManifestDriver(makeTestManifest('skip-unavailable'), [
      { kind: 'external-texture', textureBinding: 5, getSource: () => readyVideo },
    ])
    const skipMat = skipDriver.factory.create(noImportStub.renderer)
    await skipMat.ready
    expect(skipMat.pipelineFor(true)).toBeNull()
    expect(skipMat.extraBindGroups?.()).toEqual([])
    expect(noImportStub.bindGroups.length).toBe(0)
    expect(importExternalVideoTexture(noImportStub.renderer.device, readyVideo)).toBeNull()
    expect(importExternalVideoTexture(stub.renderer.device, makeVideoDouble(1, 640, 360))).toBeNull()
    skipMat.dispose()
    noImportStub.renderer.dispose()
  })
})

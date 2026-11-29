import { describe, expect, it } from 'vitest'
import type { CachedPipelines, GpuRenderer } from './gpuGeometry'
import { createDynamicManifestDriver, createGpuDataTexture } from './dynamicTextures'
import type { MaterialManifest } from './manifest'
import { isManifestMaterial } from './surfaceDom'

function asGpu<T>(partial: Partial<T>): T {
  // SAFETY: test double implements only the WebGPU members exercised by dynamicTextures tests.
  return partial as T
}

function stubRenderer() {
  const createdTextures: { width: number; height: number; format: GPUTextureFormat; destroyed: boolean }[] = []
  const writes: { width: number; height: number; bytesPerRow: number; len: number }[] = []
  const bufferWrites: number[][] = []
  const bindGroupLayouts: GPUBindGroupLayoutEntry[][] = []
  const bindGroups: GPUBindGroupEntry[][] = []
  const disposeHandlers: (() => void)[] = []

  const device = asGpu<GPUDevice>({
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
  })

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
    getOrCreatePipelines: async () => ({
      color: asGpu<GPURenderPipeline>({}),
      warm: asGpu<GPURenderPipeline>({}),
    }) satisfies CachedPipelines,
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

  return { renderer, createdTextures, writes, bufferWrites, bindGroupLayouts, bindGroups }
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
})

import { describe, expect, it } from 'vitest'
import { createDynamicManifestDriver } from './dynamicTextures'
import type { MaterialManifest } from './manifest'
import { asGpu, stubRenderer } from './gpuTestDoubles'

describe('surface box uniforms', () => {
  it('writes a surface-texture slot\'s box into its uniform at bind time and keeps it through later writes', () => {
    const stub = stubRenderer()
    type Values = { readonly v: number; readonly box: readonly [number, number, number, number] }
    const manifest: MaterialManifest<Values> = {
      version: 4,
      name: 'surface-box-test',
      wgsl: '@group(0) @binding(0) var<uniform> f: vec4f;',
      sampleViewFormat: 'rgba8unorm',
      attributes: [
        { name: 'position', location: 0, format: 'float32x3', stride: 12 },
        { name: 'uv', location: 1, format: 'float32x2', stride: 8 },
      ],
      customUniforms: {
        byteSize: 32,
        initial: { v: 1, box: [0, 0, 1, 1] },
        pack(val, view, base) {
          view.setFloat32(base, val.v, true)
          val.box.forEach((n, i) => view.setFloat32(base + 16 + i * 4, n, true))
        },
      },
      cullMode: 'none',
      depthWrite: false,
      depthTest: true,
    }
    let box: readonly [number, number, number, number] | null = null
    const texture = {
      current: {
        getView: () => asGpu<GPUTextureView>({ label: 'surface' }),
        ready: () => box !== null,
        boxRect: () => box,
        captureScale: () => null,
      },
    }
    const lastWrite = () => {
      const bytes = stub.bufferWrites.at(-1) ?? []
      const view = new DataView(new Uint8Array(bytes).buffer)
      return { v: view.getFloat32(0, true), box: [0, 1, 2, 3].map((i) => view.getFloat32(16 + i * 4, true)) }
    }

    const driver = createDynamicManifestDriver(manifest, [
      { kind: 'surface-texture', textureBinding: 2, samplerBinding: 1, texture, boxUniform: 'box' },
    ])
    const mat = driver.factory.create(stub.renderer)
    driver.writeUniforms(mat, { v: 7 })
    expect(lastWrite()).toEqual({ v: 7, box: [0, 0, 1, 1] })

    box = [0.25, 0.5, 0.5, 0.25]
    const writes = stub.bufferWrites.length
    mat.extraBindGroups?.()
    expect(lastWrite()).toEqual({ v: 7, box: [0.25, 0.5, 0.5, 0.25] })
    mat.extraBindGroups?.()
    expect(stub.bufferWrites.length).toBe(writes + 1)

    driver.writeUniforms(mat, { v: 9 })
    expect(lastWrite()).toEqual({ v: 9, box: [0.25, 0.5, 0.5, 0.25] })

    expect(() => createDynamicManifestDriver(manifest, [
      // @ts-expect-error v is not a 4-float uniform
      { kind: 'surface-texture', textureBinding: 2, texture, boxUniform: 'v' },
    ])).toThrow(/"v", which is not a 4-float custom uniform/)

    mat.dispose()
    stub.renderer.dispose()
  })
})

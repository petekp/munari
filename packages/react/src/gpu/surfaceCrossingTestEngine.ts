import type { DomTextureSource } from '@munari/core'
import * as realGpuEngine from './gpuEngine'
import { asGpu } from './gpuTestDoubles'

export function makeCrossingTestEngine(
  texSpy?: {
    readonly onUpload: (gen: number, read: number) => void
    readonly uploaded: () => boolean
    readonly uploadedGen: () => number
    readonly uploadedRead: () => number
    readonly dispose?: () => void
  },
  geoDispose?: () => void,
  matDispose?: () => void,
) {
  const stubBuffer = asGpu<GPUBuffer>({})
  const stubMat: ReturnType<typeof realGpuEngine.buildSurfaceMaterial> = {
    ready: Promise.resolve(),
    isReady: () => true,
    isPending: () => false,
    usesDynamicFrameOffset: true,
    ensureBindGroup: () => null,
    pipelineFor: () => null,
    writeCustomUniforms() {},
    updateFrameUniforms() {},
    dispose: matDispose ?? (() => {}),
  }
  return {
    ...realGpuEngine,
    createGpuSurfaceTexture: () => ({
      sampler: asGpu<GPUSampler>({}),
      syncUpload(_src: DomTextureSource, gen: number, read: number) {
        texSpy?.onUpload(gen, read)
      },
      uploaded: () => texSpy?.uploaded() ?? true,
      uploadedGeneration: () => texSpy?.uploadedGen() ?? 1,
      uploadedRead: () => texSpy?.uploadedRead() ?? 1,
      view: () => asGpu<GPUTextureView>({}),
      dispose: texSpy?.dispose ?? (() => {}),
    }),
    createPlaneGeometry: () => ({
      positions: new Float32Array(12),
      uvs: new Float32Array(8),
      indices: new Uint32Array(6),
      indexCount: 6,
      vertexCount: 4,
      posBuffer: stubBuffer,
      uvBuffer: stubBuffer,
      indexBuffer: stubBuffer,
      extraBuffers: new Map(),
      bounds: { minX: -100, minY: -60, minZ: 0, maxX: 100, maxY: 60, maxZ: 0 },
      updatePositions() {},
      setExtraAttribute() {},
      dispose: geoDispose ?? (() => {}),
    }),
    buildSurfaceMaterial: () => stubMat,
    syncSurfaceMaterialSlot: () => ({ mat: stubMat, active: { isFinish: false, factory: undefined } }),
    deformGpuGeometry() {},
    resolveKeyPos: () => [0, 0, 100] as const,
  }
}

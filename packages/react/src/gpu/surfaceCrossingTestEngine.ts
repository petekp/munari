import type { CaptureEngine, DomPaintReceipt, DomTextureSource } from '@munari/core'
import * as realGpuEngine from './gpuEngine'
import { asGpu } from './gpuTestDoubles'
import type { RegisteredSurface, SurfaceFrame, ViewportState } from './host'
import type { GpuMaterial } from './webgpu'

export function makeCrossingTestEngine(
  texSpy?: {
    readonly onUpload: (gen: number, read: number, readAt: number | null) => void
    readonly uploaded: () => boolean
    readonly uploadedGen: () => number
    readonly uploadedRead: () => number
    readonly uploadedReadAt?: () => number | null
    readonly share?: (size: readonly [number, number]) => readonly [number, number]
    readonly origin?: () => readonly [number, number]
    readonly dispose?: () => void
  },
  geoDispose?: () => void,
  matDispose?: () => void,
) {
  const stubBuffer = asGpu<GPUBuffer>({})
  const stubMat: GpuMaterial = {
    ready: Promise.resolve(),
    isReady: () => true,
    isPending: () => false,
    usesDynamicFrameOffset: true,
    readsKeyLightPosition: false,
    readsKeyLight: false,
    readsCameraPosition: false,
    ensureBindGroup: () => null,
    pipelineFor: () => null,
    writeCustomUniforms() {},
    updateFrameUniforms() {},
    dispose: matDispose ?? (() => {}),
  }
  const factory = { create: () => stubMat }
  const selectSurfaceMaterial: typeof realGpuEngine.selectSurfaceMaterial = params =>
    realGpuEngine.selectSurfaceMaterial({ ...params, factory: params.factory ?? factory })
  return {
    ...realGpuEngine,
    createGpuSurfaceTexture: () => ({
      sampler: asGpu<GPUSampler>({}),
      pageSampler() { return this.sampler },
      syncUpload(_src: DomTextureSource, paint: DomPaintReceipt) {
        texSpy?.onUpload(paint.frame.generation, paint.read, paint.readAt)
      },
      uploadedPaint: () => null,
      uploaded: () => texSpy?.uploaded() ?? true,
      uploadedGeneration: () => texSpy?.uploadedGen() ?? 1,
      uploadedRead: () => texSpy?.uploadedRead() ?? 1,
      uploadedReadAt: () => texSpy?.uploadedReadAt?.() ?? null,
      share: (size: readonly [number, number]) => texSpy?.share?.(size) ?? [1, 1] as const,
      origin: () => texSpy?.origin?.() ?? [0, 0] as const,
      padded: () => false,
      content: () => null,
      view: () => asGpu<GPUTextureView>({}),
      dispose: texSpy?.dispose ?? (() => {}),
    }),
    createPlaneGeometry: () => {
      const extraBuffers = new Map<number, GPUBuffer>()
      return {
        positions: new Float32Array(12),
        uvs: new Float32Array([0, 1, 1, 1, 0, 0, 1, 0]),
        indices: new Uint32Array(6),
        indexCount: 6,
        boxIndices: { first: 0, count: 6 },
        vertexCount: 4,
        posBuffer: stubBuffer,
        uvBuffer: stubBuffer,
        indexBuffer: stubBuffer,
        extraBuffers,
        bounds: { minX: -100, minY: -60, minZ: 0, maxX: 100, maxY: 60, maxZ: 0 },
        deformed: false,
        positionsVersion: 0,
        updatePositions() {},
        drawTriangles() {},
        setExtraAttribute(slot: number, data: Float32Array<ArrayBuffer>) {
          extraBuffers.set(slot, asGpu<GPUBuffer>({ size: data.byteLength }))
        },
        dispose: geoDispose ?? (() => {}),
      }
    },
    selectSurfaceMaterial,
    deformGpuGeometry() {},
  }
}

interface CrossingCapture {
  drawTrailsPaint: boolean
  drawsBrowserPaint: boolean
  painted: boolean
  paintCount: number
  readAt: number | null
  created: number
  disposed: number
  source?: DomTextureSource
}

export function makeCrossingTestCapture(repaint: DomTextureSource['repaint']) {
  const capture: CrossingCapture = { drawTrailsPaint: false, drawsBrowserPaint: false, painted: false, paintCount: 0, readAt: null, created: 0, disposed: 0 }
  const engine: CaptureEngine = {
    name: 'snapdom',
    native: true,
    honorsSurfaceLive: true,
    available: () => true,
    refusal: 'unused',
    createSource(content, w, h) {
      capture.created += 1
      const host = document.createElement('div')
      const element = content instanceof HTMLElement ? content : document.createElement('div')
      host.append(element)
      const source: DomTextureSource = {
        sourceId: 1,
        canvas: document.createElement('canvas'),
        host,
        element,
        get drawTrailsPaint() {
          return capture.drawTrailsPaint
        },
        get drawsBrowserPaint() {
          return capture.drawsBrowserPaint
        },
        setHostPainted() {},
        repaint,
        setLive() {},
        hearInput: () => () => {},
        swapContent: (swap) => { swap(); return false },
        scale: () => 1,
        rasterScale: () => [1, 1] as const,
        size: () => [w, h] as const,
        boxStore: () => [w, h] as const,
        paintPlacement: () => ({ origin: [0, 0], pitch: [1, 1], footprint: [1, 1] }),
        paintedSize: () => [w, h] as const,
        currentPaint: () =>
          capture.painted
            ? {
                frame: { sourceId: 1, generation: capture.paintCount, at: 0 },
                paintedSize: [w, h] as const,
                anchors: { status: 'measured', boxes: {} },
                storeSize: [w, h] as const,
                boxStore: [w, h] as const,
                changesDuringPaint: 0,
                readAt: capture.readAt,
                read: capture.paintCount,
              }
            : null,
        nextRead: () => capture.paintCount,
        subscribePaint: () => () => {},
        subscribeRecut: () => () => {},
        setScale() {},
        setRasterScale() {},
        setSize: () => false,
        setPad: () => false,
        resettle() {},
        painted: () => capture.painted,
        paintCount: () => capture.paintCount,
        dispose() {
          capture.disposed += 1
          element.remove()
          host.remove()
        },
      }
      capture.source = source
      return source
    },
  }
  return { capture, engine }
}

export function drawItemsAt(surface: RegisteredSurface, viewport: ViewportState, elapsedMs: number) {
  const frame: SurfaceFrame = { dtMs: 16, elapsedMs, nowMs: elapsedMs, viewport, items: [], surfaceDrawOrder: new Set(), drewColor: new Set(), runsOnFrame: false, showsCamera: false, usesKeyLight: false }
  realGpuEngine.tickSurfaces(frame, [surface])
  return frame.items
}

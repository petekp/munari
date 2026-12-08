// Lazy dynamic GPU texture seam for `@petepetrash/munari/gpu` — binds extra
// DOM captures, procedural byte textures, and external video inputs at `@group(1)`
// with zero eager cost.
//
// The law: imported only by pages that pass extra textures, never by `Surface` or
// `SurfaceCanvas` (`instruments/payload/budgets.json` stays unchanged). Missing
// 2D views fall back to a per-device `1x1` dark pixel. Video slots resolve per
// draw task (an external slot imports, a `video-copy` slot copies a new frame)
// and swap to a render-pass-compatible fallback material, or to a transparent
// `2x2` `VideoFrame` or `1x1` texture, when they have no picture (`decisions.md #85`).
// That code sits behind a dynamic `import()` that the material's `ready` awaits, so
// a material with a video slot draws only once it has loaded.
//
// A texture lives as long as its owner: a DOM texture until its component
// unmounts, a byte texture until `dispose`. The renderer's dispose hook covers
// only a renderer that goes first. Measured 2026-12-07 in Chrome: when only
// the hook freed them, each retired distortion wave kept its incoming texture,
// 1280x900 for a page-wide wave whose empty capture still painted.
//
// Ownership: `@petepetrash/munari/gpu`.

import { createSurfacePipeline } from './surfacePipelineDepth'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { captureAvailable, createDomTextureSource, setParkedHittable, type DomTextureSource } from '@munari/core'
import {
  assertCompatibleFallbackMaterial,
  getDynamicCache,
  getOrCreateGroup1Layout,
  getOrCreateSampler,
  isVideoSlot,
  resolveFallbackDriver,
  slotSignature,
  type CreateDynamicManifestDriverOptions,
  type DynamicExternalTextureSlot,
  type DynamicManifestFallback,
  type DynamicTexture2DSlot,
  type DynamicTextureSlot,
  type DynamicVideoCopySlot,
  type DynamicVideoSlot,
  type ExternalVideoSource,
} from './externalTexture'
import { retainGpuMaterial } from './materialLifetime'
import { buildGroup1Entries, importExternalVideoTexture } from './slotBinding'
import type { VideoDrawCoordinator } from './videoDrawCoordinator'
import {
  FRAME_UNIFORM_BYTES,
  GPU_TEXTURE_USAGE,
  createGpuSurfaceTexture,
  type GpuMaterial,
  type GpuMaterialFactory,
  type GpuRenderer,
  type GpuSurfaceTexture,
} from './gpuGeometry'
import {
  withManifestUniforms,
  type ManifestUniformBuffer,
  manifestDriverMeta,
  recordPipelineMeta,
  recordedVertexStage,
  registerManifestDriverMeta,
  type ManifestDriver,
  type MaterialManifest,
} from './manifest'
import { dockSourceHost, uploadNewPaint, useCaptureRoot, useIsoLayoutEffect, type PaintUploadState } from './surfaceDom'

export {
  importExternalVideoTexture,
  type CreateDynamicManifestDriverOptions,
  type DynamicExternalTextureSlot,
  type DynamicManifestFallback,
  type DynamicTexture2DSlot,
  type DynamicTextureSlot,
  type DynamicVideoCopySlot,
  type DynamicVideoSlot,
  type ExternalVideoSource,
}

const GPU_COLOR_WRITE_ALL = 0xf

// The video draw code loads only for a material with a video slot, so a page that
// binds 2D slots never fetches it (`decisions.md #85`). A failed load is not cached,
// so the next material retries it.
let videoDrawModule: Promise<typeof import('./videoDrawCoordinator')> | null = null
function loadVideoDrawModule(): Promise<typeof import('./videoDrawCoordinator')> {
  if (videoDrawModule) return videoDrawModule
  const loading = import('./videoDrawCoordinator')
  videoDrawModule = loading
  loading.catch(() => {
    if (videoDrawModule === loading) videoDrawModule = null
  })
  return loading
}

/** Builds a dynamic `@group(1)` ManifestDriver that rebinds runtime views, per-draw external video imports and per-frame video copies. */
export function createDynamicManifestDriver<TValues>(
  manifest: MaterialManifest<TValues>,
  slots: readonly DynamicTextureSlot[],
  options?: CreateDynamicManifestDriverOptions<TValues>,
): ManifestDriver<TValues> {
  const writers = new WeakMap<GpuMaterial, (values: TValues) => void>()
  const hasVideoSlots = slots.some(isVideoSlot)
  // SAFETY: a slot list with no video slot holds only `DynamicTexture2DSlot`s.
  const slots2D = hasVideoSlots ? null : (slots as readonly DynamicTexture2DSlot[])
  const fallbackDriver = resolveFallbackDriver(manifest, hasVideoSlots, options?.fallback)
  const primaryMeta = manifestDriverMeta(manifest)

  function buildMaterial(renderer: GpuRenderer, uniforms: ManifestUniformBuffer<TValues> | null): GpuMaterial {
    const { device, format } = renderer
    const dynCache = getDynamicCache(renderer)
    const extraLocations = manifest.attributes.filter(attr => attr.location >= 2).map(attr => attr.location)
    const fallbackMat = fallbackDriver?.factory.create(renderer) ?? null
    const releaseFallback = fallbackMat && retainGpuMaterial(fallbackMat)
    try {
      if (fallbackMat && fallbackDriver) {
        assertCompatibleFallbackMaterial(manifest.name, primaryMeta, fallbackDriver, fallbackMat, extraLocations)
      }
      const customBuffer = uniforms?.buffer ?? null
      const group1Layout = getOrCreateGroup1Layout(renderer, dynCache, Boolean(customBuffer), slots)
      const samplers = slots.map((s) =>
        s.samplerBinding !== undefined ? getOrCreateSampler(renderer, dynCache, s) : null,
      )

      const vertexBuffers: GPUVertexBufferLayout[] = manifest.attributes.map((attr) => ({
        arrayStride: attr.stride,
        attributes: [{ shaderLocation: attr.location, offset: 0, format: attr.format }],
      }))
      const slotKey = slots.map(slotSignature).join(';')
      const attrKey = primaryMeta.attributesKey
      const cacheKey = `dyn|${manifest.name}|${manifest.vertexEntry ?? ''}|${manifest.fragmentEntry ?? ''}|${manifest.cullMode}|${String(manifest.depthWrite)}|${String(manifest.depthTest)}|${Boolean(customBuffer)}|${slotKey}|${Boolean(manifest.needsBackdrop)}|${attrKey}|${format}|${manifest.wgsl}`

      let colorPipe: GPURenderPipeline | null = null
      let warmPipe: GPURenderPipeline | null = null
      let built = false
      let disposed = false
      let cachedView: GPUTextureView | null = null
      let cachedSampler: GPUSampler | null = null
      let cachedFrameBuffer: GPUBuffer | null = null
      let cachedBindGroup: GPUBindGroup | null = null
      let cachedGroup1: GPUBindGroup | null = null
      const lastViews: (GPUTextureView | null)[] = slots.map(() => null)
      const videoModule = hasVideoSlots ? loadVideoDrawModule() : null
      let videoCoordinator: VideoDrawCoordinator | null = null

      const pipePromise = renderer.getOrCreatePipelines(cacheKey, async () => {
        const module = device.createShaderModule({ label: `${manifest.name}-dyn-shader`, code: manifest.wgsl })
        const layouts: GPUBindGroupLayout[] = [renderer.surfaceBindGroupLayout, group1Layout]
        if (manifest.needsBackdrop) layouts.push(renderer.backdropBindGroupLayout)
        const layout = device.createPipelineLayout({ label: `${manifest.name}-dyn-layout`, bindGroupLayouts: layouts })
        const vertex: GPUVertexState = manifest.vertexEntry ? { module, entryPoint: manifest.vertexEntry, buffers: vertexBuffers } : { module, buffers: vertexBuffers }
        recordPipelineMeta(renderer, cacheKey, { module, layout, bindGroupLayouts: layouts, vertex }, manifest)
        const makePipeline = (colorWrite: boolean) => {
          const fragmentDesc: GPUFragmentState = {
            module,
            targets: [
              {
                format,
                writeMask: colorWrite ? GPU_COLOR_WRITE_ALL : 0,
                blend: {
                  color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
                  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
                },
              },
            ],
          }
          if (manifest.fragmentEntry) fragmentDesc.entryPoint = manifest.fragmentEntry
          return createSurfacePipeline(device, manifest, colorWrite, {
            label: `${manifest.name}-dyn-${colorWrite ? 'color' : 'warm'}`,
            layout,
            vertex,
            fragment: fragmentDesc,
            primitive: { topology: 'triangle-list', cullMode: manifest.cullMode },
          })
        }
        const [color, warm] = await Promise.all([makePipeline(true), makePipeline(false)])
        return { color, warm }
      })

      const baseReady = manifest.needsBackdrop
        ? Promise.all([pipePromise, renderer.prepareBackdropBlur()]).then(([pipes]) => pipes)
        : pipePromise
      const ready = Promise.all([baseReady, fallbackMat?.ready, videoModule]).then(([pipes, , video]) => {
        if (disposed) return
        colorPipe = pipes.color
        warmPipe = pipes.warm
        if (video) {
          videoCoordinator = video.createVideoDrawCoordinator({
            renderer,
            slots,
            samplers,
            group1Layout,
            customBuffer,
            fallbackView: dynCache.fallbackView,
            transparentView: dynCache.transparentView,
            fallbackHolder: dynCache,
            fallbackMat,
          })
        }
        built = true
      })

      const extraBindGroups2D = (textureSlots: readonly DynamicTexture2DSlot[]) => {
        let changed = cachedGroup1 === null
        const resolved = textureSlots.map((s, i) => {
          let v = s.getView(renderer)
          if (!v) {
            renderer.markSamplePending()
            v = dynCache.fallbackView
          }
          if (v !== lastViews[i]) changed = true
          return v
        })
        if (changed) {
          const entries = buildGroup1Entries(slots, samplers, resolved, customBuffer)
          for (let i = 0; i < slots.length; i++) lastViews[i] = resolved[i]!
          cachedGroup1 = device.createBindGroup({ layout: group1Layout, entries })
        }
        return cachedGroup1 ? [cachedGroup1] : []
      }

      const writeUniformValues = (values: TValues) => {
        if (disposed) return
        uniforms?.write(values)
        if (fallbackMat && fallbackDriver) fallbackDriver.writeUniforms(fallbackMat, values)
      }

      const mat: GpuMaterial & { setUniforms(values: TValues): void } = {
        ready,
        isReady: () => built && (!fallbackMat || fallbackMat.isReady()),
        usesDynamicFrameOffset: true,
        needsBackdrop: Boolean(manifest.needsBackdrop),
        extraLocations,
        setUniforms: writeUniformValues,
        writeCustomUniforms() {},
        updateFrameUniforms() {},
        ensureBindGroup(view, sampler) {
          if (videoCoordinator?.activeState()?.mode === 'fallback') {
            return fallbackMat?.ensureBindGroup(view, sampler) ?? null
          }
          if (!colorPipe) return null
          const frameBuf = renderer.frameUniformBuffer
          if (cachedBindGroup && cachedView === view && cachedSampler === sampler && cachedFrameBuffer === frameBuf) {
            return cachedBindGroup
          }
          cachedView = view
          cachedSampler = sampler
          cachedFrameBuffer = frameBuf
          cachedBindGroup = device.createBindGroup({
            layout: renderer.surfaceBindGroupLayout,
            entries: [
              { binding: 0, resource: { buffer: frameBuf, offset: 0, size: FRAME_UNIFORM_BYTES } },
              { binding: 1, resource: sampler },
              { binding: 2, resource: view },
            ],
          })
          return cachedBindGroup
        },
        extraBindGroups: () => (slots2D ? extraBindGroups2D(slots2D) : (videoCoordinator?.consumeExtraBindGroups() ?? [])),
        vertexStage: () => (hasVideoSlots || disposed ? null : recordedVertexStage(renderer, cacheKey)),
        pipelineFor(colorWrite) {
          if (disposed) return null
          if (!videoCoordinator) return hasVideoSlots ? null : colorWrite ? colorPipe : warmPipe
          const state = videoCoordinator.beginPipelineDraw()
          if (state.mode === 'fallback') return fallbackMat?.pipelineFor(colorWrite) ?? null
          if (state.mode === 'skip') return null
          return colorWrite ? colorPipe : warmPipe
        },
        dispose() {
          if (disposed) return
          disposed = true
          built = false
          colorPipe = null
          warmPipe = null
          customBuffer?.destroy()
          releaseFallback?.()
          cachedBindGroup = null
          cachedGroup1 = null
          videoCoordinator?.clear()
        },
      }
      writers.set(mat, writeUniformValues)
      return mat
    } catch (error) {
      void fallbackMat?.ready.catch(() => {})
      releaseFallback?.()
      throw error
    }
  }

  const factory: GpuMaterialFactory = {
    sampleViewFormat: manifest.sampleViewFormat,
    create: renderer => withManifestUniforms(renderer.device, manifest.customUniforms, uniforms => buildMaterial(renderer, uniforms)),
  }
  return registerManifestDriverMeta(
    {
      factory,
      writeUniforms(material, values) {
        writers.get(material)?.(values)
      },
    },
    manifest,
  )
}

export interface GpuDomTextureHandle {
  readonly portal: (children: ReactNode) => ReactNode
  readonly dockRef: (el: HTMLDivElement | null) => void
  readonly getView: (renderer: GpuRenderer) => GPUTextureView | null
  readonly ready: () => boolean
  readonly refresh: () => void
}

export interface UseGpuDomTextureOptions {
  readonly size: readonly [number, number]
  readonly resolution?: number
  readonly live?: boolean
  readonly mipmaps?: boolean
  readonly format?: 'rgba8unorm-srgb' | 'rgba8unorm'
  readonly onPaint?: () => void
}

/** Captures an offscreen React DOM subtree into a GPU texture synced per GpuRenderer. */
export function useGpuDomTexture({
  size,
  resolution = 1,
  live = false,
  mipmaps = false,
  format = 'rgba8unorm-srgb',
  onPaint,
}: UseGpuDomTextureOptions): GpuDomTextureHandle {
  const captureRoot = useCaptureRoot()
  const [dockEl, setDockEl] = useState<HTMLDivElement | null>(null)
  const sourceRef = useRef<DomTextureSource | null>(null)
  const onPaintRef = useRef(onPaint)
  onPaintRef.current = onPaint
  const sizeW = size[0]
  const sizeH = size[1]

  const texMapRef = useRef(
    new Map<GpuRenderer, { tex: GpuSurfaceTexture; release: () => void } & PaintUploadState>(),
  )

  useEffect(() => {
    const textures = texMapRef.current
    return () => {
      for (const entry of textures.values()) {
        entry.release()
        entry.tex.dispose()
      }
      textures.clear()
    }
  }, [])

  useIsoLayoutEffect(() => {
    if (!captureRoot || !captureAvailable()) {
      sourceRef.current = null
      return
    }
    const source = createDomTextureSource(captureRoot, sizeW, sizeH, {
      scale: resolution,
      live,
    })
    sourceRef.current = source
    setParkedHittable(source.element, false)
    dockSourceHost(source, dockEl)
    const unsub = source.subscribePaint(() => onPaintRef.current?.())
    return () => {
      unsub()
      source.dispose()
      if (sourceRef.current === source) sourceRef.current = null
    }
    // Mount-scoped DOM capture source; updates via dedicated effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [captureRoot])

  useIsoLayoutEffect(() => {
    dockSourceHost(sourceRef.current, dockEl)
  }, [dockEl])

  useIsoLayoutEffect(() => {
    if (!captureRoot) return
    captureRoot.style.width = `${sizeW}px`
    captureRoot.style.height = `${sizeH}px`
    sourceRef.current?.setSize(sizeW, sizeH)
  }, [captureRoot, sizeW, sizeH])

  useIsoLayoutEffect(() => {
    sourceRef.current?.setScale(resolution)
  }, [resolution])

  useIsoLayoutEffect(() => {
    sourceRef.current?.setLive(live)
  }, [live])

  const getView = useCallback(
    (renderer: GpuRenderer): GPUTextureView | null => {
      const src = sourceRef.current
      if (!src) return null
      const textures = texMapRef.current
      let entry = textures.get(renderer)
      if (!entry) {
        const tex = createGpuSurfaceTexture(renderer)
        const release = renderer.onDispose(() => {
          tex.dispose()
          textures.delete(renderer)
        })
        entry = { tex, release, lastPaint: -1, extraUploads: 0, paintReadAt: null }
        textures.set(renderer, entry)
      }
      uploadNewPaint(src, entry.tex, entry, mipmaps)
      return entry.tex.uploaded() ? entry.tex.view(format) : null
    },
    [mipmaps, format],
  )

  const refresh = useCallback(() => {
    sourceRef.current?.repaint({ immediate: true })
  }, [])

  const ready = useCallback(() => Boolean(sourceRef.current?.painted()), [])

  const portal = useCallback(
    (children: ReactNode) => (captureRoot ? createPortal(children, captureRoot) : null),
    [captureRoot],
  )

  return useMemo(
    () => ({ portal, dockRef: setDockEl, getView, ready, refresh }),
    [portal, getView, ready, refresh],
  )
}

export interface GpuDataTexture {
  readonly update: (width: number, height: number, data: Uint8Array<ArrayBuffer>) => void
  readonly getView: (renderer: GpuRenderer) => GPUTextureView | null
  readonly dispose: () => void
}

/** Allocates a per-renderer byte texture (`r8unorm` or `rgba8unorm`) updated from CPU arrays. */
export function createGpuDataTexture(format: 'r8unorm' | 'rgba8unorm' = 'rgba8unorm'): GpuDataTexture {
  let latest: { readonly width: number; readonly height: number; readonly data: Uint8Array<ArrayBuffer>; readonly version: number } | null =
    null
  let versionSeq = 0
  const perRenderer = new Map<
    GpuRenderer,
    { texture: GPUTexture; view: GPUTextureView; width: number; height: number; uploadedVersion: number; release: () => void }
  >()

  const bpp = format === 'r8unorm' ? 1 : 4

  return {
    update(width, height, data) {
      versionSeq += 1
      latest = { width: Math.max(1, width), height: Math.max(1, height), data, version: versionSeq }
    },
    getView(renderer) {
      const spec = latest
      if (!spec) return null
      let slot = perRenderer.get(renderer)
      if (!slot || slot.width !== spec.width || slot.height !== spec.height) {
        slot?.texture.destroy()
        const texture = renderer.device.createTexture({
          size: [spec.width, spec.height],
          format,
          usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.COPY_DST,
        })
        const release =
          slot?.release ??
          renderer.onDispose(() => {
            perRenderer.get(renderer)?.texture.destroy()
            perRenderer.delete(renderer)
          })
        slot = { texture, view: texture.createView(), width: spec.width, height: spec.height, uploadedVersion: -1, release }
        perRenderer.set(renderer, slot)
      }
      if (slot.uploadedVersion !== spec.version) {
        renderer.device.queue.writeTexture(
          { texture: slot.texture },
          spec.data,
          { bytesPerRow: spec.width * bpp, rowsPerImage: spec.height },
          [spec.width, spec.height],
        )
        slot.uploadedVersion = spec.version
      }
      return slot.view
    },
    dispose() {
      for (const slot of perRenderer.values()) {
        slot.release()
        slot.texture.destroy()
      }
      perRenderer.clear()
    },
  }
}

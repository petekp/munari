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

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { gpuFrameEpoch, retireGpuResource } from './gpuRetire'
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
  type DynamicSurfaceTextureSlot,
} from './externalTexture'
import { retainGpuMaterial } from './materialLifetime'
import { useLatest } from '../primitives/useLatest'
import { buildGroup1Entries, importExternalVideoTexture } from './slotBinding'
import type { VideoDrawCoordinator } from './videoDrawCoordinator'
import {
  createGpuSurfaceTexture,
  rendererCanvases,
  type GpuRenderer,
  type GpuSurfaceTexture,
} from './gpuGeometry'
import { frameBindGroups } from './surfaceDrawState'
import {
  withManifestUniforms,
  type ManifestUniformBuffer,
  compileManifestPipelines,
  manifestDriverMeta,
  manifestDriver,
  manifestPipelineKey,
  type ManifestDriver,
  type ManifestMaterial,
  type MaterialManifest,
} from './manifest'
import { manifestVertexLayout } from './manifestVertexLayout'
import { dockSourceHost, uploadNewPaint, useCaptureRoot, useIsoLayoutEffect, type PaintUploadState } from './surfaceDom'
import {
  boundSlot,
  createSurfaceBoxWriter,
  surfaceBoxBindings,
  type DynamicDriverValues,
  type SurfaceBoxField,
} from './surfaceBoxUniforms'

export { createGpuDataTexture, type GpuDataTexture } from './gpuDataTexture'
export type { DynamicDriverValues, SurfaceBoxField } from './surfaceBoxUniforms'

export {
  importExternalVideoTexture,
  type CreateDynamicManifestDriverOptions,
  type DynamicExternalTextureSlot,
  type DynamicManifestFallback,
  type DynamicTexture2DSlot,
  type DynamicTextureSlot,
  type DynamicVideoCopySlot,
  type DynamicSurfaceTextureSlot,
  type DynamicVideoSlot,
  type ExternalVideoSource,
}

// The video draw code loads only for a material with a video slot, so a page that
// binds 2D slots never fetches it (`decisions.md #85`). A failed load is not cached,
// so the material's retry (manifestDownloads.ts) downloads it again.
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

/** A manifest that does not say reads the input; a fallback material reads it only when it says so. */
function readsInput(manifestReads: boolean | undefined, fallbackReads: boolean | undefined): boolean {
  return (manifestReads ?? true) || (fallbackReads ?? false)
}

/**
 * Draws a Material Manifest whose textures change while the page runs. The
 * driver fills the `boxUniform` of each `surface-texture` slot, so leave that
 * field out of the values you write.
 */
export function createDynamicManifestDriver<TValues, TBoxField extends SurfaceBoxField<TValues> = never>(
  manifest: MaterialManifest<TValues>,
  slotSpecs: readonly DynamicTextureSlot<TBoxField>[],
  options?: CreateDynamicManifestDriverOptions<TValues>,
): ManifestDriver<DynamicDriverValues<TValues, TBoxField>> {
  const slots = slotSpecs.map(boundSlot)
  const boxes = surfaceBoxBindings(manifest, slotSpecs)
  const hasVideoSlots = slots.some(isVideoSlot)
  // SAFETY: a bound slot list with no video slot holds only `DynamicTexture2DSlot`s.
  const slots2D = hasVideoSlots ? null : (slots as readonly DynamicTexture2DSlot[])
  const fallbackDriver = resolveFallbackDriver(manifest, hasVideoSlots, options?.fallback)
  const primaryMeta = manifestDriverMeta(manifest)

  function buildMaterial(
    renderer: GpuRenderer, uniforms: ManifestUniformBuffer<TValues> | null,
  ): ManifestMaterial<DynamicDriverValues<TValues, TBoxField>> {
    const { device, format } = renderer
    const dynCache = getDynamicCache(renderer)
    const { extraAttributes } = manifestVertexLayout(manifest)
    const fallbackMat = fallbackDriver?.factory.create(renderer) ?? null
    const releaseFallback = fallbackMat && retainGpuMaterial(fallbackMat)
    try {
      if (fallbackMat && fallbackDriver) {
        assertCompatibleFallbackMaterial(manifest.name, primaryMeta, fallbackDriver, fallbackMat, extraAttributes)
      }
      const customBuffer = uniforms?.buffer ?? null
      const group1Layout = getOrCreateGroup1Layout(renderer, dynCache, Boolean(customBuffer), slots)
      const samplers = slots.map((s) =>
        s.samplerBinding !== undefined ? getOrCreateSampler(renderer, dynCache, s) : null,
      )

      const slotKey = slots.map(slotSignature).join(';')
      const cacheKey = `dyn|${manifestPipelineKey(manifest, Boolean(customBuffer), slotKey, format)}`

      let built = false
      let disposed = false
      const frameGroup = frameBindGroups(renderer)
      let cachedGroup1: GPUBindGroup | null = null
      const lastViews: (GPUTextureView | null)[] = slots.map(() => null)
      let videoModule: typeof import('./videoDrawCoordinator') | null = null
      let videoCoordinator: VideoDrawCoordinator | null = null

      const pipelines = compileManifestPipelines(renderer, manifest, {
        cacheKey,
        label: `${manifest.name}-dyn`,
        group1Layout,
        loadCode: hasVideoSlots ? async () => { videoModule = await loadVideoDrawModule() } : undefined,
      })
      const ready = Promise.all([pipelines.ready, fallbackMat?.ready]).then(() => {
        if (disposed) return
        if (videoModule) {
          videoCoordinator = videoModule.createVideoDrawCoordinator({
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

      const writeAll = (values: TValues) => {
        if (disposed) return
        uniforms?.write(values)
        if (fallbackMat && fallbackDriver) fallbackDriver.writeUniforms(fallbackMat, values)
      }
      const boxWriter = createSurfaceBoxWriter<TValues, TBoxField>(boxes, manifest.customUniforms?.initial, writeAll)
      const bindGroups = () => {
        boxWriter.sync()
        return slots2D ? extraBindGroups2D(slots2D) : (videoCoordinator?.consumeExtraBindGroups() ?? [])
      }

      const mat: ManifestMaterial<DynamicDriverValues<TValues, TBoxField>> = {
        ready,
        isReady: () => built && (!fallbackMat || fallbackMat.isReady()),
        unavailable: () => pipelines.unavailable() || fallbackMat?.unavailable?.() === true,
        usesDynamicFrameOffset: true,
        needsBackdrop: Boolean(manifest.needsBackdrop),
        deformsVertices: Boolean(manifest.deformsVertices),
        readsKeyLightPosition: readsInput(manifest.readsKeyLightPosition, fallbackMat?.readsKeyLightPosition),
        readsKeyLight: readsInput(manifest.readsKeyLight, fallbackMat?.readsKeyLight),
        readsCameraPosition: readsInput(manifest.readsCameraPosition, fallbackMat?.readsCameraPosition),
        extraAttributes,
        setUniforms: boxWriter.write,
        writeCustomUniforms() {},
        updateFrameUniforms() {},
        ensureBindGroup(view, sampler) {
          if (videoCoordinator?.activeState()?.mode === 'fallback') {
            return fallbackMat?.ensureBindGroup(view, sampler) ?? null
          }
          return built ? frameGroup(view, sampler) : null
        },
        extraBindGroups: bindGroups,
        vertexStage: () => (hasVideoSlots ? null : pipelines.vertexStage()),
        shadowMask: {
          pipeline: pipelines.shadowMaskPipeline,
          failed: pipelines.shadowMaskFailed,
          bindGroups: () => {
            boxWriter.sync()
            return slots2D ? extraBindGroups2D(slots2D) : (videoCoordinator?.maskBindGroups() ?? null)
          },
        },
        pipelineFor(colorWrite) {
          if (!built) return null
          if (!videoCoordinator) return hasVideoSlots ? null : pipelines.pipelineFor(colorWrite)
          const state = videoCoordinator.beginPipelineDraw()
          if (state.mode === 'fallback') return fallbackMat?.pipelineFor(colorWrite) ?? null
          if (state.mode === 'skip') return null
          return pipelines.pipelineFor(colorWrite)
        },
        dispose() {
          if (disposed) return
          disposed = true
          built = false
          pipelines.dispose()
          retireGpuResource(renderer.device, customBuffer)
          releaseFallback?.()
          cachedGroup1 = null
          videoCoordinator?.clear()
        },
      }
      return mat
    } catch (error) {
      void fallbackMat?.ready.catch(() => {})
      releaseFallback?.()
      throw error
    }
  }

  return manifestDriver(manifest, (renderer) =>
    withManifestUniforms(renderer.device, manifest.customUniforms, (uniforms) => buildMaterial(renderer, uniforms)))
}

export interface GpuDomTextureHandle {
  readonly portal: (children: ReactNode) => ReactNode
  readonly dockRef: (el: HTMLDivElement | null) => void
  /**
   * The newest finished paint, uploaded for `renderer`. After `size` changes,
   * this is the paint at the old size until a capture at the new size finishes.
   */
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
  /**
   * Called when the texture has new pixels, so a canvas that draws on demand
   * can ask for a frame. snapDOM also calls it when the text caret moves or
   * blinks.
   */
  readonly onPaint?: () => void
}

/**
 * Captures React content, rendered offscreen through `portal`, into a GPU
 * texture for each renderer that asks.
 */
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
  const onPaintRef = useLatest(onPaint)
  const sizeW = size[0]
  const sizeH = size[1]

  const texMapRef = useRef(
    new Map<
      GpuRenderer,
      { tex: GpuSurfaceTexture; release: () => void; uploadedEpoch: number } & PaintUploadState
    >(),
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
    const notify = () => onPaintRef.current?.()
    const unsub = source.subscribePaint(notify)
    const unsubRetouches = source.retouches?.subscribe(notify)
    return () => {
      unsub()
      unsubRetouches?.()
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
        entry = { tex, release, uploadedEpoch: -1, lastPaint: -1, extraUploads: 0 }
        textures.set(renderer, entry)
      }
      const epoch = gpuFrameEpoch(renderer.device)
      const hasNewPaint = src.painted() && src.paintCount() !== entry.lastPaint
      const hasNewRetouch = src.painted() && src.retouches?.count() !== entry.retouches
      if (epoch < 0 || entry.uploadedEpoch !== epoch || hasNewPaint || hasNewRetouch) {
        uploadNewPaint(src, entry.tex, entry, mipmaps)
        entry.uploadedEpoch = epoch
      }
      if (src.retouches) {
        renderer.onSamplingDrawComplete(({ colorWritten }) => {
          if (colorWritten) src.retouches?.shown(rendererCanvases.get(renderer))
        })
      }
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

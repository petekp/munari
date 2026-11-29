// Lazy dynamic GPU texture seam for `@petepetrash/munari/gpu` — binds extra
// DOM captures and procedural byte textures at `@group(1)` with zero eager cost.
//
// The law: imported only by pages that pass extra textures, never by `Surface` or
// `SurfaceCanvas` (`instruments/payload/budgets.json` stays unchanged). Missing
// views fall back to a per-device `1x1` dark pixel so frame-0 pipelines never fail.
//
// Ownership: `@petepetrash/munari/gpu`.

import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { captureAvailable, createDomTextureSource, type DomTextureSource } from '@munari/core'
import {
  FRAME_UNIFORM_BYTES,
  GPU_BUFFER_USAGE,
  GPU_TEXTURE_USAGE,
  createGpuSurfaceTexture,
  type GpuMaterial,
  type GpuMaterialFactory,
  type GpuRenderer,
  type GpuSurfaceTexture,
} from './gpuGeometry'
import type { ManifestDriver, MaterialManifest } from './manifest'
import { dockSourceHost, useCaptureRoot, useIsoLayoutEffect } from './surfaceDom'

const GPU_SHADER_STAGE_VF = 0x3
const GPU_COLOR_WRITE_ALL = 0xf

export interface DynamicTextureSlot {
  readonly textureBinding: number
  readonly samplerBinding?: number
  readonly filter?: 'linear' | 'nearest'
  readonly mipmapFilter?: 'linear' | 'nearest'
  readonly addressMode?: 'clamp-to-edge' | 'repeat' | 'mirror-repeat'
  readonly getView: (renderer: GpuRenderer) => GPUTextureView | null
}

interface DeviceDynamicCache {
  readonly layouts: Map<string, GPUBindGroupLayout>
  readonly samplers: Map<string, GPUSampler>
  readonly fallbackTex: GPUTexture
  readonly fallbackView: GPUTextureView
}

const deviceDynamicCaches = new WeakMap<GPUDevice, DeviceDynamicCache>()

function getDynamicCache(renderer: GpuRenderer): DeviceDynamicCache {
  let cache = deviceDynamicCaches.get(renderer.device)
  if (!cache) {
    const fallbackTex = renderer.device.createTexture({
      size: [1, 1],
      format: 'rgba8unorm',
      usage: GPU_TEXTURE_USAGE.TEXTURE_BINDING | GPU_TEXTURE_USAGE.COPY_DST,
    })
    renderer.device.queue.writeTexture(
      { texture: fallbackTex },
      new Uint8Array([18, 20, 24, 255]),
      { bytesPerRow: 4, rowsPerImage: 1 },
      [1, 1],
    )
    cache = {
      layouts: new Map(),
      samplers: new Map(),
      fallbackTex,
      fallbackView: fallbackTex.createView(),
    }
    const target = cache
    renderer.onDispose(() => {
      target.fallbackTex.destroy()
      target.layouts.clear()
      target.samplers.clear()
      deviceDynamicCaches.delete(renderer.device)
    })
    deviceDynamicCaches.set(renderer.device, cache)
  }
  return cache
}

function getOrCreateGroup1Layout(
  renderer: GpuRenderer,
  cache: DeviceDynamicCache,
  hasUniforms: boolean,
  slots: readonly DynamicTextureSlot[],
): GPUBindGroupLayout {
  const key = `${hasUniforms}|${slots.map((s) => `${s.textureBinding}:${s.samplerBinding ?? ''}`).join(',')}`
  let layout = cache.layouts.get(key)
  if (!layout) {
    const entries: GPUBindGroupLayoutEntry[] = []
    if (hasUniforms) {
      entries.push({ binding: 0, visibility: GPU_SHADER_STAGE_VF, buffer: { type: 'uniform', hasDynamicOffset: false } })
    }
    for (const s of slots) {
      if (s.samplerBinding !== undefined) {
        entries.push({ binding: s.samplerBinding, visibility: GPU_SHADER_STAGE_VF, sampler: { type: 'filtering' } })
      }
      entries.push({
        binding: s.textureBinding,
        visibility: GPU_SHADER_STAGE_VF,
        texture: { sampleType: 'float', viewDimension: '2d' },
      })
    }
    layout = renderer.device.createBindGroupLayout({ entries })
    cache.layouts.set(key, layout)
  }
  return layout
}

function getOrCreateSampler(renderer: GpuRenderer, cache: DeviceDynamicCache, slot: DynamicTextureSlot): GPUSampler {
  const filter = slot.filter ?? 'linear'
  const mipmapFilter = slot.mipmapFilter ?? 'linear'
  const addr = slot.addressMode ?? 'clamp-to-edge'
  const key = `${filter}|${mipmapFilter}|${addr}`
  let sampler = cache.samplers.get(key)
  if (!sampler) {
    sampler = renderer.device.createSampler({
      magFilter: filter,
      minFilter: filter,
      mipmapFilter,
      addressModeU: addr,
      addressModeV: addr,
    })
    cache.samplers.set(key, sampler)
  }
  return sampler
}

/** Builds a dynamic `@group(1)` ManifestDriver that rebinds external views whenever they update. */
export function createDynamicManifestDriver<TValues>(
  manifest: MaterialManifest<TValues>,
  slots: readonly DynamicTextureSlot[],
): ManifestDriver<TValues> {
  const writers = new WeakMap<GpuMaterial, (values: TValues) => void>()

  const factory: GpuMaterialFactory = {
    sampleViewFormat: manifest.sampleViewFormat,
    create(renderer) {
      const { device, format } = renderer
      const dynCache = getDynamicCache(renderer)
      const customSpec = manifest.customUniforms
      const bufSize = customSpec ? Math.max(16, Math.ceil(customSpec.byteSize / 16) * 16) : 0
      const staging = bufSize > 0 ? new ArrayBuffer(bufSize) : null
      const stagingView = staging ? new DataView(staging) : null
      const customBuffer =
        bufSize > 0
          ? device.createBuffer({
              size: bufSize,
              usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
            })
          : null

      if (customSpec && staging && stagingView && customBuffer) {
        customSpec.pack(customSpec.initial, stagingView, 0)
        device.queue.writeBuffer(customBuffer, 0, staging)
      }

      const group1Layout = getOrCreateGroup1Layout(renderer, dynCache, Boolean(customBuffer), slots)
      const samplers = slots.map((s) =>
        s.samplerBinding !== undefined ? getOrCreateSampler(renderer, dynCache, s) : null,
      )

      const vertexBuffers: GPUVertexBufferLayout[] = manifest.attributes.map((attr) => ({
        arrayStride: attr.stride,
        attributes: [{ shaderLocation: attr.location, offset: 0, format: attr.format }],
      }))
      const extraLocations = manifest.attributes.filter((attr) => attr.location >= 2).map((attr) => attr.location)
      const slotKey = slots.map((s) => `${s.textureBinding}:${s.samplerBinding ?? ''}`).join(';')
      const attrKey = manifest.attributes.map((a) => `${a.location}:${a.format}:${a.stride}`).join(',')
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

      const pipePromise = renderer.getOrCreatePipelines(cacheKey, async () => {
        const module = device.createShaderModule({ label: `${manifest.name}-dyn-shader`, code: manifest.wgsl })
        const layouts: GPUBindGroupLayout[] = [renderer.surfaceBindGroupLayout, group1Layout]
        if (manifest.needsBackdrop) layouts.push(renderer.backdropBindGroupLayout)
        const layout = device.createPipelineLayout({ label: `${manifest.name}-dyn-layout`, bindGroupLayouts: layouts })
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
          return device.createRenderPipelineAsync({
            label: `${manifest.name}-dyn-${colorWrite ? 'color' : 'warm'}`,
            layout,
            vertex: manifest.vertexEntry
              ? { module, entryPoint: manifest.vertexEntry, buffers: vertexBuffers }
              : { module, buffers: vertexBuffers },
            fragment: fragmentDesc,
            primitive: { topology: 'triangle-list', cullMode: manifest.cullMode },
            depthStencil: {
              format: 'depth24plus',
              depthWriteEnabled: colorWrite && manifest.depthWrite,
              depthCompare: manifest.depthTest ? 'less-equal' : 'always',
            },
          })
        }
        const [color, warm] = await Promise.all([makePipeline(true), makePipeline(false)])
        return { color, warm }
      })

      const ready = (
        manifest.needsBackdrop
          ? Promise.all([pipePromise, renderer.prepareBackdropBlur()]).then(([pipes]) => pipes)
          : pipePromise
      ).then((pipes) => {
        if (disposed) return
        colorPipe = pipes.color
        warmPipe = pipes.warm
        built = true
      })

      const extraBindGroups = () => {
        let changed = cachedGroup1 === null
        const resolved = slots.map((s, i) => {
          const v = s.getView(renderer) ?? dynCache.fallbackView
          if (v !== lastViews[i]) changed = true
          return v
        })
        if (changed) {
          const entries: GPUBindGroupEntry[] = []
          if (customBuffer) entries.push({ binding: 0, resource: { buffer: customBuffer } })
          for (let i = 0; i < slots.length; i++) {
            const s = slots[i]!
            const samp = samplers[i]
            if (s.samplerBinding !== undefined && samp) {
              entries.push({ binding: s.samplerBinding, resource: samp })
            }
            entries.push({ binding: s.textureBinding, resource: resolved[i]! })
            lastViews[i] = resolved[i]!
          }
          cachedGroup1 = device.createBindGroup({ layout: group1Layout, entries })
        }
        return cachedGroup1 ? [cachedGroup1] : []
      }

      const writeUniformValues = (values: TValues) => {
        if (!customSpec || !staging || !stagingView || !customBuffer) return
        customSpec.pack(values, stagingView, 0)
        device.queue.writeBuffer(customBuffer, 0, staging)
      }

      const mat: GpuMaterial & { setUniforms(values: TValues): void } = {
        ready,
        isReady: () => built,
        usesDynamicFrameOffset: true,
        needsBackdrop: Boolean(manifest.needsBackdrop),
        extraLocations,
        setUniforms: writeUniformValues,
        writeCustomUniforms() {},
        updateFrameUniforms() {},
        ensureBindGroup(view, sampler) {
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
        extraBindGroups,
        pipelineFor: (colorWrite) => (colorWrite ? colorPipe : warmPipe),
        dispose() {
          disposed = true
          customBuffer?.destroy()
          cachedBindGroup = null
          cachedGroup1 = null
        },
      }
      writers.set(mat, writeUniformValues)
      return mat
    },
  }

  return {
    factory,
    writeUniforms(material, values) {
      writers.get(material)?.(values)
    },
  }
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
    new WeakMap<GpuRenderer, { tex: GpuSurfaceTexture; lastPaint: number; extraUploads: number }>(),
  )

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
      let entry = texMapRef.current.get(renderer)
      if (!entry) {
        const tex = createGpuSurfaceTexture(renderer)
        entry = { tex, lastPaint: -1, extraUploads: 0 }
        texMapRef.current.set(renderer, entry)
        renderer.onDispose(() => tex.dispose())
      }
      const count = src.paintCount()
      if (src.painted() && count !== entry.lastPaint) {
        entry.lastPaint = count
        entry.extraUploads = src.drawTrailsPaint ? 1 : 0
        const paint = src.currentPaint()
        if (paint) entry.tex.syncUpload(src, paint.frame.generation, paint.read, mipmaps)
      } else if (entry.extraUploads > 0) {
        entry.extraUploads -= 1
        const paint = src.currentPaint()
        if (paint) entry.tex.syncUpload(src, paint.frame.generation, paint.read, mipmaps)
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
  const perRenderer = new WeakMap<
    GpuRenderer,
    { texture: GPUTexture; view: GPUTextureView; width: number; height: number; uploadedVersion: number }
  >()
  const owned: GPUTexture[] = []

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
        owned.push(texture)
        if (!slot) renderer.onDispose(() => texture.destroy())
        slot = { texture, view: texture.createView(), width: spec.width, height: spec.height, uploadedVersion: -1 }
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
      for (const tex of owned) tex.destroy()
      owned.length = 0
    },
  }
}

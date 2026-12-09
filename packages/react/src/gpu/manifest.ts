// Material Manifest contract and zero-dependency runtime builder — runs
// precompiled `*.material.gen.ts` modules with zero TypeGPU runtime code.
//
// The law: authoring happens in TypeScript/TypeGPU via `munari compile`, which
// lowers shaders into static WGSL + DataView packers wrapped by `MaterialManifest`.
// At runtime, `createManifestMaterial` builds both the color pass and write-free
// warmup pipeline asynchronously (`decisions.md #76`), binds `@group(0)` with the
// shared dynamic frame ring, `@group(1)` with per-instance custom uniforms, and
// `@group(2)` when `needsBackdrop` is true.
//
// Ownership: `packages/cli` generates `MaterialManifest` objects; this module
// executes them on `GpuRenderer` and supplies `unlitSurfaceManifest` as default.

import { createSurfacePipeline } from './surfacePipelineDepth'
import { SHADOW_MASK_FRAG_WGSL, SHADOW_MASK_TARGET } from './surfaceShadowConstants'
import {
  DEFAULT_UNLIT_SURFACE_WGSL,
  FRAME_UNIFORM_BYTES,
  type GpuMaterial,
  type GpuMaterialFactory,
  type GpuRenderer,
  type StaticTexturePayload,
} from './webgpu'
import type { SurfaceVertexStage } from './gpuDrawTypes'

const GPU_BUFFER_USAGE = {
  UNIFORM: 0x0040,
  COPY_DST: 0x0008,
} as const

const GPU_COLOR_WRITE_ALL = 0xf
const maskFragCache = new WeakMap<GPUDevice, GPUShaderModule>()
function getMaskFragmentModule(device: GPUDevice): GPUShaderModule {
  let mod = maskFragCache.get(device)
  if (!mod) {
    mod = device.createShaderModule({ label: 'munari-shadow-mask-frag', code: SHADOW_MASK_FRAG_WGSL })
    maskFragCache.set(device, mod)
  }
  return mod
}

interface CompiledProgram {
  readonly module: GPUShaderModule
  readonly layout: GPUPipelineLayout
  readonly bindGroupLayouts: readonly GPUBindGroupLayout[]
  readonly vertex: GPUVertexState
}

interface CompiledPipelineMeta extends CompiledProgram {
  readonly stage: SurfaceVertexStage
}

const manifestPipelineMeta = new WeakMap<GpuRenderer, Map<string, CompiledPipelineMeta>>()

/** Records a program's module and layouts under its pipeline cache key, so every material that shares the program shares one vertex stage. */
export function recordPipelineMeta(renderer: GpuRenderer, key: string, program: CompiledProgram, manifest: Pick<MaterialManifest, 'depthTest' | 'cullMode'>): void {
  let map = manifestPipelineMeta.get(renderer)
  if (!map) {
    map = new Map()
    manifestPipelineMeta.set(renderer, map)
  }
  const { device } = renderer
  const stage: SurfaceVertexStage = {
    key,
    bindGroupLayouts: program.bindGroupLayouts,
    pipeline: (layout, fragment, colorWrite, label) =>
      createSurfacePipeline(device, { depthTest: manifest.depthTest, depthWrite: false }, colorWrite, {
        label, layout, fragment, vertex: program.vertex, primitive: { topology: 'triangle-list', cullMode: manifest.cullMode },
      }),
  }
  map.set(key, { ...program, stage })
}

/** The vertex stage recorded for `key`, once its program's module exists. */
export function recordedVertexStage(renderer: GpuRenderer, key: string): SurfaceVertexStage | undefined {
  return manifestPipelineMeta.get(renderer)?.get(key)?.stage
}

export type ManifestStaticTextureData = StaticTexturePayload

export type ManifestAddressMode = 'clamp-to-edge' | 'repeat' | 'mirror-repeat'
export type ManifestVertexFormat = 'float32' | 'float32x2' | 'float32x3' | 'float32x4'
export type ManifestCullMode = 'none' | 'front' | 'back'

export interface ManifestStaticTexture {
  readonly name: string
  readonly cacheKey: string
  readonly textureBinding: number
  readonly samplerBinding?: number
  readonly filter?: 'linear' | 'nearest'
  readonly addressMode?: ManifestAddressMode
  readonly load: () => Promise<ManifestStaticTextureData> | ManifestStaticTextureData
}

export interface ManifestAttribute {
  readonly name: string
  readonly location: number
  readonly format: ManifestVertexFormat
  readonly stride: number
}

export interface ManifestUniformSpec<TValues> {
  readonly byteSize: number
  readonly initial: TValues
  readonly pack: (values: TValues, view: DataView, byteOffset: number) => void
}

export interface MaterialManifest<TValues = Record<string, never>> {
  readonly version?: 1 | 2
  readonly sourceHash?: string
  readonly name: string
  readonly wgsl: string
  readonly vertexEntry?: string
  readonly fragmentEntry?: string
  readonly sampleViewFormat: 'rgba8unorm' | 'rgba8unorm-srgb'
  readonly attributes: readonly ManifestAttribute[]
  readonly customUniforms: ManifestUniformSpec<TValues> | null
  readonly staticTextures?: readonly ManifestStaticTexture[]
  readonly cullMode: ManifestCullMode
  readonly depthWrite: boolean
  readonly depthTest: boolean
  readonly needsBackdrop?: boolean
  readonly animated?: boolean
  readonly deformsVertices?: boolean
}

export interface ManifestMaterial<TValues = Record<string, never>> extends GpuMaterial {
  readonly setUniforms: (values: TValues) => void
}

export interface ManifestDriver<TValues> {
  readonly factory: GpuMaterialFactory
  readonly writeUniforms: (material: GpuMaterial, values: TValues) => void
}

export const unlitSurfaceManifest: MaterialManifest = {
  name: 'unlit-surface',
  wgsl: DEFAULT_UNLIT_SURFACE_WGSL,
  vertexEntry: 'vsMain',
  fragmentEntry: 'fsMain',
  sampleViewFormat: 'rgba8unorm',
  attributes: [
    { name: 'position', location: 0, format: 'float32x3', stride: 12 },
    { name: 'uv', location: 1, format: 'float32x2', stride: 8 },
  ],
  customUniforms: null,
  cullMode: 'none',
  depthWrite: false,
  depthTest: true,
  needsBackdrop: false,
  animated: false,
}

const materialPrograms = new WeakMap<GpuMaterial, string>()

export function usesUnlitSurfaceShader(material: GpuMaterial): boolean {
  return materialPrograms.get(material) === DEFAULT_UNLIT_SURFACE_WGSL
}

export interface ManifestUniformBuffer<T> {
  readonly buffer: GPUBuffer
  write(values: T): void
}

export function withManifestUniforms<T, R>(
  device: GPUDevice, spec: ManifestUniformSpec<T> | null, build: (uniforms: ManifestUniformBuffer<T> | null) => R,
): R {
  if (!spec) return build(null)
  const bytes = new ArrayBuffer(Math.max(16, Math.ceil(spec.byteSize / 16) * 16))
  const view = new DataView(bytes)
  spec.pack(spec.initial, view, 0)
  const buffer = device.createBuffer({ size: bytes.byteLength, usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST })
  try {
    device.queue.writeBuffer(buffer, 0, bytes)
    return build({ buffer, write(values) {
      spec.pack(values, view, 0)
      device.queue.writeBuffer(buffer, 0, bytes)
    } })
  } catch (error) {
    buffer.destroy()
    throw error
  }
}

export function createManifestMaterial<TValues>(
  renderer: GpuRenderer,
  manifest: MaterialManifest<TValues>,
): ManifestMaterial<TValues> {
  return withManifestUniforms(renderer.device, manifest.customUniforms, uniforms => buildManifestMaterial(renderer, manifest, uniforms))
}

function buildManifestMaterial<TValues>(
  renderer: GpuRenderer, manifest: MaterialManifest<TValues>, uniforms: ManifestUniformBuffer<TValues> | null,
): ManifestMaterial<TValues> {
  const { device, format } = renderer
  const customBuffer = uniforms?.buffer ?? null
  const vertexBuffers: GPUVertexBufferLayout[] = manifest.attributes.map((attr) => ({
    arrayStride: attr.stride,
    attributes: [{ shaderLocation: attr.location, offset: 0, format: attr.format }],
  }))
  const extraLocations = manifest.attributes
    .filter((attr) => attr.location >= 2)
    .map((attr) => attr.location)

  const staticSpecs = manifest.staticTextures ?? []
  const staticKey = staticSpecs
    .map((s) => `${s.cacheKey}@${s.textureBinding}:${s.samplerBinding ?? ''}`)
    .join(';')
  const attrKey = manifest.attributes.map((a) => `${a.location}:${a.format}:${a.stride}`).join(',')
  const cacheKey = `${manifest.name}|${manifest.vertexEntry ?? ''}|${manifest.fragmentEntry ?? ''}|${manifest.cullMode}|${String(manifest.depthWrite)}|${String(manifest.depthTest)}|${Boolean(customBuffer)}|${staticKey}|${Boolean(manifest.needsBackdrop)}|${attrKey}|${format}|${manifest.wgsl}`

  let colorPipe: GPURenderPipeline | null = null
  let warmPipe: GPURenderPipeline | null = null
  let shadowMaskPipe: GPURenderPipeline | null = null
  let shadowMaskRequested = false
  let shadowMaskFailed = false
  let built = false
  let disposed = false
  let cachedView: GPUTextureView | null = null
  let cachedSampler: GPUSampler | null = null
  let cachedFrameBuffer: GPUBuffer | null = null
  let cachedBindGroup: GPUBindGroup | null = null
  const deformsVertices = Boolean(manifest.deformsVertices)

  const hasStatic = staticSpecs.length > 0
  let customBindGroup: GPUBindGroup | null =
    customBuffer && !hasStatic
      ? device.createBindGroup({
          layout: renderer.customBindGroupLayout,
          entries: [{ binding: 0, resource: { buffer: customBuffer } }],
        })
      : null

  const compilePipelines = (group1Layout: GPUBindGroupLayout | null) =>
    renderer.getOrCreatePipelines(cacheKey, async () => {
      const module = device.createShaderModule({ label: `${manifest.name}-shader`, code: manifest.wgsl })
      const bindGroupLayouts: GPUBindGroupLayout[] = [renderer.surfaceBindGroupLayout]
      if (group1Layout || manifest.needsBackdrop) {
        bindGroupLayouts.push(group1Layout ?? renderer.emptyBindGroupLayout)
      }
      if (manifest.needsBackdrop) {
        bindGroupLayouts.push(renderer.backdropBindGroupLayout)
      }
      const pipelineLayout = device.createPipelineLayout({
        label: `${manifest.name}-layout`,
        bindGroupLayouts,
      })
      const vertexDesc: GPUVertexState = manifest.vertexEntry
        ? { module, entryPoint: manifest.vertexEntry, buffers: vertexBuffers }
        : { module, buffers: vertexBuffers }
      recordPipelineMeta(renderer, cacheKey, { module, layout: pipelineLayout, bindGroupLayouts, vertex: vertexDesc }, manifest)

      const makePipeline = (colorWrite: boolean) => {

        const targets: GPUColorTargetState[] = [
          {
            format,
            writeMask: colorWrite ? GPU_COLOR_WRITE_ALL : 0,
            blend: {
              color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            },
          },
        ]
        const fragmentDesc: GPUFragmentState = manifest.fragmentEntry
          ? { module, entryPoint: manifest.fragmentEntry, targets }
          : { module, targets }

        return createSurfacePipeline(device, manifest, colorWrite, {
          label: `${manifest.name}-${colorWrite ? 'color' : 'warm'}`,
          layout: pipelineLayout,
          vertex: vertexDesc,
          fragment: fragmentDesc,
          primitive: { topology: 'triangle-list', cullMode: manifest.cullMode },
        })
      }

      const [color, warm] = await Promise.all([makePipeline(true), makePipeline(false)])
      return { color, warm }
    })

  const pipePromise = hasStatic
    ? import('./staticTextures')
        .then(({ resolveStaticGroup1 }) => resolveStaticGroup1(renderer, customBuffer, staticSpecs))
        .then(async (group1) => {
          customBindGroup = group1.bindGroup
          return compilePipelines(group1.layout)
        })
    : compilePipelines(customBuffer ? renderer.customBindGroupLayout : null)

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

  const extraBindGroups = (() => {
    if (!customBuffer && !hasStatic && !manifest.needsBackdrop) return undefined
    return () => [customBindGroup ?? renderer.emptyBindGroup]
  })()

  const builtMeta = () => (built ? manifestPipelineMeta.get(renderer)?.get(cacheKey) ?? null : null)

  const ensureShadowMaskPipeline = (onReady?: () => void): GPURenderPipeline | null => {
    if (shadowMaskPipe) return shadowMaskPipe
    const meta = builtMeta()
    if (shadowMaskRequested || shadowMaskFailed || !meta) return null
    shadowMaskRequested = true
    void renderer
      .getOrCreatePipelines(`mask:${cacheKey}`, async () => {
        const pipe = await device.createRenderPipelineAsync({
          label: `${manifest.name}-shadow-mask`,
          layout: meta.layout,
          vertex: meta.vertex,
          fragment: {
            module: getMaskFragmentModule(device),
            entryPoint: 'fsShadowMask',
            targets: [SHADOW_MASK_TARGET],
          },
          primitive: { topology: 'triangle-list', cullMode: 'none' },
        })
        return { color: pipe, warm: pipe }
      })
      .then(
        (pipes) => {
          if (!disposed) {
            shadowMaskPipe = pipes.color
            onReady?.()
          }
        },
        () => {
          shadowMaskFailed = true
          if (!disposed) onReady?.()
        },
      )
    return null
  }

  const material: ManifestMaterial<TValues> = {
    ready,
    isReady: () => built,
    usesDynamicFrameOffset: true,
    needsBackdrop: Boolean(manifest.needsBackdrop),
    deformsVertices,
    extraLocations,
    setUniforms(values: TValues) {
      if (!disposed) uniforms?.write(values)
    },
    writeCustomUniforms() {
      // Manifest materials write typed structs via setUniforms / driver.writeUniforms.
    },
    updateFrameUniforms() {
      // Dynamic-offset frame uniforms are written per draw slot in renderer.render().
    },
    ensureBindGroup(view, sampler) {
      if (!colorPipe) return null
      const frameBuf = renderer.frameUniformBuffer
      if (
        cachedBindGroup &&
        cachedView === view &&
        cachedSampler === sampler &&
        cachedFrameBuffer === frameBuf
      ) {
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
    getShadowMaskPipeline: ensureShadowMaskPipeline,
    vertexStage: () => (disposed ? null : recordedVertexStage(renderer, cacheKey)),
    dispose() {
      if (disposed) return
      disposed = true
      built = false
      colorPipe = null
      warmPipe = null
      shadowMaskPipe = null
      customBuffer?.destroy()
      cachedBindGroup = null
    },
  }
  materialPrograms.set(material, manifest.wgsl)
  return material
}

export type ManifestMetaSource = Pick<MaterialManifest<never>, 'sampleViewFormat' | 'needsBackdrop' | 'attributes'>

export interface ManifestDriverMeta {
  readonly sampleViewFormat: 'rgba8unorm-srgb' | 'rgba8unorm'
  readonly needsBackdrop: boolean
  readonly attributesKey: string
}

const manifestDriverMetaMap = new WeakMap<GpuMaterialFactory, ManifestDriverMeta>()

export function manifestDriverMeta(manifest: ManifestMetaSource): ManifestDriverMeta {
  return {
    sampleViewFormat: manifest.sampleViewFormat ?? 'rgba8unorm-srgb',
    needsBackdrop: Boolean(manifest.needsBackdrop),
    attributesKey: manifest.attributes.map((a) => `${a.location}:${a.format}:${a.stride}`).join(','),
  }
}

export function registerManifestDriverMeta<TValues>(
  driver: ManifestDriver<TValues>,
  manifest: MaterialManifest<TValues>,
): ManifestDriver<TValues> {
  manifestDriverMetaMap.set(driver.factory, manifestDriverMeta(manifest))
  return driver
}

export function getManifestDriverMeta(factory: GpuMaterialFactory): ManifestDriverMeta | undefined {
  return manifestDriverMetaMap.get(factory)
}

export function createManifestDriver<TValues>(
  manifest: MaterialManifest<TValues>,
): ManifestDriver<TValues> {
  const writers = new WeakMap<GpuMaterial, (values: TValues) => void>()
  const factory: GpuMaterialFactory = {
    sampleViewFormat: manifest.sampleViewFormat,
    create: (renderer) => {
      const mat = createManifestMaterial(renderer, manifest)
      writers.set(mat, mat.setUniforms)
      return mat
    },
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

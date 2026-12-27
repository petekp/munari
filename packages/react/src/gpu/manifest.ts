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
// Code or a static texture that fails to download is tried again until it
// arrives, and `ready` waits for it. A layout, a shader or a pipeline that
// fails rejects `ready`, since a second try would fail the same way.
//
// Ownership: `packages/cli` generates `MaterialManifest` objects; this module
// executes them on `GpuRenderer` and supplies `unlitSurfaceManifest` as default.

import { createSurfacePipeline } from './surfacePipelineDepth'
import { SHADOW_MASK_FRAG_WGSL, SHADOW_MASK_TARGET } from './surfaceShadowConstants'
import {
  DEFAULT_UNLIT_SURFACE_WGSL,
  type GpuMaterial,
  type GpuMaterialFactory,
  type GpuRenderer,
  type StaticTexturePayload,
} from './webgpu'
import type { SurfaceVertexStage } from './gpuDrawTypes'
import { frameBindGroups, PREMULTIPLIED_BLEND } from './surfaceDrawState'
import { attributesKey, manifestVertexLayout } from './manifestVertexLayout'
import { startMaterialDownloads, type MakeGroup1Layout } from './manifestDownloads'
import { GPU_BUFFER_USAGE_COPY_DST, GPU_BUFFER_USAGE_UNIFORM, GPU_COLOR_WRITE_ALL } from './gpuConstants'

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
  /** 'plane' when the Surface fills the attribute with its plane's directions; otherwise the scene sets it. */
  readonly source?: 'plane'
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
  /**
   * Whether the shader reads `keyPos`, which moves when the page scrolls the
   * canvas. `munari compile` records it. When absent it counts as true, so the
   * canvas redraws on such a scroll.
   */
  readonly readsKeyLightPosition?: boolean
  /**
   * Whether the shader reads the key light's place, size or color. `munari compile` records it. When
   * absent it counts as true, so the canvas redraws whenever a
   * `createSurfaceLight()` light changes.
   */
  readonly readsKeyLight?: boolean
  /** Values for the fragment stage's WGSL `override` constants. Manifests that differ only here build a pipeline each. */
  readonly constants?: Readonly<Record<string, number>>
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
  const buffer = device.createBuffer({ size: bytes.byteLength, usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST })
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

/** A manifest program's pipelines: color, write-free warm-up and, on request, the shadow mask the silhouette shadow draws with. */
export interface ManifestPipelines {
  /** Settles once the color and warm-up pipelines exist, with the backdrop blur or the plane's directions a material reads. */
  readonly ready: Promise<void>
  /** Whether a download the program needs failed and has yet to arrive. */
  readonly unavailable: () => boolean
  readonly pipelineFor: (colorWrite: boolean) => GPURenderPipeline | null
  /** The program's vertex stage drawing coverage into the shadow mask; null until it compiles, then `onReady` runs. */
  readonly shadowMaskPipeline: (onReady?: () => void) => GPURenderPipeline | null
  /** Whether the shadow mask's compile failed, after which `shadowMaskPipeline` stays null. */
  readonly shadowMaskFailed: () => boolean
  readonly vertexStage: () => SurfaceVertexStage | null | undefined
  readonly dispose: () => void
}

export interface ManifestProgramSpec {
  /** The renderer pipeline cache key; equal keys share one program. */
  readonly cacheKey: string
  readonly label: string
  /** The layout bound at `@group(1)`, or null when the program binds nothing there. */
  readonly group1Layout: GPUBindGroupLayout | null
  /** Downloads what the `@group(1)` layout is built from, and returns the function that builds it. It replaces `group1Layout`. */
  readonly loadGroup1Layout?: () => Promise<MakeGroup1Layout>
  /** Downloads other code `ready` waits for. */
  readonly loadCode?: () => Promise<void>
}

/** Compiles a manifest's pipelines once per program, for every material built from a manifest (`decisions.md #76`). */
export function compileManifestPipelines<TValues>(
  renderer: GpuRenderer, manifest: MaterialManifest<TValues>, { cacheKey, label, group1Layout, loadGroup1Layout, loadCode }: ManifestProgramSpec,
): ManifestPipelines {
  const { device, format } = renderer
  const layout = manifestVertexLayout(manifest)
  const { fault } = layout
  const vertexBuffers = [...layout.buffers]
  let colorPipe: GPURenderPipeline | null = null
  let warmPipe: GPURenderPipeline | null = null
  let shadowMaskPipe: GPURenderPipeline | null = null
  let shadowMaskRequested = false
  let shadowMaskFailed = false
  let built = false
  let disposed = false

  const compile = (layout1: GPUBindGroupLayout | null) =>
    renderer.getOrCreatePipelines(cacheKey, async () => {
      const module = device.createShaderModule({ label: `${label}-shader`, code: manifest.wgsl })
      const bindGroupLayouts: GPUBindGroupLayout[] = [renderer.surfaceBindGroupLayout]
      if (layout1 || manifest.needsBackdrop) bindGroupLayouts.push(layout1 ?? renderer.emptyBindGroupLayout)
      if (manifest.needsBackdrop) bindGroupLayouts.push(renderer.backdropBindGroupLayout)
      const layout = device.createPipelineLayout({ label: `${label}-layout`, bindGroupLayouts })
      const vertex: GPUVertexState = manifest.vertexEntry
        ? { module, entryPoint: manifest.vertexEntry, buffers: vertexBuffers }
        : { module, buffers: vertexBuffers }
      recordPipelineMeta(renderer, cacheKey, { module, layout, bindGroupLayouts, vertex }, manifest)

      const makePipeline = (colorWrite: boolean) => {
        const targets: GPUColorTargetState[] = [
          {
            format,
            writeMask: colorWrite ? GPU_COLOR_WRITE_ALL : 0,
            blend: PREMULTIPLIED_BLEND,
          },
        ]
        const fragment: GPUFragmentState = manifest.fragmentEntry
          ? { module, entryPoint: manifest.fragmentEntry, constants: manifest.constants, targets }
          : { module, constants: manifest.constants, targets }
        return createSurfacePipeline(device, manifest, colorWrite, {
          label: `${label}-${colorWrite ? 'color' : 'warm'}`,
          layout,
          vertex,
          fragment,
          primitive: { topology: 'triangle-list', cullMode: manifest.cullMode },
        })
      }

      const [color, warm] = await Promise.all([makePipeline(true), makePipeline(false)])
      return { color, warm }
    })

  const readsPlane = layout.extraAttributes.some(({ source }) => source === 'plane')
  const downloads = fault ? null : startMaterialDownloads({ name: manifest.name, needsBackdrop: Boolean(manifest.needsBackdrop), readsPlane, loadGroup1Layout, loadCode })
  const pipes = fault
    ? Promise.reject(new Error(`Material manifest "${manifest.name}": ${fault}`))
    : downloads && loadGroup1Layout ? downloads.arrived.then(({ makeLayout }) => compile(makeLayout?.() ?? null)) : compile(group1Layout)
  const prepared = downloads?.arrived.then(() => (manifest.needsBackdrop ? renderer.prepareBackdropBlur() : undefined))
  const ready = (prepared ? Promise.all([pipes, prepared]).then(([compiled]) => compiled) : pipes).then((compiled) => {
    if (disposed) return
    colorPipe = compiled.color
    warmPipe = compiled.warm
    built = true
  })

  const shadowMaskPipeline = (onReady?: () => void): GPURenderPipeline | null => {
    if (shadowMaskPipe) return shadowMaskPipe
    const meta = built ? manifestPipelineMeta.get(renderer)?.get(cacheKey) : undefined
    if (shadowMaskRequested || shadowMaskFailed || !meta) return null
    shadowMaskRequested = true
    void renderer
      .getOrCreatePipelines(`mask:${cacheKey}`, async () => {
        const pipe = await device.createRenderPipelineAsync({
          label: `${label}-shadow-mask`,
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
        (masks) => {
          if (!disposed) {
            shadowMaskPipe = masks.color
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

  return {
    ready,
    unavailable: () => downloads?.unavailable() ?? false,
    pipelineFor: (colorWrite) => (colorWrite ? colorPipe : warmPipe),
    shadowMaskPipeline,
    shadowMaskFailed: () => shadowMaskFailed,
    vertexStage: () => (disposed ? null : recordedVertexStage(renderer, cacheKey)),
    dispose() {
      disposed = true
      downloads?.stop()
      built = false
      colorPipe = null
      warmPipe = null
      shadowMaskPipe = null
    },
  }
}

/** The pipeline cache key of a manifest program: two materials share a pipeline only when every part here matches. */
export function manifestPipelineKey<TValues>(
  manifest: MaterialManifest<TValues>, hasUniforms: boolean, bindingsKey: string, format: GPUTextureFormat,
): string {
  return `${manifest.name}|${manifest.vertexEntry ?? ''}|${manifest.fragmentEntry ?? ''}|${manifest.cullMode}|${String(manifest.depthWrite)}|${String(manifest.depthTest)}|${hasUniforms}|${bindingsKey}|${Boolean(manifest.needsBackdrop)}|${JSON.stringify(manifest.constants ?? {})}|${attributesKey(manifest.attributes)}|${format}|${manifest.wgsl}`
}

function buildManifestMaterial<TValues>(
  renderer: GpuRenderer, manifest: MaterialManifest<TValues>, uniforms: ManifestUniformBuffer<TValues> | null,
): ManifestMaterial<TValues> {
  const { device, format } = renderer
  const customBuffer = uniforms?.buffer ?? null
  const { extraAttributes } = manifestVertexLayout(manifest)

  const staticSpecs = manifest.staticTextures ?? []
  const staticKey = staticSpecs
    .map((s) => `${s.cacheKey}@${s.textureBinding}:${s.samplerBinding ?? ''}`)
    .join(';')
  const cacheKey = manifestPipelineKey(manifest, Boolean(customBuffer), staticKey, format)

  let built = false
  let disposed = false
  const frameGroup = frameBindGroups(renderer)

  const hasStatic = staticSpecs.length > 0
  let customBindGroup: GPUBindGroup | null =
    customBuffer && !hasStatic
      ? device.createBindGroup({
          layout: renderer.customBindGroupLayout,
          entries: [{ binding: 0, resource: { buffer: customBuffer } }],
        })
      : null

  const pipelines = compileManifestPipelines(renderer, manifest, {
    cacheKey,
    label: manifest.name,
    group1Layout: customBuffer ? renderer.customBindGroupLayout : null,
    loadGroup1Layout: hasStatic
      ? () => import('./staticTextures')
          .then(({ loadStaticGroup1 }) => loadStaticGroup1(renderer, customBuffer, staticSpecs))
          .then((makeGroup1) => () => {
            const group1 = makeGroup1()
            customBindGroup = group1.bindGroup
            return group1.layout
          })
      : undefined,
  })
  const ready = pipelines.ready.then(() => {
    if (!disposed) built = true
  })

  const extraBindGroups = (() => {
    if (!customBuffer && !hasStatic && !manifest.needsBackdrop) return undefined
    return () => [customBindGroup ?? renderer.emptyBindGroup]
  })()

  const material: ManifestMaterial<TValues> = {
    ready,
    isReady: () => built,
    unavailable: pipelines.unavailable,
    usesDynamicFrameOffset: true,
    needsBackdrop: Boolean(manifest.needsBackdrop),
    deformsVertices: Boolean(manifest.deformsVertices),
    readsKeyLightPosition: manifest.readsKeyLightPosition ?? true,
    readsKeyLight: manifest.readsKeyLight ?? true,
    extraAttributes,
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
      return built ? frameGroup(view, sampler) : null
    },
    extraBindGroups,
    pipelineFor: (colorWrite) => (built ? pipelines.pipelineFor(colorWrite) : null),
    shadowMask: { pipeline: pipelines.shadowMaskPipeline, failed: pipelines.shadowMaskFailed, bindGroups: () => extraBindGroups?.() ?? [] },
    vertexStage: pipelines.vertexStage,
    dispose() {
      if (disposed) return
      disposed = true
      built = false
      pipelines.dispose()
      customBuffer?.destroy()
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
    attributesKey: attributesKey(manifest.attributes),
  }
}

export function getManifestDriverMeta(factory: GpuMaterialFactory): ManifestDriverMeta | undefined {
  return manifestDriverMetaMap.get(factory)
}

/** A driver over `create`, which finds each material's writer again and records what a fallback must match. */
export function manifestDriver<TValues>(
  manifest: ManifestMetaSource,
  create: (renderer: GpuRenderer) => ManifestMaterial<TValues>,
): ManifestDriver<TValues> {
  const writers = new WeakMap<GpuMaterial, (values: TValues) => void>()
  const factory: GpuMaterialFactory = {
    sampleViewFormat: manifest.sampleViewFormat,
    create: (renderer) => {
      const mat = create(renderer)
      writers.set(mat, mat.setUniforms)
      return mat
    },
  }
  manifestDriverMetaMap.set(factory, manifestDriverMeta(manifest))
  return {
    factory,
    writeUniforms(material, values) {
      writers.get(material)?.(values)
    },
  }
}

export function createManifestDriver<TValues>(
  manifest: MaterialManifest<TValues>,
): ManifestDriver<TValues> {
  return manifestDriver(manifest, (renderer) => createManifestMaterial(renderer, manifest))
}

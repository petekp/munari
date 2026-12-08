// Grounded cast shadow for `@petepetrash/munari/gpu` Surfaces — lazily loaded
// only when `shadow` is passed. It draws the root's CSS `box-shadow` layers
// only where the capture's pad does not carry them, under a material that
// draws the box alone (decisions.md #97). The CSS shadow keeps its full weight
// at every altitude unless `fadeCssShadow` is set; then it fades out as the
// cast layer fades in (`cssShadowWeight`, decisions.md #103). A deformed card
// casts through its vertex silhouette.
//
// The law: corners project onto `z = 0` along the uniform lighting rig's point
// key (`null` skips cast shadow when key is disabled). The shadow draws at
// `layer: -1` with its card's `renderOrder`, so it lands before every card that
// shares that value; `SHADOW_Z = -0.5` keeps it behind them in the depth buffer
// without leaking 0.5 px into projection geometry. Analytic 2D Gaussian `erf` renders up to 4 CSS layers
// plus the cast layer, prewarming & delegating deformed cards to `./surfaceSilhouetteShadow`.
//
// Ownership: `@petepetrash/munari/gpu`.

import type { SurfaceShadowLayer } from '@munari/core'
import {
  GPU_BUFFER_USAGE,
  GPU_COLOR_WRITE_ALL,
  MAX_SHADOW_LAYERS,
  SHADOW_UNIFORM_BYTES,
  SHADOW_WGSL,
  SHADOW_Z,
} from './surfaceShadowConstants'
import type { SilhouetteShadowHandle } from './surfaceSilhouetteShadow'
import { mat4FromPositionEulerScale, mat4Identity, type Mat4 } from './math'
import type { ShadowLight } from './webgpu'
import {
  createPlaneGeometry,
  FRAME_UNIFORM_BYTES,
  type GpuDrawItem,
  type GpuGeometry,
  type GpuMaterial,
  type GpuRenderer,
} from './webgpu'
import type { SurfacePose } from './surfaceDom'

export interface SurfaceShadowOptions {
  readonly opacity?: number
  readonly blur?: number
  readonly spread?: number
  readonly elevationScale?: number
  readonly color?: string
  /**
   * Fade the root's CSS box-shadow out as the card rises, while the cast
   * shadow fades in. Off by default: the CSS shadow stays at every altitude.
   */
  readonly fadeCssShadow?: boolean
}

export interface ShadowProjection {
  readonly verts: readonly [number, number, number, number, number, number, number, number]
  readonly cardHalf: readonly [number, number]
  readonly quadHalf: readonly [number, number]
  readonly visible: boolean
}

export interface GpuSurfaceShadowHandle {
  readonly ready: Promise<void>
  readonly isReady: () => boolean
  prewarmDeformed(cardMaterial: GpuMaterial | null, cardGeo: GpuGeometry | null): void
  updateDrawItem(params: {
    readonly size: readonly [number, number]
    readonly viewportSize: readonly [number, number]
    readonly camera: readonly [number, number, number, number]
    readonly radii: readonly [number, number, number, number]
    readonly shadowLayers?: readonly SurfaceShadowLayer[]
    readonly pose: SurfacePose
    readonly light: ShadowLight | null
    readonly viewProj: Mat4
    readonly view: GPUTextureView | null
    readonly sampler: GPUSampler
    /** The card's `GpuDrawItem.surfaceShare`, for a silhouette that samples the capture. */
    readonly surfaceShare: readonly [number, number]
    readonly colorWrite: boolean
    readonly renderOrder: number
    readonly cardMaterial?: GpuMaterial
    readonly cardGeo?: GpuGeometry
    readonly worldMat?: Mat4
  }): readonly GpuDrawItem[] | null
  updateOptions(options: boolean | SurfaceShadowOptions): void
  dispose(): void
}

// Altitude over which CSS box-shadow layers crossfade into the elevated cast shadow.
const ALT_CROSSFADE_PX = 36

function elevationFade(altitude: number): number {
  const t = Math.min(1, Math.max(0, altitude) / ALT_CROSSFADE_PX)
  return t * t * (3 - 2 * t)
}

/** The CSS box-shadow's weight at an altitude in CSS px: 1 unless it fades (`fadeCssShadow`). */
export function cssShadowWeight(altitude: number, fades: boolean): number {
  return fades ? 1 - elevationFade(altitude) : 1
}

type SilhouetteModule = typeof import('./surfaceSilhouetteShadow')
let silhouetteLoadPromise: Promise<SilhouetteModule> | null = null
let loadedSilhouetteMod: SilhouetteModule | null = null
let silhouetteLoadFailed = false
const silhouetteWaiters = new Set<() => void>()

function requestSilhouetteModule(wake: () => void): SilhouetteModule | null {
  if (loadedSilhouetteMod || silhouetteLoadFailed) return loadedSilhouetteMod
  silhouetteWaiters.add(wake)
  if (!silhouetteLoadPromise) {
    silhouetteLoadPromise = import('./surfaceSilhouetteShadow').then(
      (mod) => {
        loadedSilhouetteMod = mod
        for (const fn of [...silhouetteWaiters]) fn()
        silhouetteWaiters.clear()
        return mod
      },
      (err) => {
        silhouetteLoadPromise = null
        silhouetteLoadFailed = true
        for (const fn of [...silhouetteWaiters]) fn()
        silhouetteWaiters.clear()
        throw err
      },
    )
  }
  return null
}

function hexToSrgb(hex: string): readonly [number, number, number] {
  const raw = hex.startsWith('#') ? hex.slice(1).trim() : hex.trim()
  if (!/^([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(raw)) return [0.035, 0.051, 0.086]
  const hex6 = raw.length === 3 ? raw.replace(/(.)/g, '$1$1') : raw.length === 8 ? raw.slice(0, 6) : raw
  const num = Number.parseInt(hex6, 16)
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255]
}

function normalizeOptions(options: boolean | SurfaceShadowOptions) {
  const obj = options === true || options === false ? {} : options
  return {
    opacity: obj.opacity ?? 0.24,
    blur: Math.max(0.5, obj.blur ?? 14),
    spread: obj.spread ?? 0,
    elevationScale: Math.max(0, obj.elevationScale ?? 0.35),
    color: hexToSrgb(obj.color ?? '#090d16'),
    fadeCssShadow: obj.fadeCssShadow === true,
  }
}

function projectCornerZ0(cx: number, cy: number, cz: number, light: ShadowLight): readonly [number, number] {
  const [kx, ky, kz] = light
  const t = Math.max(0, cz / Math.max(20, kz - cz))
  return [cx + t * (cx - kx), cy + t * (cy - ky)]
}

const WORLD_SCRATCH = new Float32Array(16)
const CORNERS_X = [-1, 1, 1, -1] as const
const CORNERS_Y = [1, 1, -1, -1] as const

/** Projects card corners onto `z = 0` along `light` and returns quad metrics sized strictly to `margin`. */
export function computeShadowProjection(
  size: readonly [number, number],
  pose: SurfacePose,
  light: ShadowLight | null,
  margin: number,
): ShadowProjection {
  const hw = size[0] * 0.5
  const hh = size[1] * 0.5
  const pad = Math.max(4, margin)

  if (Math.abs(pose.z) <= 0.01 && Math.abs(pose.rx ?? 0) < 1e-4 && Math.abs(pose.ry ?? 0) < 1e-4 && Math.abs(pose.rz ?? 0) < 1e-4) {
    const shw = hw * Math.abs(pose.sx ?? 1)
    const shh = hh * Math.abs(pose.sy ?? 1)
    const qhx = shw + pad
    const qhy = shh + pad
    return {
      verts: [pose.x - qhx, pose.y + qhy, pose.x + qhx, pose.y + qhy, pose.x - qhx, pose.y - qhy, pose.x + qhx, pose.y - qhy],
      cardHalf: [shw, shh],
      quadHalf: [qhx, qhy],
      visible: true,
    }
  }

  const key = light ?? [pose.x, pose.y, 1000]
  mat4FromPositionEulerScale(
    pose.x,
    pose.y,
    pose.z,
    pose.rx ?? 0,
    pose.ry ?? 0,
    pose.rz ?? 0,
    pose.sx ?? 1,
    pose.sy ?? 1,
    pose.sz ?? 1,
    WORLD_SCRATCH,
  )
  const px = [0, 0, 0, 0]
  const py = [0, 0, 0, 0]
  let maxCz = -Infinity

  for (let i = 0; i < 4; i++) {
    const x = CORNERS_X[i]! * hw
    const y = CORNERS_Y[i]! * hh
    const cx = WORLD_SCRATCH[0]! * x + WORLD_SCRATCH[4]! * y + WORLD_SCRATCH[12]!
    const cy = WORLD_SCRATCH[1]! * x + WORLD_SCRATCH[5]! * y + WORLD_SCRATCH[13]!
    const cz = WORLD_SCRATCH[2]! * x + WORLD_SCRATCH[6]! * y + WORLD_SCRATCH[14]!
    if (cz > maxCz) maxCz = cz
    const [gx, gy] = projectCornerZ0(cx, cy, cz, key)
    px[i] = gx
    py[i] = gy
  }

  const fcx = (px[0]! + px[1]! + px[2]! + px[3]!) * 0.25
  const fcy = (py[0]! + py[1]! + py[2]! + py[3]!) * 0.25
  let eux = (px[1]! + px[2]! - px[0]! - px[3]!) * 0.25
  let euy = (py[1]! + py[2]! - py[0]! - py[3]!) * 0.25
  let evx = (px[0]! + px[1]! - px[3]! - px[2]!) * 0.25
  let evy = (py[0]! + py[1]! - py[3]! - py[2]!) * 0.25
  const lu = Math.max(Math.hypot(eux, euy), 1e-3)
  const lv = Math.max(Math.hypot(evx, evy), 1e-3)
  eux /= lu; euy /= lu
  evx /= lv; evy /= lv

  const qhx = lu + pad
  const qhy = lv + pad
  return {
    verts: [
      fcx - eux * qhx + evx * qhy, fcy - euy * qhx + evy * qhy,
      fcx + eux * qhx + evx * qhy, fcy + euy * qhx + evy * qhy,
      fcx - eux * qhx - evx * qhy, fcy - euy * qhx - evy * qhy,
      fcx + eux * qhx - evx * qhy, fcy + euy * qhx - evy * qhy,
    ],
    cardHalf: [lu, lv],
    quadHalf: [qhx, qhy],
    visible: maxCz > SHADOW_Z,
  }
}

function floatsDiffer(a: Float32Array, b: Float32Array, len: number, eps = 1e-3): boolean {
  for (let i = 0; i < len; i++) {
    if (Math.abs(a[i]! - b[i]!) > eps) return true
  }
  return false
}

function fillLayerArrays(
  uniformScratch: Float32Array,
  cssLayers: readonly SurfaceShadowLayer[],
  cssWeight: number,
  alt: number,
  hasSilhouette: boolean,
  castAlpha: number,
  castSigma: number,
  opts: ReturnType<typeof normalizeOptions>,
) {
  uniformScratch.fill(0)
  let maxReach = 0
  let layerCount = 0
  const pushLayer = (ox: number, oy: number, sigma: number, spread: number, r: number, g: number, b: number, a: number) => {
    if (layerCount >= MAX_SHADOW_LAYERS || a <= 0.002) return
    const gOff = 12 + layerCount * 4
    const cOff = 12 + MAX_SHADOW_LAYERS * 4 + layerCount * 4
    uniformScratch[gOff] = ox; uniformScratch[gOff + 1] = oy; uniformScratch[gOff + 2] = sigma; uniformScratch[gOff + 3] = spread
    uniformScratch[cOff] = r; uniformScratch[cOff + 1] = g; uniformScratch[cOff + 2] = b; uniformScratch[cOff + 3] = a
    maxReach = Math.max(maxReach, Math.hypot(ox, oy) + 3 * sigma + Math.max(0, spread))
    layerCount += 1
  }

  if (cssWeight > 0.002) {
    const maxCss = !hasSilhouette && castAlpha > 0.002 ? MAX_SHADOW_LAYERS - 1 : MAX_SHADOW_LAYERS
    for (let i = 0; i < cssLayers.length && i < maxCss; i++) {
      const l = cssLayers[i]!
      const sigma = Math.max(0.25, l.blur * 0.5 + 0.17 * alt)
      const spread = l.spread / (1 + alt / 140)
      pushLayer(l.x, -l.y, sigma, spread, l.color[0], l.color[1], l.color[2], l.color[3] * cssWeight)
    }
  }
  if (!hasSilhouette && castAlpha > 0.002) {
    pushLayer(0, 0, castSigma, opts.spread, opts.color[0], opts.color[1], opts.color[2], castAlpha)
  }
  return { layerCount, maxReach }
}

/** Creates a lazily loaded grounded shadow draw-item builder for one `Surface`. */
export function createGpuSurfaceShadow(
  renderer: GpuRenderer,
  initialOptions: boolean | SurfaceShadowOptions,
  invalidate: () => void = () => {},
): GpuSurfaceShadowHandle {
  let opts = normalizeOptions(initialOptions)
  let disposed = false
  let readyState = false
  let silhouetteHandle: SilhouetteShadowHandle | null = null
  let prewarmMat: GpuMaterial | null = null
  let prewarmGeo: GpuGeometry | null = null
  const geo: GpuGeometry = createPlaneGeometry(renderer.device, 2, 2, 1, 1)
  const uniformBuf = renderer.device.createBuffer({
    size: SHADOW_UNIFORM_BYTES,
    usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
  })
  const uniformScratch = new Float32Array(SHADOW_UNIFORM_BYTES / 4)
  const prevUniforms = new Float32Array(SHADOW_UNIFORM_BYTES / 4)
  const nextGeoVerts = new Float32Array(8)
  const prevGeoVerts = new Float32Array(8)
  let hasUploadedUni = false
  let hasUploadedGeo = false
  const customBg = renderer.device.createBindGroup({
    layout: renderer.customBindGroupLayout,
    entries: [{ binding: 0, resource: { buffer: uniformBuf } }],
  })
  const customBgs: readonly GPUBindGroup[] = [customBg]
  const shadowWorld = mat4Identity()

  let colorPipe: GPURenderPipeline | null = null
  const ready = renderer
    .getOrCreatePipelines('munari:surface-shadow', async () => {
      const module = renderer.device.createShaderModule({ label: 'munari-surface-shadow', code: SHADOW_WGSL })
      const pipe = await renderer.device.createRenderPipelineAsync({
        layout: renderer.device.createPipelineLayout({
          bindGroupLayouts: [renderer.surfaceBindGroupLayout, renderer.customBindGroupLayout],
        }),
        vertex: {
          module,
          entryPoint: 'vsMain',
          buffers: [
            { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] },
            { arrayStride: 8, attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x2' }] },
          ],
        },
        fragment: {
          module,
          entryPoint: 'fsMain',
          targets: [
            {
              format: renderer.format,
              writeMask: GPU_COLOR_WRITE_ALL,
              blend: {
                color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
                alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              },
            },
          ],
        },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
      })
      return { color: pipe, warm: pipe }
    })
    .then(
      (pipes) => {
        if (disposed) return
        colorPipe = pipes.color
        readyState = true
        invalidate()
      },
      () => {
        if (!disposed) {
          readyState = true
          invalidate()
        }
      },
    )

  let lastView: GPUTextureView | null = null
  let lastSampler: GPUSampler | null = null
  let lastFrameBuffer: GPUBuffer | null = null
  let cachedBg: GPUBindGroup | null = null

  const shadowMat: GpuMaterial = {
    ready,
    isReady: () => readyState,
    usesDynamicFrameOffset: true,
    needsBackdrop: false,
    writeCustomUniforms() {},
    updateFrameUniforms() {},
    ensureBindGroup(view, sampler) {
      const frameBuffer = renderer.frameUniformBuffer
      const bindingsChanged = view !== lastView || sampler !== lastSampler || frameBuffer !== lastFrameBuffer
      if (!cachedBg || bindingsChanged) {
        lastView = view
        lastSampler = sampler
        lastFrameBuffer = frameBuffer
        cachedBg = renderer.device.createBindGroup({
          layout: renderer.surfaceBindGroupLayout,
          entries: [
            { binding: 0, resource: { buffer: frameBuffer, size: FRAME_UNIFORM_BYTES } },
            { binding: 1, resource: sampler },
            { binding: 2, resource: view },
          ],
        })
      }
      return cachedBg
    },
    extraBindGroups: () => customBgs,
    pipelineFor: (colorWrite) => (colorWrite ? colorPipe : null),
    dispose() {
      disposed = true
      silhouetteWaiters.delete(invalidate)
      silhouetteHandle?.dispose()
      silhouetteHandle = null
      geo.dispose()
      uniformBuf.destroy()
      cachedBg = null
    },
  }

  const ensureSilhouetteHandle = (cardMaterial: GpuMaterial | null, cardGeo: GpuGeometry | null) => {
    const deformed = Boolean(cardMaterial?.deformsVertices || cardGeo?.deformed)
    if (!deformed || silhouetteLoadFailed) return null
    const mod = requestSilhouetteModule(() => {
      if (!disposed && !silhouetteHandle && loadedSilhouetteMod) {
        silhouetteHandle = loadedSilhouetteMod.createSilhouetteShadow(renderer, invalidate)
        silhouetteHandle.prewarm(prewarmMat, prewarmGeo)
      }
      invalidate()
    })
    if (!mod) return null
    silhouetteHandle ??= mod.createSilhouetteShadow(renderer, invalidate)
    silhouetteHandle.prewarm(cardMaterial, cardGeo)
    return silhouetteHandle
  }

  const uploadShadowQuad = (proj: ShadowProjection, radii: readonly [number, number, number, number], layerCount: number) => {
    for (let i = 0; i < 8; i++) nextGeoVerts[i] = proj.verts[i]!
    if (!hasUploadedGeo || floatsDiffer(nextGeoVerts, prevGeoVerts, 8)) {
      hasUploadedGeo = true
      prevGeoVerts.set(nextGeoVerts)
      for (let i = 0; i < 4; i++) {
        geo.positions[i * 3] = nextGeoVerts[i * 2]!
        geo.positions[i * 3 + 1] = nextGeoVerts[i * 2 + 1]!
        geo.positions[i * 3 + 2] = SHADOW_Z
      }
      geo.updatePositions()
    }
    uniformScratch.set(radii, 0)
    uniformScratch[4] = proj.quadHalf[0]; uniformScratch[5] = proj.quadHalf[1]
    uniformScratch[6] = proj.cardHalf[0]; uniformScratch[7] = proj.cardHalf[1]
    uniformScratch[8] = layerCount
    if (!hasUploadedUni || floatsDiffer(uniformScratch, prevUniforms, SHADOW_UNIFORM_BYTES / 4, 5e-4)) {
      hasUploadedUni = true
      prevUniforms.set(uniformScratch)
      renderer.device.queue.writeBuffer(uniformBuf, 0, uniformScratch)
    }
  }

  return {
    ready,
    prewarmDeformed(cardMaterial, cardGeo) {
      prewarmMat = cardMaterial
      prewarmGeo = cardGeo
      ensureSilhouetteHandle(cardMaterial, cardGeo)
    },
    isReady() {
      if (!readyState) return false
      const deformed = Boolean(prewarmMat?.deformsVertices || prewarmGeo?.deformed)
      if (!deformed || silhouetteLoadFailed) return true
      const handle = ensureSilhouetteHandle(prewarmMat, prewarmGeo)
      if (!handle || !handle.isReady()) return false
      if (prewarmMat?.getShadowMaskPipeline && !prewarmMat.getShadowMaskPipeline(invalidate)) return false
      return true
    },
    updateOptions(nextOptions) {
      opts = normalizeOptions(nextOptions)
      hasUploadedUni = false
    },
    updateDrawItem(params) {
      if (disposed || !readyState || !params.view || !params.colorWrite) return null
      const alt = Math.max(0, params.pose.z)
      const elevFade = elevationFade(alt)
      const cssLayers = params.shadowLayers ?? []
      const cssWeight = cssLayers.length > 0 ? cssShadowWeight(alt, opts.fadeCssShadow) : 0
      const castAlpha = params.light ? opts.opacity * elevFade : 0
      const castSigma = Math.max(0.5, opts.blur + alt * opts.elevationScale)

      let silhouetteItem: GpuDrawItem | null = null
      const { cardGeo, cardMaterial, worldMat, light } = params
      if (light && castAlpha > 0.002 && cardGeo && cardMaterial && worldMat) {
        const handle = ensureSilhouetteHandle(cardMaterial, cardGeo)
        if (handle) {
          silhouetteItem = handle.updateDrawItem({
            cardMaterial, cardGeo, worldMat, size: params.size, viewportSize: params.viewportSize,
            camera: params.camera, radii: params.radii, light, sigma: castSigma, color: opts.color,
            alpha: castAlpha, viewProj: params.viewProj, cardView: params.view,
            cardSampler: params.sampler, surfaceShare: params.surfaceShare,
            colorWrite: params.colorWrite, renderOrder: params.renderOrder,
          })
        }
      }

      const { layerCount, maxReach } = fillLayerArrays(
        uniformScratch, cssLayers, cssWeight, alt, Boolean(silhouetteItem), castAlpha, castSigma, opts,
      )
      const items: GpuDrawItem[] = []
      const proj = layerCount > 0 ? computeShadowProjection(params.size, params.pose, light, maxReach) : null
      if (proj?.visible) {
        uploadShadowQuad(proj, params.radii, layerCount)
        items.push({
          geometry: geo, material: shadowMat, view: params.view, sampler: params.sampler,
          modelWorld: shadowWorld, mvp: params.viewProj, size: params.size, radii: params.radii,
          colorWrite: params.colorWrite, renderOrder: params.renderOrder, layer: -1,
        })
      }
      if (silhouetteItem) items.push(silhouetteItem)
      return items.length > 0 ? items : null
    },
    dispose() {
      shadowMat.dispose()
    },
  }
}

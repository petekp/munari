// Grounded cast shadow for `@petepetrash/munari/gpu` Surfaces — the draw code
// of `pageShadow()`, loaded with the first Surface that lists it. It draws the root's CSS `box-shadow` layers
// only where the capture's pad does not carry them, under a material that
// draws the box alone (decisions.md #97). The CSS shadow keeps its full weight
// at every altitude unless `fadeCssShadow` is set; then it fades out as the
// cast layer fades in (`cssShadowWeight`, decisions.md #103). A deformed card
// casts through its vertex silhouette.
//
// The law: corners project onto `z = 0` along the uniform lighting rig's point
// key (`null` skips cast shadow when key is disabled). The shadow draws at
// `layer: -1` with its card's `renderOrder`, so it lands before every card that
// shares that value and under it (decisions.md #150). `SHADOW_Z = -0.5` does not
// leak 0.5 px into projection geometry. Analytic 2D Gaussian `erf` renders up to 4 CSS layers
// plus the cast layer, prewarming & delegating deformed cards to `./surfaceSilhouetteShadow`.
//
// Ownership: `@petepetrash/munari/gpu`.

import { lazyModule, type SurfaceShadowLayer } from '@munari/core'
import {
  MAX_SHADOW_LAYERS,
  SHADOW_UNIFORM_BYTES,
  SHADOW_WGSL,
  SHADOW_Z,
  shaderShadowMask,
} from './surfaceShadowConstants'
import type { SilhouetteShadowHandle } from './surfaceSilhouetteShadow'
import { mat4FromPositionEulerScale, mat4Identity, mat4Multiply, type Mat4 } from './math'
import type { ShadowLight } from './webgpu'
import {
  type GpuDrawItem,
  type GpuGeometry,
  type GpuMaterial,
  type GpuRenderer,
} from './webgpu'
import type { SurfacePose } from './surfaceDom'
import { frameBindGroups, PREMULTIPLIED_BLEND } from './surfaceDrawState'
import { createSurfacePipeline, DEPTH_TEST_ONLY } from './surfacePipelineDepth'
import { PLANE_VERTEX_BUFFERS } from './surfacePlane'
import { getShadowPool, SHADOW_UNIFORM_FLOATS } from './surfaceShadowPool'
import { GPU_COLOR_WRITE_ALL } from './gpuConstants'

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
  /** Asks for what the card's silhouette needs, if it casts one, and says whether its mask is built or cannot be. */
  prewarmDeformed(cardMaterial: GpuMaterial | null, cardGeo: GpuGeometry | null): boolean
  updateDrawItem(params: {
    readonly size: readonly [number, number]
    readonly viewportSize: readonly [number, number]
    readonly camera: readonly [number, number, number, number]
    readonly cameraPos: readonly [number, number, number]
    readonly radii: readonly [number, number, number, number]
    readonly shadowLayers?: readonly SurfaceShadowLayer[]
    readonly pose: SurfacePose
    readonly light: ShadowLight | null
    readonly viewProj: Mat4
    readonly view: GPUTextureView | null
    readonly resolveView?: () => GPUTextureView | null
    readonly sampler: GPUSampler
    /** The card's `GpuDrawItem.surfaceShare`, for a silhouette that samples the capture. */
    readonly surfaceShare: readonly [number, number]
    readonly colorWrite: boolean
    readonly renderOrder: number
    /** How much of the shadow draws, 0 to 1. Default 1. */
    readonly strength?: number
    readonly cardMaterial?: GpuMaterial
    readonly cardGeo?: GpuGeometry
    readonly worldMat?: Mat4
  }): readonly GpuDrawItem[] | null
  updateOptions(options: SurfaceShadowOptions): void
  dispose(): void
}

// Altitude over which CSS box-shadow layers crossfade into the elevated cast shadow.
const ALT_CROSSFADE_PX = 36

function elevationFade(altitude: number): number {
  const t = Math.min(1, Math.max(0, altitude) / ALT_CROSSFADE_PX)
  return t * t * (3 - 2 * t)
}

// The silhouette shadow draws a card bent on the CPU, or one whose shader
// moves its vertices through the mask pipeline that runs that shader. Without
// that pipeline its fallback mask draws the flat mesh, so such a card casts
// the plane's shadow instead.
function castsSilhouette(material: GpuMaterial | null, geo: GpuGeometry | null): boolean {
  const maskRunsShader = shaderShadowMask(material) !== undefined
  return Boolean(geo?.deformed) || maskRunsShader
}

/** The CSS box-shadow's weight at an altitude in CSS px: 1 unless it fades (`fadeCssShadow`). */
export function cssShadowWeight(altitude: number, fades: boolean): number {
  return fades ? 1 - elevationFade(altitude) : 1
}

const loadSilhouette = lazyModule(() => import('./surfaceSilhouetteShadow'), 'the silhouette shadow code could not load, so a cut-out Surface casts no shadow.')

function hexToSrgb(hex: string): readonly [number, number, number] {
  const raw = hex.startsWith('#') ? hex.slice(1).trim() : hex.trim()
  if (!/^([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(raw)) return [0.035, 0.051, 0.086]
  const hex6 = raw.length === 3 ? raw.replace(/(.)/g, '$1$1') : raw.length === 8 ? raw.slice(0, 6) : raw
  const num = Number.parseInt(hex6, 16)
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255]
}

function normalizeOptions(obj: SurfaceShadowOptions) {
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
  initialOptions: SurfaceShadowOptions,
  invalidate: () => void = () => {},
): GpuSurfaceShadowHandle {
  let opts = normalizeOptions(initialOptions)
  let disposed = false
  let readyState = false
  let silhouetteHandle: SilhouetteShadowHandle | null = null
  let prewarmMat: GpuMaterial | null = null
  let prewarmGeo: GpuGeometry | null = null
  const pool = getShadowPool(renderer)
  const slot = pool.allocate()
  const uniformScratch = new Float32Array(SHADOW_UNIFORM_FLOATS)
  const prevUniforms = new Float32Array(SHADOW_UNIFORM_FLOATS)
  let hasUploadedUni = false
  let boundBuffer: GPUBuffer | null = null
  let customBgs: readonly GPUBindGroup[] = []
  const ensureCustomBindGroups = (): readonly GPUBindGroup[] => {
    const current = pool.buffer
    if (boundBuffer !== current) {
      boundBuffer = current
      customBgs = [renderer.device.createBindGroup({
        layout: renderer.customBindGroupLayout,
        entries: [{ binding: 0, resource: { buffer: current, offset: slot * pool.stride, size: SHADOW_UNIFORM_BYTES } }],
      })]
    }
    return customBgs
  }
  const shadowWorld = mat4Identity()
  const shadowMvp = mat4Identity()

  let colorPipe: GPURenderPipeline | null = null
  const ready = renderer
    .getOrCreatePipelines('munari:surface-shadow', async () => {
      const module = renderer.device.createShaderModule({ label: 'munari-surface-shadow', code: SHADOW_WGSL })
      const pipe = await createSurfacePipeline(renderer.device, DEPTH_TEST_ONLY, true, {
        layout: renderer.device.createPipelineLayout({
          bindGroupLayouts: [renderer.surfaceBindGroupLayout, renderer.customBindGroupLayout],
        }),
        vertex: {
          module,
          entryPoint: 'vsMain',
          buffers: [...PLANE_VERTEX_BUFFERS],
        },
        fragment: {
          module,
          entryPoint: 'fsMain',
          targets: [
            {
              format: renderer.format,
              writeMask: GPU_COLOR_WRITE_ALL,
              blend: PREMULTIPLIED_BLEND,
            },
          ],
        },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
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


  const shadowMat: GpuMaterial = {
    ready,
    isReady: () => readyState,
    usesDynamicFrameOffset: true,
    needsBackdrop: false,
    writeCustomUniforms() {},
    updateFrameUniforms() {},
    ensureBindGroup: frameBindGroups(renderer),
    extraBindGroups: ensureCustomBindGroups,
    pipelineFor: (colorWrite) => (colorWrite ? colorPipe : null),
    dispose() {
      if (disposed) return
      disposed = true
      silhouetteHandle?.dispose()
      silhouetteHandle = null
      pool.free(slot)
    },
  }

  const redrawOnSilhouetteLoad = () => { if (!disposed) invalidate() }
  const ensureSilhouetteHandle = (cardMaterial: GpuMaterial | null, cardGeo: GpuGeometry | null) => {
    if (!castsSilhouette(cardMaterial, cardGeo)) return null
    const mod = loadSilhouette(redrawOnSilhouetteLoad)
    if (!mod) return null
    silhouetteHandle ??= mod.createSilhouetteShadow(renderer, invalidate)
    silhouetteHandle.prewarm(cardMaterial, cardGeo)
    return silhouetteHandle
  }

  const uploadShadowQuad = (proj: ShadowProjection, viewProj: Mat4, radii: readonly [number, number, number, number], layerCount: number) => {
    const v = proj.verts
    const ux = (v[2] - v[0]) * 0.5
    const uy = (v[3] - v[1]) * 0.5
    const vx = (v[0] - v[4]) * 0.5
    const vy = (v[1] - v[5]) * 0.5
    const cx = (v[0] + v[6]) * 0.5
    const cy = (v[1] + v[7]) * 0.5
    shadowWorld[0] = ux; shadowWorld[1] = uy; shadowWorld[2] = 0; shadowWorld[3] = 0
    shadowWorld[4] = vx; shadowWorld[5] = vy; shadowWorld[6] = 0; shadowWorld[7] = 0
    shadowWorld[8] = 0; shadowWorld[9] = 0; shadowWorld[10] = 1; shadowWorld[11] = 0
    shadowWorld[12] = cx; shadowWorld[13] = cy; shadowWorld[14] = SHADOW_Z; shadowWorld[15] = 1
    mat4Multiply(viewProj, shadowWorld, shadowMvp)
    shadowWorld[14] = 0
    uniformScratch.set(radii, 0)
    uniformScratch[4] = proj.quadHalf[0]; uniformScratch[5] = proj.quadHalf[1]
    uniformScratch[6] = proj.cardHalf[0]; uniformScratch[7] = proj.cardHalf[1]
    uniformScratch[8] = layerCount
    if (!hasUploadedUni || floatsDiffer(uniformScratch, prevUniforms, SHADOW_UNIFORM_FLOATS, 5e-4)) {
      hasUploadedUni = true
      prevUniforms.set(uniformScratch)
      pool.stage(slot, uniformScratch)
    }
  }

  return {
    ready,
    prewarmDeformed(cardMaterial, cardGeo) {
      prewarmMat = cardMaterial
      prewarmGeo = cardGeo
      const handle = ensureSilhouetteHandle(cardMaterial, cardGeo)
      return handle ? handle.prewarm(cardMaterial, cardGeo) : !castsSilhouette(cardMaterial, cardGeo) || loadSilhouette.failed()
    },
    isReady() {
      if (!readyState) return false
      if (!castsSilhouette(prewarmMat, prewarmGeo) || loadSilhouette.failed()) return true
      const handle = ensureSilhouetteHandle(prewarmMat, prewarmGeo)
      if (!handle || !handle.isReady()) return false
      const shaderMask = shaderShadowMask(prewarmMat)
      if (shaderMask && !shaderMask.pipeline(invalidate) && !shaderMask.failed()) return false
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
      const strength = params.strength ?? 1
      const cssWeight = cssLayers.length > 0 ? cssShadowWeight(alt, opts.fadeCssShadow) * strength : 0
      const castAlpha = params.light ? opts.opacity * elevFade * strength : 0
      const castSigma = Math.max(0.5, opts.blur + alt * opts.elevationScale)

      let silhouetteItem: GpuDrawItem | null = null
      const { cardGeo, cardMaterial, worldMat, light } = params
      if (light && castAlpha > 0.002 && cardGeo && cardMaterial && worldMat) {
        const handle = ensureSilhouetteHandle(cardMaterial, cardGeo)
        if (handle) {
          silhouetteItem = handle.updateDrawItem({
            cardMaterial, cardGeo, worldMat, size: params.size, viewportSize: params.viewportSize,
            camera: params.camera, cameraPos: params.cameraPos, radii: params.radii, light, sigma: castSigma, color: opts.color,
            alpha: castAlpha, viewProj: params.viewProj, cardView: params.view, resolveCardView: params.resolveView,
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
        uploadShadowQuad(proj, params.viewProj, params.radii, layerCount)
        items.push({
          geometry: pool.unitGeo, material: shadowMat, view: params.view, resolveView: params.resolveView, sampler: params.sampler,
          modelWorld: shadowWorld, mvp: shadowMvp, size: params.size, radii: params.radii,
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

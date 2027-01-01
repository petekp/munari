// WebGPU geometry, dual-view DOM texture, and core WGSL definitions — owns
// deformable plane vertex/index buffers, surface texture allocation, and shared interfaces.
//
// The law: every Surface texture allocates one `rgba8unorm-srgb` store with an
// `rgba8unorm` alias view, and a material picks its view by its manifest's
// `sampleViewFormat`. The unlit default and the finishes read the encoded
// premultiplied bytes through the `rgba8unorm` view; a manifest that asks for
// `rgba8unorm-srgb` reads hardware-linearized values (decisions.md #5, #48).
//
// Ownership: `@munari/core` owns density/realloc predicates; this module owns
// GPU geometry & surface texture wrappers; `webgpu.ts` owns the device & pass loop.

import type { GpuDrawItem, GpuPassReceipt } from './gpuDrawTypes'
import { ALPHA_DISCARD_FLOOR, TEXTURE_ANISOTROPY, uploadNeedsRealloc, type DomPaintReceipt, type DomTextureSource } from '@munari/core'
import { hexToLinearRgb } from '../lib/linearColor'
import { resolveRim } from '../primitives/surface/rimLight'
import {
  KEY_COLOR,
  KEY_HEIGHT_PX,
  KEY_REST_Y,
  isSurfaceLight,
  type ReflectedPanel,
  type SurfaceLighting,
} from '../primitives/surface/surfaceLight'
import { FRAME_UNIFORM_BYTES, FRAME_UNIFORMS_WGSL } from './surfaceDrawState'
import { retireGpuResource } from './gpuRetire'
import {
  bumpSurfaceTextureViewVersions,
  createSurfaceTextureViews,
  pickSurfaceTextureView,
  setTextureMipsPending,
  type SurfaceTextureViews,
} from './surfaceTextureViews'
import { SURFACE_RADIUS_MASK_WGSL } from './surfaceRadiusWgsl'
import type { SurfacePose } from './surfaceDom'
import type { Box } from '../primitives/surface/canvasScroll'
import type { CanvasViewport } from '../primitives/surface/canvasViewport'
import type { SurfaceContentBox } from '../primitives/surface/surfaceContentBoxes'
import { GPU_TEXTURE_USAGE_COPY_DST, GPU_TEXTURE_USAGE_RENDER_ATTACHMENT, GPU_TEXTURE_USAGE_TEXTURE_BINDING } from './gpuConstants'

export const FRAME_KEY_BRIGHTNESS = 7

/** The canvas each renderer draws. `createGpuRenderer` fills it. */
export const rendererCanvases = new WeakMap<GpuRenderer, HTMLCanvasElement>()

export interface GpuFrameContext {
  readonly viewportW: number
  readonly viewportH: number
  /** The frame's floats from `camera` to its end. The ring writes the per-draw ones over it. */
  readonly tail: Float32Array<ArrayBuffer>
  /** The part of the canvas to draw, in its CSS px. Without one the frame draws all of it. */
  readonly band?: Box | null
}

/** The panel a canvas's finishes reflect, when it has one. */
export function panelOf(lighting: SurfaceLighting): ReflectedPanel | undefined {
  return lighting === 'studio' || lighting === 'none' ? undefined : lighting.panel
}

function readLightingValues(
  lighting: SurfaceLighting,
  vw: number,
  vh: number,
  left: number,
  top: number,
) {
  const hasWin = 'window' in globalThis
  let keyX = hasWin ? window.innerWidth / 2 : left + vw / 2
  let keyY = hasWin ? window.innerHeight * KEY_REST_Y : top + vh * KEY_REST_Y
  let keyZ = KEY_HEIGHT_PX
  let keyBrightness = lighting === 'none' ? 0 : 1
  let keyW = 0
  let keyH = 0
  let keyColor = KEY_COLOR
  let envIntensity = lighting === 'none' ? 0 : 1

  if (lighting !== 'studio' && lighting !== 'none') {
    const k = lighting.key
    if (k) {
      const pos = isSurfaceLight(k) ? k.get() : k
      keyX = pos.x ?? keyX
      keyY = pos.y ?? keyY
      keyZ = pos.z ?? KEY_HEIGHT_PX
      keyBrightness = pos.brightness ?? 1
      if (pos.size) {
        keyW = pos.size[0]
        keyH = pos.size[1]
      }
      keyColor = pos.color ?? KEY_COLOR
    }
    envIntensity = lighting.environmentIntensity ?? 1
  }
  return { keyX, keyY, keyZ, keyBrightness, keyW, keyH, keyColor, envIntensity }
}

export type ShadowLight = readonly [number, number, number]

type CanvasBox = Pick<CanvasViewport, 'left' | 'top' | 'width' | 'height'>

/** The canvas's key light: where it stands over the page plane, in the scene's world px, its brightness and its color. */
export interface CanvasKeyLight {
  readonly position: ShadowLight
  readonly brightness: number
  /** sRGB hex. */
  readonly color: string
}

/** The key light `resolveFrameContext` gives the shaders, or `null` when it is off. */
export function resolveKeyLight(viewport: CanvasBox, lighting: SurfaceLighting): CanvasKeyLight | null {
  const rig = readLightingValues(lighting, viewport.width, viewport.height, viewport.left, viewport.top)
  if (rig.keyBrightness <= 0) return null
  return {
    position: [
      rig.keyX - viewport.left - viewport.width / 2,
      viewport.height / 2 - (rig.keyY - viewport.top),
      rig.keyZ,
    ],
    brightness: rig.keyBrightness,
    color: rig.keyColor,
  }
}

/** Where the key light that casts shadows stands, or `null` when it is off. */
export function resolveShadowLight(viewport: CanvasBox, lighting: SurfaceLighting): ShadowLight | null {
  return resolveKeyLight(viewport, lighting)?.position ?? null
}

// The finishes were tuned with the lights' default colors written to six
// digits. At full precision the defaults moved 59 of 17 million pixels by one
// level (2026-12-26), so every light color is rounded alike.
const LIGHT_RGB_STEPS = 1e6
const lightRgb = (hex: string) => hexToLinearRgb(hex).map((channel) => Math.round(channel * LIGHT_RGB_STEPS) / LIGHT_RGB_STEPS)

const FRAME_TAIL_START = 40
// The float in a frame's tail where the camera's place starts, after the panel.
const FRAME_CAMERA = 52

/** Room for a frame context's `tail`, which each frame writes again. */
export function createFrameTail(): Float32Array<ArrayBuffer> {
  return new Float32Array(FRAME_UNIFORM_BYTES / 4 - FRAME_TAIL_START)
}

/** Converts React `SurfaceLighting` + viewport into world-space frame uniforms once per frame. */
export function resolveFrameContext(
  viewport: {
    readonly left: number
    readonly top: number
    readonly width: number
    readonly height: number
    readonly cameraX: number
    readonly cameraY: number
    readonly cameraZ: number
    readonly dpr: number
  },
  lighting: SurfaceLighting,
  elapsedMs: number,
  dtMs: number,
  tail: Float32Array<ArrayBuffer> = createFrameTail(),
): GpuFrameContext {
  const vw = viewport.width
  const vh = viewport.height
  const rig = readLightingValues(lighting, vw, vh, viewport.left, viewport.top)
  const rim = resolveRim(lighting)
  tail[0] = viewport.cameraZ
  tail[1] = viewport.dpr
  tail[2] = elapsedMs * 0.001
  tail[3] = dtMs * 0.001
  tail[4] = rig.keyX - viewport.left - vw / 2
  tail[5] = vh / 2 - (rig.keyY - viewport.top)
  tail[6] = rig.keyZ
  tail[FRAME_KEY_BRIGHTNESS] = rig.keyBrightness
  tail[8] = rig.keyW
  tail[9] = rig.keyH
  tail[10] = rig.envIntensity
  tail[11] = rim.brightness
  tail.set(rim.toward, 12)
  tail[15] = 0
  tail[16] = 0
  tail[17] = 0
  tail[18] = 1
  tail[19] = 1
  tail.set(lightRgb(rig.keyColor), 28)
  tail.set(lightRgb(rim.color), 32)
  tail[FRAME_CAMERA] = viewport.cameraX
  tail[FRAME_CAMERA + 1] = viewport.cameraY
  tail[FRAME_CAMERA + 2] = viewport.cameraZ
  return { viewportW: vw, viewportH: vh, tail }
}

export const SURFACE_WGSL_COMMON = /* wgsl */ `
fn srgbOetf(c: vec3f) -> vec3f {
  let lo = c * 12.92;
  let hi = 1.055 * pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.4)) - 0.055;
  return select(hi, lo, c <= vec3f(0.0031308));
}

fn srgbEotf(c: vec3f) -> vec3f {
  let lo = c / 12.92;
  let hi = pow((max(c, vec3f(0.0)) + 0.055) / 1.055, vec3f(2.4));
  return select(hi, lo, c <= vec3f(0.04045));
}

// share: the box's share of the texture on each axis (the frame's _r1.zw),
// so the paint shows at its own size while it lags the box (decisions.md #15).
fn sampleSurface(tex: texture_2d<f32>, samp: sampler, uv: vec2f, share: vec2f) -> vec4f {
  let c = textureSample(tex, samp, vec2f(uv.x, 1.0 - uv.y) * share);
  let inside = uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0;
  return select(vec4f(0.0), c, inside);
}

${SURFACE_RADIUS_MASK_WGSL}

// The mask as coverage of premultiplied color: alpha becomes min(color.a, mask),
// so a corner the capture already carries is not covered twice.
fn applyCornerMask(color: vec4f, mask: f32) -> vec4f {
  return color * min(1.0, mask / max(color.a, 1e-4));
}
`

export const SURFACE_PLANE_WGSL =
  SURFACE_WGSL_COMMON +
  /* wgsl */ `${FRAME_UNIFORMS_WGSL}
// The twin of samplesCutEdges and surfaceEdgeMask in packages/cli/src/author.ts.
override solidFrame: bool = false;
@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var tex: texture_2d<f32>;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vsMain(@location(0) position: vec3f, @location(1) uv: vec2f) -> VsOut {
  var out: VsOut;
  out.pos = frame.mvp * vec4f(position, 1.0);
  out.uv = uv;
  return out;
}

`

export const DEFAULT_UNLIT_SURFACE_WGSL = SURFACE_PLANE_WGSL + /* wgsl */ `
// The box's paint, with a padded store's outer ink around it (decisions.md #15, #97).
fn samplePlane(t: texture_2d<f32>, s: sampler, uv: vec2f, share: vec2f, origin: vec2f) -> vec4f {
  let pad = origin / share;
  let c = textureSample(t, s, origin + vec2f(uv.x, 1.0 - uv.y) * share);
  let inside = all(uv >= -pad) && all(uv <= 1.0 + pad);
  return select(vec4f(0.0), c, inside);
}

fn samplesCutEdges() -> bool {
  return solidFrame && all(frame.uvRect.xy == vec2f(0.0));
}

fn inCorner(uv: vec2f) -> bool {
  let point = (uv - 0.5) * frame.size;
  let side = select(frame.radii.wz, frame.radii.xy, point.y > 0.0);
  let radius = select(side.y, side.x, point.x < 0.0);
  return all(abs(point) > frame.size * 0.5 - radius);
}

fn edgeMask(uv: vec2f) -> f32 {
  return select(surfaceRadiusMask(uv, frame.size, frame.radii), 1.0, samplesCutEdges() && !inCorner(uv));
}

@fragment
fn fsMain(@location(0) uv: vec2f) -> @location(0) vec4f {
  let nearEdge = all(abs(uv - 0.5) <= 0.5 + fwidth(uv));
  let at = select(uv, clamp(uv, vec2f(0.0), vec2f(1.0)), samplesCutEdges() && nearEdge);
  let c = samplePlane(tex, samp, at, frame._r1.zw, frame.paintOrigin.xy);
  let mask = select(max(edgeMask(uv), frame._r1.y * c.a), 1.0, any(frame.paintOrigin.xy > vec2f(0.0)));
  let outCol = applyCornerMask(c, mask);
  if (outCol.a < ${ALPHA_DISCARD_FLOOR}) {
    discard;
  }
  return outCol;
}
`

// At a flat page placement, one CSS pixel projects to dpr device pixels.
// Check the uploaded region, including its offset in the store. A resize
// can leave the previous region on screen until the next upload (#124).
function matchesGrid(center: number, span: number, origin: number, share: number, texels: number): boolean {
  const start = center - span / 2 - origin * texels
  const end = start + span - share * texels
  const pixel = Math.round(start)
  // Allow only arithmetic roundoff in the two projected edges.
  const error = 16 * Number.EPSILON * Math.max(1, Math.abs(center), texels)
  return Math.abs(start - pixel) <= error && Math.abs(end - pixel) <= error
}

export interface GpuSurfaceTexture {
  readonly pageSampler: (pose: SurfacePose, size: readonly [number, number], viewport: CanvasViewport, share: readonly [number, number]) => GPUSampler
  readonly sampler: GPUSampler
  readonly view: (format: 'rgba8unorm-srgb' | 'rgba8unorm') => GPUTextureView | null
  readonly syncUpload: (
    source: DomTextureSource,
    paint: DomPaintReceipt,
    mips: boolean,
    box?: SurfaceContentBox | null,
  ) => void
  readonly uploadedPaint: () => DomPaintReceipt | null
  readonly uploaded: () => boolean
  readonly uploadedGeneration: () => number
  readonly uploadedRead: () => number
  /** Document-timeline time of the uploaded capture's read; null when the capture engine records none. */
  readonly uploadedReadAt: () => number | null
  /**
   * The share of the uploaded texture the box covers (`GpuDrawItem.surfaceShare`): the box the paint
   * was uploaded with, or else a box of `size` CSS px.
   */
  readonly share: (size: readonly [number, number]) => readonly [number, number]
  /** The box's top-left texel in the uploaded paint over the texture's size (`GpuDrawItem.paintOrigin`). */
  readonly origin: () => readonly [number, number]
  /** Whether the uploaded paint holds outer ink around its box, a pad the source added (decisions.md #97). */
  readonly padded: () => boolean
  /** The box the paint was uploaded with, in CSS px inside its store; null when the box is the whole store. */
  readonly content: () => SurfaceContentBox | null
  readonly dispose: () => void
}

export function createGpuSurfaceTexture(renderer: GpuRenderer): GpuSurfaceTexture {
  const { device } = renderer
  const sampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
    // Match the Three.js root binding (surfaceSourceTexture.ts) for crisp oblique text/edges.
    maxAnisotropy: TEXTURE_ANISOTROPY,
  })

  let texture: GPUTexture | null = null
  let views: SurfaceTextureViews | null = null
  let alloc: { width: number; height: number; mips: boolean; mipCount: number } | null = null
  let uploadedPaint: DomPaintReceipt | null = null
  let footprint: readonly [number, number] = [1, 1]
  let uploadedSize: readonly [number, number] = [1, 1]
  let origin: readonly [number, number] = [0, 0]
  let nearest: GPUSampler | undefined
  let padded = false
  let content: SurfaceContentBox | null = null

  const allocate = (width: number, height: number, mips: boolean) => {
    retireGpuResource(device, texture)
    const mipCount = mips ? Math.max(1, Math.floor(Math.log2(Math.max(width, height))) + 1) : 1
    texture = device.createTexture({
      size: [width, height],
      mipLevelCount: mipCount,
      format: 'rgba8unorm-srgb',
      viewFormats: ['rgba8unorm'],
      usage:
        GPU_TEXTURE_USAGE_TEXTURE_BINDING |
        GPU_TEXTURE_USAGE_COPY_DST |
        GPU_TEXTURE_USAGE_RENDER_ATTACHMENT,
    })
    views = createSurfaceTextureViews(texture, mipCount)
    alloc = { width, height, mips, mipCount }
  }

  return {
    sampler,
    pageSampler(pose, size, { width, height, dpr }, share) {
      const flat = !pose.z && !pose.rx && !pose.ry && !pose.rz
      const w = width * dpr, h = height * dpr
      const unscaled = Number.isInteger(w) && Number.isInteger(h) && Math.max(w, h) <= renderer.maxTextureDimension2D
      if (!flat || !unscaled) return sampler
      const x = (width / 2 + pose.x) * dpr
      const y = (height / 2 - pose.y) * dpr
      const aligned = matchesGrid(x, size[0] * (pose.sx ?? 1) * dpr, origin[0], share[0], uploadedSize[0])
        && matchesGrid(y, size[1] * (pose.sy ?? 1) * dpr, origin[1], share[1], uploadedSize[1])
      if (!aligned) return sampler
      nearest ??= device.createSampler()
      return nearest
    },
    view: (fmt) => pickSurfaceTextureView(views, fmt),
    syncUpload(source, paint, mips, box = null) {
      const w = source.canvas.width
      const h = source.canvas.height
      if (w <= 0 || h <= 0) return
      if (!alloc || uploadNeedsRealloc(alloc, { width: w, height: h }) || alloc.mips !== mips) {
        allocate(w, h, mips)
      }
      if (!texture) return
      device.queue.copyExternalImageToTexture(
        { source: source.canvas },
        { texture, premultipliedAlpha: true },
        [w, h],
      )
      bumpSurfaceTextureViewVersions(views)
      if (mips && alloc && alloc.mipCount > 1) {
        renderer.generateMipmaps(texture, alloc.mipCount)
      }
      uploadedPaint = paint
      const placed = source.paintPlacement()
      footprint = placed.footprint
      padded = placed.origin[0] > 0 || placed.origin[1] > 0
      content = box
      origin = [(placed.origin[0] + (box?.x ?? 0) * footprint[0]) / w, (placed.origin[1] + (box?.y ?? 0) * footprint[1]) / h]
      uploadedSize = [w, h]
    },
    uploadedPaint: () => uploadedPaint,
    uploaded: () => uploadedPaint !== null,
    uploadedGeneration: () => uploadedPaint?.frame.generation ?? -1,
    uploadedRead: () => uploadedPaint?.read ?? -1,
    uploadedReadAt: () => uploadedPaint?.readAt ?? null,
    share: (size) => {
      const [width, height] = content ? [content.width, content.height] : size
      return [(width * footprint[0]) / uploadedSize[0], (height * footprint[1]) / uploadedSize[1]]
    },
    origin: () => origin,
    padded: () => padded,
    content: () => content,
    dispose() {
      if (texture) setTextureMipsPending(texture, false)
      retireGpuResource(device, texture)
      texture = null
      views = null
      alloc = null
      uploadedPaint = null
    },
  }
}

export type { GpuGeometry } from './surfacePlane'

export interface CachedPipelines {
  readonly color: GPURenderPipeline
  readonly warm: GPURenderPipeline
}

export interface StaticTextureResource {
  readonly texture: GPUTexture
  readonly view: GPUTextureView
  readonly sampler: GPUSampler
}

export interface StaticTexturePayload {
  readonly width: number
  readonly height: number
  readonly format: 'rgba8unorm' | 'rgba16float'
  readonly data: Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer>
  readonly bytesPerRow: number
}

export interface GpuRenderer {
  readonly device: GPUDevice
  readonly format: GPUTextureFormat
  readonly isFallbackAdapter: boolean
  readonly maxTextureDimension2D: number
  readonly surfaceBindGroupLayout: GPUBindGroupLayout
  readonly customBindGroupLayout: GPUBindGroupLayout
  readonly emptyBindGroupLayout: GPUBindGroupLayout
  readonly backdropBindGroupLayout: GPUBindGroupLayout
  readonly dummyBackdropBindGroup: GPUBindGroup
  readonly emptyBindGroup: GPUBindGroup
  readonly frameUniformBuffer: GPUBuffer
  readonly validationErrors: readonly string[]
  getOrCreatePipelines(key: string, build: () => Promise<CachedPipelines>): Promise<CachedPipelines>
  prepareBackdropBlur(): Promise<void>
  /** Builds the four-sample versions of the pipelines built so far, before a turned card needs them. Settles when each is built or has failed. */
  prepareSolidFrames(hasBackdropPass: boolean): Promise<void>
  /** Frames submitted whose GPU work has not finished. */
  framesInFlight(): number
  /**
   * Runs `fn` once, the next time the GPU finishes any submitted frame, which
   * can be one submitted before this call. The returned function cancels it.
   */
  onFrameComplete(fn: () => void): () => void
  /** Runs `fn` right before each frame submits its command buffer, so lazily loaded pools can flush staged writes once per frame. The returned function cancels it. */
  onBeforeSubmit(fn: () => void): () => void
  /** Runs `fn` when the renderer is disposed. The returned function cancels it, for an owner that goes first. */
  onDispose(fn: () => void): () => void
  /**
   * Called while a draw's bindings are built, as a texture's `getView` is:
   * `fn` receives that draw's receipt, and the id of the Surface the draw
   * belongs to, once the frame is submitted. Outside a draw's bindings it does
   * nothing.
   */
  onSamplingDrawComplete(fn: (receipt: GpuPassReceipt, owner?: string) => void): void
  /**
   * Called while a draw's bindings are built, when a texture it samples has
   * nothing to show and a placeholder is bound instead: that draw's receipt
   * carries `samplesPending`. Outside a draw's bindings it does nothing.
   */
  markSamplePending(): void
  resize(width: number, height: number): void
  generateMipmaps(texture: GPUTexture, mipCount: number): void
  /** `onSubmitted` runs once the frame's draws are submitted, before their receipts. */
  render(items: readonly GpuDrawItem[], frameCtx: GpuFrameContext, onSubmitted: () => void): number
  simulateDeviceLoss(): void
  dispose(): void
}

// Solid frames — frames that draw four samples per pixel, for the canvases
// that show a turned or bent card.
//
// The law: a frame is solid when a card in it is not an upright rectangle and
// every draw in it has its four-sample version. Every other frame draws as if
// this module did not exist, so a canvas of flat cards pays no frame time or
// memory for it. An upright card's edges lie on pixel rows and columns or fade
// in its own shader, and four samples add nothing there. No frame waits for a
// pipeline: while a version is missing, the frame draws one sample per pixel.
//
// The fault: /gpu drew one sample per pixel always. The left edge of a card
// tilted 24 degrees strayed 0.375 device px (RMS) from a straight line at
// device scale 1, against 0.133 on three.js (m2, 2026-12-26).
//
// Versions build one at a time, each when the page is idle, once the canvas
// has shown a card that can turn or the build ahead has made one. While the
// canvas draws, only the versions its last frame needs are built, because
// Safari stops a drawing page for each one. While it draws solid frames, a new pipeline's version builds at once and its
// material is ready only with it, so a card or shadow added beside a turned
// card does not take the canvas back to one sample.
//
// Ownership: webgpu.ts loads this module and encodes the passes it returns;
// surfacePipelineDepth.ts builds the pipelines.

import { GPU_SHADER_STAGE_FRAGMENT, GPU_TEXTURE_USAGE_RENDER_ATTACHMENT, GPU_TEXTURE_USAGE_TEXTURE_BINDING, GPU_TEXTURE_USAGE_TRANSIENT_ATTACHMENT } from './gpuConstants'
import { retireGpuResource } from './gpuRetire'
import type { GpuDrawItem } from './gpuDrawTypes'
import type { Mat4 } from './math'
import { canvasPipelinesOf, createSolidVersion, passDepth, SOLID_SAMPLES } from './surfacePipelineDepth'
import type { BindDraw, DrawBindings } from './webgpuDraws'

// WebGPU's four samples lie on an eighth-pixel grid, so an edge that strays
// less than this over the whole card covers the samples a straight one does.
const UPRIGHT_TOLERANCE_PX = 1 / 8

// The longest a build waits for an idle page. A canvas that animates without a
// pause would otherwise never build.
const IDLE_WAIT_MS = 100

// How long a canvas stays flat before its four-sample textures are freed. A
// card that swings through upright gives one flat frame, and making the
// textures again for the next one costs a canvas with glass GPU time.
const RELEASE_AFTER_MS = 1000

const SCENE_WGSL = /* wgsl */ `
@group(0) @binding(0) var scene: texture_2d<f32>;

@vertex
fn vsScene(@builtin(vertex_index) vid: u32) -> @builtin(position) vec4f {
  var pos = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(pos[vid], 0.0, 1.0);
}

@fragment
fn fsScene(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  return textureLoad(scene, vec2i(pos.xy), 0);
}
`

// Absent from the DOM types, which list only its values' numbers.
declare const GPUTextureUsage: object

type PassAttachments = Pick<GPURenderPassDescriptor, 'colorAttachments' | 'depthStencilAttachment'>

/** How a frame draws: what its passes write, and the pipelines that fit them. */
export interface FramePasses {
  readonly isSolid: boolean
  readonly bind: BindDraw
  readonly base: PassAttachments
  /** The backdrop pass, or null in a frame without one. */
  readonly backdrop: {
    readonly attachments: PassAttachments
    /** What the base pass drew, for the blur to copy. */
    readonly scene: GPUTexture
    /** Draws what the base pass drew, where the backdrop pass cannot load it. */
    readonly drawScene?: (pass: GPURenderPassEncoder) => void
  } | null
}

export interface FrameRequest {
  readonly items: readonly GpuDrawItem[]
  /** The indices of the items this frame draws. */
  readonly drawn: readonly number[]
  readonly bind: BindDraw
  readonly canvas: GPUTexture
  readonly hasBackdropPass: boolean
}

export interface SolidFrames {
  /** The passes of a solid frame, or null when this frame draws one sample per pixel. */
  passes(frame: FrameRequest): FramePasses | null
  /** Settles once every version asked for so far is built or has failed, with the scene draw a canvas with a backdrop pass needs. */
  prepare(hasBackdropPass: boolean): Promise<void>
  dispose(): void
}

function cornerPx(m: Mat4, x: number, y: number, width: number, height: number): readonly [number, number] | null {
  const at = (row: number) => (m[row] ?? 0) * x + (m[row + 4] ?? 0) * y + (m[row + 12] ?? 0)
  const w = at(3)
  return w > 0 ? [(at(0) / w) * 0.5 * width, (at(1) / w) * 0.5 * height] : null
}

/** Whether a draw shows a card that is not an upright rectangle on a canvas of this size in device px. */
export function drawsTurned(item: GpuDrawItem, width: number, height: number): boolean {
  const isUnderCards = (item.layer ?? 0) < 0
  if (!item.colorWrite || isUnderCards) return false
  if (item.geometry.deformed || item.material.deformsVertices) return true
  const { minX, minY, maxX, maxY } = item.geometry.bounds
  const topLeft = cornerPx(item.mvp, minX, maxY, width, height)
  const topRight = cornerPx(item.mvp, maxX, maxY, width, height)
  const bottomLeft = cornerPx(item.mvp, minX, minY, width, height)
  const bottomRight = cornerPx(item.mvp, maxX, minY, width, height)
  if (!topLeft || !topRight || !bottomLeft || !bottomRight) return true
  const stray = Math.max(
    Math.abs(topLeft[0] - bottomLeft[0]), Math.abs(topRight[0] - bottomRight[0]),
    Math.abs(topLeft[1] - topRight[1]), Math.abs(bottomLeft[1] - bottomRight[1]),
  )
  return stray > UPRIGHT_TOLERANCE_PX
}

/** Safari has no idle callback, so there `run` waits only while the canvas draws. */
export function whenIdle(run: () => void, canvasRests: boolean): void {
  if ('requestIdleCallback' in globalThis) requestIdleCallback(run, { timeout: IDLE_WAIT_MS })
  else setTimeout(run, canvasRests ? 0 : IDLE_WAIT_MS)
}

interface Targets {
  readonly width: number
  readonly height: number
  readonly colorView: GPUTextureView
  readonly depthView: GPUTextureView
  /** What the base pass resolves to when a backdrop pass follows it. */
  readonly scene: { readonly texture: GPUTexture; readonly view: GPUTextureView; readonly group: GPUBindGroup } | null
  dispose(): void
}

/** The attachments of solid frames at one size, with a scene texture when `sceneLayout` says how the backdrop pass reads it. */
function createTargets(device: GPUDevice, format: GPUTextureFormat, width: number, height: number, sceneLayout: GPUBindGroupLayout | null): Targets {
  const texture = (textureFormat: GPUTextureFormat, usage: number, sampleCount = 1) =>
    device.createTexture({ size: [width, height], format: textureFormat, usage, sampleCount })
  // A transient attachment lives in the GPU's tile memory and takes no other memory. Chrome has it from version 146.
  const hasTransient = 'GPUTextureUsage' in globalThis && 'TRANSIENT_ATTACHMENT' in GPUTextureUsage
  const withinPass = GPU_TEXTURE_USAGE_RENDER_ATTACHMENT | (hasTransient ? GPU_TEXTURE_USAGE_TRANSIENT_ATTACHMENT : 0)
  const color = texture(format, withinPass, SOLID_SAMPLES)
  const depth = texture('depth24plus', withinPass, SOLID_SAMPLES)
  const createScene = (layout: GPUBindGroupLayout) => {
    const resolved = texture(format, GPU_TEXTURE_USAGE_RENDER_ATTACHMENT | GPU_TEXTURE_USAGE_TEXTURE_BINDING)
    const view = resolved.createView()
    return { texture: resolved, view, group: device.createBindGroup({ layout, entries: [{ binding: 0, resource: view }] }) }
  }
  const scene = sceneLayout ? createScene(sceneLayout) : null
  return {
    width, height, scene,
    colorView: color.createView(),
    depthView: depth.createView(),
    dispose() {
      retireGpuResource(device, color)
      retireGpuResource(device, depth)
      retireGpuResource(device, scene?.texture)
    },
  }
}

interface SceneDraw {
  readonly pipeline: GPURenderPipeline
  readonly layout: GPUBindGroupLayout
}

/** The draw that starts the backdrop pass from what the base pass drew, since a multisampled pass cannot continue an earlier one. */
async function createSceneDraw(device: GPUDevice, format: GPUTextureFormat): Promise<SceneDraw> {
  const layout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPU_SHADER_STAGE_FRAGMENT, texture: {} }] })
  const module = device.createShaderModule({ label: 'munari-solid-scene', code: SCENE_WGSL })
  const pipeline = await device.createRenderPipelineAsync({
    label: 'munari-solid-scene',
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module, entryPoint: 'vsScene' },
    fragment: { module, entryPoint: 'fsScene', targets: [{ format }] },
    primitive: { topology: 'triangle-list' },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'always' },
    multisample: { count: SOLID_SAMPLES },
  })
  return { pipeline, layout }
}

type Built<T> = { readonly ok: T } | { readonly failure: string }
/** What a build makes: the four-sample version of a pipeline, or the scene draw. */
type BuildKey = GPURenderPipeline | 'scene'

/**
 * `redraw` draws the canvas again once everything its last frame lacked is built. While `canvasRests` is false,
 * only what the last frame drew with is built.
 */
export function createSolidFrames(device: GPUDevice, format: GPUTextureFormat, redraw: () => void, canvasRests: () => boolean = () => true): SolidFrames {
  const canvasPipelines = canvasPipelinesOf(device)
  const versions = new Map<GPURenderPipeline, Built<GPURenderPipeline>>()
  let sceneDraw: Built<SceneDraw> | null = null
  const builds = new Map<BuildKey, Promise<void>>()
  const queue = new Set<BuildKey>()
  // What the last frame lacked to be solid.
  const missing = new Set<BuildKey>()
  // What the last frame drew with, kept while versions wait to be built.
  const shown = new Set<BuildKey>()
  const drained = new Set<() => void>()
  let isBuilding = false
  let isDisposed = false
  let drewSolid = false
  let hasWarned = false
  let targets: Targets | null = null
  let releaseTimer: ReturnType<typeof setTimeout> | undefined

  const start = (key: BuildKey): Promise<void> =>
    key === 'scene'
      ? createSceneDraw(device, format).then((ok) => { sceneDraw = { ok } }, (err) => { sceneDraw = { failure: String(err) } })
      : createSolidVersion(device, key).then((ok) => { versions.set(key, { ok }) }, (err) => { versions.set(key, { failure: String(err) }) })
  const build = (key: BuildKey): Promise<void> => {
    const started = builds.get(key) ?? start(key).then(() => {
      const wasLast = missing.delete(key) && missing.size === 0
      if (wasLast && !isDisposed) redraw()
    })
    builds.set(key, started)
    queue.delete(key)
    return started
  }

  const nextBuild = (): BuildKey | undefined => {
    const keys = [...queue]
    return keys.find((key) => missing.has(key)) ?? keys.find((key) => shown.has(key)) ?? (canvasRests() ? keys[0] : undefined)
  }
  const buildNext = () => {
    if (isBuilding) return
    if (isDisposed || queue.size === 0) {
      for (const settle of drained) settle()
      drained.clear()
      return
    }
    isBuilding = true
    whenIdle(() => {
      const next = nextBuild()
      const built = isDisposed || next === undefined ? Promise.resolve() : build(next)
      void built.then(() => {
        isBuilding = false
        buildNext()
      })
    }, canvasRests())
  }
  const enqueue = (keys: Iterable<BuildKey>) => {
    for (const key of keys) if (!builds.has(key)) queue.add(key)
    buildNext()
  }

  const noteShown = ({ items, drawn, bind }: FrameRequest) => {
    for (const index of drawn) {
      const item = items[index]
      const draw = item && bind(item)
      if (draw) shown.add(draw.pipe)
    }
  }

  const keepTargets = () => {
    clearTimeout(releaseTimer)
    releaseTimer = undefined
  }
  const release = () => {
    keepTargets()
    targets?.dispose()
    targets = null
  }
  const targetsFor = ({ width, height }: GPUTexture, sceneLayout: GPUBindGroupLayout | null): Targets => {
    const fits = targets?.width === width && targets.height === height && Boolean(targets.scene) === Boolean(sceneLayout)
    if (targets && fits) return targets
    release()
    targets = createTargets(device, format, width, height, sceneLayout)
    return targets
  }

  const warnFlat = (surface: string | undefined, reason: string) => {
    if (hasWarned || process.env.NODE_ENV === 'production') return
    hasWarned = true
    console.warn(`[munari/gpu] turned cards on this canvas have jagged edges, because Surface "${surface ?? ''}" draws with a pipeline that has no version with four samples per pixel.`, reason)
  }

  /** The frame's draws bound to their four-sample pipelines, or null while one is missing or cannot be built. */
  const solidBindings = ({ items, drawn, bind, hasBackdropPass }: FrameRequest) => {
    const bindings = new Map<GpuDrawItem, DrawBindings>()
    let failed = false
    for (const index of drawn) {
      const item = items[index]
      const draw = item && bind(item)
      if (!item || !draw) continue
      const version = versions.get(draw.pipe)
      if (!version) missing.add(draw.pipe)
      else if ('ok' in version) bindings.set(item, { ...draw, pipe: version.ok })
      else {
        failed = true
        warnFlat(item.owner, version.failure)
      }
    }
    if (hasBackdropPass && !sceneDraw) missing.add('scene')
    const sceneFailed = hasBackdropPass && sceneDraw !== null && 'failure' in sceneDraw
    if (failed || sceneFailed) {
      missing.clear()
      return null
    }
    return missing.size > 0 ? null : bindings
  }

  canvasPipelines.onBuilt = (pipeline) => {
    if (drewSolid) return build(pipeline)
    enqueue([pipeline])
  }
  enqueue(canvasPipelines.built.keys())

  return {
    passes(frame) {
      const { items, drawn, canvas, hasBackdropPass } = frame
      missing.clear()
      shown.clear()
      if (hasBackdropPass) {
        shown.add('scene')
        enqueue(['scene'])
      }
      if (queue.size > 0) noteShown(frame)
      const isTurned = drawn.some((index) => {
        const item = items[index]
        return item !== undefined && drawsTurned(item, canvas.width, canvas.height)
      })
      const bindings = isTurned ? solidBindings(frame) : null
      drewSolid = bindings !== null
      if (!bindings) {
        enqueue(missing)
        if (targets) releaseTimer ??= setTimeout(release, RELEASE_AFTER_MS)
        return null
      }
      keepTargets()
      const scene = hasBackdropPass && sceneDraw && 'ok' in sceneDraw ? sceneDraw.ok : null
      const { colorView, depthView, scene: resolved } = targetsFor(canvas, scene?.layout ?? null)
      const canvasView = canvas.createView()
      const colorInto = (resolveTarget: GPUTextureView): GPURenderPassColorAttachment[] => [
        { view: colorView, resolveTarget, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'discard' },
      ]
      const depthAttachment = passDepth(depthView)
      return {
        isSolid: true,
        bind: (item) => bindings.get(item) ?? null,
        base: {
          colorAttachments: colorInto(resolved?.view ?? canvasView),
          depthStencilAttachment: depthAttachment,
        },
        backdrop: scene && resolved ? {
          attachments: {
            colorAttachments: colorInto(canvasView),
            depthStencilAttachment: depthAttachment,
          },
          scene: resolved.texture,
          drawScene(pass) {
            pass.setPipeline(scene.pipeline)
            pass.setBindGroup(0, resolved.group)
            pass.draw(3)
          },
        } : null,
      }
    },
    prepare(hasBackdropPass) {
      return new Promise((settle) => {
        drained.add(settle)
        enqueue(hasBackdropPass ? ['scene'] : [])
      })
    },
    dispose() {
      isDisposed = true
      canvasPipelines.onBuilt = null
      queue.clear()
      buildNext()
      release()
    },
  }
}

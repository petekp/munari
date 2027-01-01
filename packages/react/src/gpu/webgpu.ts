// Pure WebGPU renderer — owns adapter/device lifecycle, mipmap generator,
// dynamic-offset frame ring, and two-pass backdrop capture.
//
// The law: frame uniforms ride in a single dynamic-offset ring buffer (`512 B`
// stride) so multiple Surfaces never clobber one another; materials setting
// `needsBackdrop: true` draw in pass 2 over a lazy copy of pass 1 (`decisions.md #80`).
// A frame that shows a turned or bent card draws four samples per pixel, once
// `solidFrames.ts` has loaded and built what that takes (`decisions.md #148`).
//
// Ownership: `./gpuGeometry` owns geometry & surface texture primitives; this
// module owns device creation & command submission and re-exports geometry types.

import { admitDraws, bindOnce, cutToBand, depthSlices, drawBindings, encodeDrawItem, encodePrePasses, orderDraws, setDepthSlice, showsTurnableCard, type BindDraw, type DrawList, type DrawReceipt } from './webgpuDraws'
import type { BackdropBlurEngine } from './backdropBlur'
import { lazyModule } from '@munari/core'
import { isFallbackGpuAdapter } from '../primitives/surface/surfaceSupport'
import { runCallback } from '../primitives/surface/runCallback'
import type { FramePasses, FrameRequest, SolidFrames } from './solidFrames'
import {
  rendererCanvases,
  type CachedPipelines,
  type GpuRenderer,
} from './gpuGeometry'
import { createFrameRing, writeFrameUniforms } from './frameUniforms'
import { beginGpuFrame, endGpuFrame, flushGpuRetirements, retireGpuResource } from './gpuRetire'
import { passDepth } from './surfacePipelineDepth'
import type { GpuDrawItem, GpuPassReceipt } from './gpuDrawTypes'
import { GPU_SHADER_STAGE_FRAGMENT, GPU_SHADER_STAGE_VERTEX, GPU_TEXTURE_USAGE_RENDER_ATTACHMENT, GPU_TEXTURE_USAGE_TEXTURE_BINDING } from './gpuConstants'

export {
  DEFAULT_UNLIT_SURFACE_WGSL,
  SURFACE_WGSL_COMMON,
  createFrameTail,
  createGpuSurfaceTexture,
  resolveFrameContext,
  resolveShadowLight,
  type CachedPipelines,
  type GpuFrameContext,
  type GpuRenderer,
  type GpuSurfaceTexture,
  type ShadowLight,
  type StaticTexturePayload,
  type StaticTextureResource,
} from './gpuGeometry'
export { FRAME_UNIFORM_BYTES } from './surfaceDrawState'
export type { GpuDrawItem, GpuMaterial, GpuMaterialFactory, GpuPassReceipt } from './gpuDrawTypes'
export { createPlaneGeometry, deformGpuGeometry, type GpuGeometry } from './surfacePlane'

const MIPMAP_PASS_WGSL = /* wgsl */ `
struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vsMain(@builtin(vertex_index) vid: u32) -> VsOut {
  var pos = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var uv = array<vec2f, 3>(vec2f(0.0, 1.0), vec2f(2.0, 1.0), vec2f(0.0, -1.0));
  var out: VsOut;
  out.pos = vec4f(pos[vid], 0.0, 1.0);
  out.uv = uv[vid];
  return out;
}

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var tex: texture_2d<f32>;

@fragment
fn fsMain(@location(0) uv: vec2f) -> @location(0) vec4f {
  return textureSample(tex, samp, uv);
}
`

const solidFramesCode = lazyModule(() => import('./solidFrames'), 'the code that smooths the edges of turned cards could not load, so their edges stay jagged.')

const MAX_VALIDATION_ERRORS = 64

function pushDevScope(device: GPUDevice): void {
  if (process.env.NODE_ENV !== 'production') device.pushErrorScope('validation')
}

function popDevScope(device: GPUDevice, pushError: (msg: string) => void): void {
  if (process.env.NODE_ENV === 'production') return
  void device.popErrorScope().then((err) => {
    if (!err) return
    pushError(err.message)
    console.error('[munari/gpu WebGPU validation]', err.message)
  })
}

export async function createGpuRenderer(
  canvas: HTMLCanvasElement,
  onDeviceLost?: (reason: string) => void,
  existingAdapter?: GPUAdapter | null,
  /** Asks for another frame when a turned card can draw with smooth edges. */
  redraw: () => void = () => {},
  canvasRests: () => boolean = () => true,
): Promise<GpuRenderer> {
  if (!navigator.gpu) throw new Error('WebGPU is not available in this browser')
  const adapter = existingAdapter ?? (await navigator.gpu.requestAdapter())
  if (!adapter) throw new Error('No WebGPU adapter available')
  const maxTextureDimension2D = adapter.limits.maxTextureDimension2D
  const device = await adapter.requestDevice({
    requiredLimits: { maxTextureDimension2D },
  })
  const validationErrors: string[] = []
  const pushValidationError = (msg: string) => {
    if (validationErrors.length >= MAX_VALIDATION_ERRORS) validationErrors.shift()
    validationErrors.push(msg)
  }
  device.addEventListener('uncapturederror', (event) => {
    const msg = event.error?.message ?? String(event.error)
    pushValidationError(msg)
    if (process.env.NODE_ENV !== 'production') console.error('[munari/gpu WebGPU error]', msg)
  })

  const isFallbackAdapter = isFallbackGpuAdapter(adapter)

  let intentionallyDisposed = false
  void device.lost.then((lostInfo) => {
    if (!intentionallyDisposed) onDeviceLost?.(lostInfo.message || lostInfo.reason || 'device lost')
  })

  const rawContext = canvas.getContext('webgpu')
  if (!(rawContext instanceof GPUCanvasContext)) throw new Error('Could not acquire webgpu canvas context')
  const context = rawContext
  const format = navigator.gpu.getPreferredCanvasFormat()
  context.configure({
    device,
    format,
    alphaMode: 'premultiplied',
    usage: GPU_TEXTURE_USAGE_RENDER_ATTACHMENT | GPU_TEXTURE_USAGE_TEXTURE_BINDING,
  })

  const vis = GPU_SHADER_STAGE_VERTEX | GPU_SHADER_STAGE_FRAGMENT
  const surfaceBindGroupLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: vis, buffer: { type: 'uniform', hasDynamicOffset: true } },
      { binding: 1, visibility: vis, sampler: { type: 'filtering' } },
      { binding: 2, visibility: vis, texture: { sampleType: 'float', viewDimension: '2d' } },
    ],
  })
  const customBindGroupLayout = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: vis, buffer: { type: 'uniform', hasDynamicOffset: false } }],
  })
  const emptyBindGroupLayout = device.createBindGroupLayout({ entries: [] })
  const emptyBindGroup = device.createBindGroup({ layout: emptyBindGroupLayout, entries: [] })
  const backdropBindGroupLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPU_SHADER_STAGE_FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 1, visibility: GPU_SHADER_STAGE_FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
    ],
  })
  const backdropSampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  })
  const dummyBackdropTex = device.createTexture({
    size: [1, 1],
    format,
    usage: GPU_TEXTURE_USAGE_TEXTURE_BINDING,
  })
  const dummyBackdropBindGroup = device.createBindGroup({
    layout: backdropBindGroupLayout,
    entries: [
      { binding: 0, resource: backdropSampler },
      { binding: 1, resource: dummyBackdropTex.createView() },
    ],
  })
  const frameRing = createFrameRing(device)

  let blurEngine: BackdropBlurEngine | null = null
  let blurPromise: Promise<void> | null = null
  let blurFailed = false

  const prepareBackdropBlur = () => {
    if (blurFailed) return Promise.resolve()
    blurPromise ??= import('./backdropBlur')
      .then(({ createBackdropBlur }) =>
        createBackdropBlur(device, format, backdropBindGroupLayout, backdropSampler),
      )
      .then((engine) => {
        if (intentionallyDisposed) {
          engine.dispose()
          return
        }
        blurEngine = engine
      })
      .catch((err) => {
        blurPromise = null
        blurFailed = true
        throw err
      })
    return blurPromise
  }

  const mipLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPU_SHADER_STAGE_FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 1, visibility: GPU_SHADER_STAGE_FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
    ],
  })
  const mipModule = device.createShaderModule({ code: MIPMAP_PASS_WGSL })
  const mipPipeline = await device.createRenderPipelineAsync({
    layout: device.createPipelineLayout({ bindGroupLayouts: [mipLayout] }),
    vertex: { module: mipModule, entryPoint: 'vsMain' },
    fragment: { module: mipModule, entryPoint: 'fsMain', targets: [{ format: 'rgba8unorm' }] },
    primitive: { topology: 'triangle-list' },
  })
  const mipSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })

  let depthTex: GPUTexture | null = null
  let depthView: GPUTextureView | null = null
  let depthWidth = 0
  let depthHeight = 0

  const ensureDepth = (w: number, h: number): GPUTextureView => {
    const safeW = Math.max(1, w)
    const safeH = Math.max(1, h)
    if (!depthTex || !depthView || depthWidth !== safeW || depthHeight !== safeH) {
      retireGpuResource(device, depthTex)
      depthTex = device.createTexture({
        size: [safeW, safeH],
        format: 'depth24plus',
        usage: GPU_TEXTURE_USAGE_RENDER_ATTACHMENT,
      })
      depthView = depthTex.createView()
      depthWidth = safeW
      depthHeight = safeH
    }
    return depthView
  }

  /** One sample per pixel, drawn straight into the canvas. */
  const flatPasses = ({ canvas: target, bind, hasBackdropPass }: FrameRequest): FramePasses => {
    const color = target.createView()
    const depthStencilAttachment = passDepth(ensureDepth(target.width, target.height))
    return {
      isSolid: false,
      bind,
      base: {
        colorAttachments: [{ view: color, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment,
      },
      backdrop: hasBackdropPass ? {
        attachments: {
          colorAttachments: [{ view: color, loadOp: 'load', storeOp: 'store' }],
          depthStencilAttachment,
        },
        scene: target,
      } : null,
    }
  }

  const pipelineCache = new Map<string, Promise<CachedPipelines>>()
  const beforeSubmitHooks: (() => void)[] = []
  const disposeHooks: (() => void)[] = []

  // A texture read through a handle learns which draw sampled it here: the
  // draw whose bindings are being built when its getView runs.
  let bindingItem: GpuDrawItem | null = null
  const samplingReceipts = new Map<GpuDrawItem, ((receipt: GpuPassReceipt, owner?: string) => void)[]>()
  const pendingSamples = new Set<GpuDrawItem>()
  const bindDraw: BindDraw = (item) => {
    bindingItem = item
    try {
      return drawBindings(item)
    } finally {
      bindingItem = null
    }
  }

  let solidFrames: SolidFrames | null = null
  // The last frame, when it showed a card that can turn and the solid frame code was not there yet.
  let frameBeforeCode: { readonly receipts: readonly DrawReceipt[]; readonly width: number; readonly height: number; readonly hasBackdropPass: boolean } | null = null
  // A canvas whose cards cannot turn never downloads the solid frame code.
  const loadSolidFrames = () => {
    if (solidFrames || intentionallyDisposed) return
    const code = solidFramesCode(loadSolidFrames)
    if (!code) return
    solidFrames = code.createSolidFrames(device, format, redraw, canvasRests)
    const before = frameBeforeCode
    frameBeforeCode = null
    if (!before) return
    // A card that is turned already may ask for no other frame. One that stands upright needs none.
    const showedTurned = before.receipts.some(({ item }) => code.drawsTurned(item, before.width, before.height))
    if (showedTurned) redraw()
    else if (before.hasBackdropPass) void solidFrames.prepare(true)
  }
  const askForSolidFrames = (receipts: readonly DrawReceipt[], hasBackdropPass: boolean) => {
    const needsCode = !solidFrames && receipts.some(showsTurnableCard)
    frameBeforeCode = needsCode ? { receipts, width: canvas.width, height: canvas.height, hasBackdropPass } : null
    if (needsCode) loadSolidFrames()
  }

  let framesInFlight = 0
  const frameCompleteListeners = new Set<() => void>()
  const frameComplete = () => {
    framesInFlight -= 1
    const listeners = [...frameCompleteListeners]
    frameCompleteListeners.clear()
    for (const fn of listeners) fn()
  }

  const renderer: GpuRenderer = {
    device,
    format,
    isFallbackAdapter,
    maxTextureDimension2D,
    surfaceBindGroupLayout,
    customBindGroupLayout,
    emptyBindGroupLayout,
    backdropBindGroupLayout,
    dummyBackdropBindGroup,
    emptyBindGroup,
    get frameUniformBuffer() {
      return frameRing.buffer
    },
    validationErrors,
    getOrCreatePipelines(key, build) {
      let cached = pipelineCache.get(key)
      if (!cached) {
        cached = build().catch((err) => {
          pipelineCache.delete(key)
          throw err
        })
        pipelineCache.set(key, cached)
      }
      return cached
    },
    prepareBackdropBlur,
    async prepareSolidFrames(hasBackdropPass) {
      await solidFramesCode.settled()
      loadSolidFrames()
      await solidFrames?.prepare(hasBackdropPass)
    },
    framesInFlight: () => framesInFlight,
    onFrameComplete(fn) {
      frameCompleteListeners.add(fn)
      return () => frameCompleteListeners.delete(fn)
    },
    onBeforeSubmit(fn) {
      if (intentionallyDisposed) return () => {}
      beforeSubmitHooks.push(fn)
      return () => {
        const at = beforeSubmitHooks.indexOf(fn)
        if (at >= 0) beforeSubmitHooks.splice(at, 1)
      }
    },
    onDispose(fn) {
      if (intentionallyDisposed) {
        runCallback(fn)
        return () => {}
      }
      disposeHooks.push(fn)
      return () => {
        const at = disposeHooks.indexOf(fn)
        if (at >= 0) disposeHooks.splice(at, 1)
      }
    },
    onSamplingDrawComplete(fn) {
      if (!bindingItem) return
      const waiting = samplingReceipts.get(bindingItem)
      if (waiting) waiting.push(fn)
      else samplingReceipts.set(bindingItem, [fn])
    },
    markSamplePending() {
      if (bindingItem) pendingSamples.add(bindingItem)
    },
    resize(width, height) {
      const w = Math.min(maxTextureDimension2D, Math.max(1, Math.round(width)))
      const h = Math.min(maxTextureDimension2D, Math.max(1, Math.round(height)))
      if (canvas.width !== w) canvas.width = w
      if (canvas.height !== h) canvas.height = h
      ensureDepth(w, h)
    },
    generateMipmaps(texture, mipCount) {
      pushDevScope(device)
      try {
        const encoder = device.createCommandEncoder()
        for (let level = 1; level < mipCount; level++) {
          // Filtering in plain rgba8unorm preserves encoded premultiplied values (decisions.md #48).
          const src = texture.createView({ format: 'rgba8unorm', baseMipLevel: level - 1, mipLevelCount: 1 })
          const dst = texture.createView({ format: 'rgba8unorm', baseMipLevel: level, mipLevelCount: 1 })
          const bg = device.createBindGroup({
            layout: mipLayout,
            entries: [
              { binding: 0, resource: mipSampler },
              { binding: 1, resource: src },
            ],
          })
          const pass = encoder.beginRenderPass({
            colorAttachments: [{ view: dst, loadOp: 'clear', storeOp: 'store' }],
          })
          pass.setPipeline(mipPipeline)
          pass.setBindGroup(0, bg)
          pass.draw(3)
          pass.end()
        }
        device.queue.submit([encoder.finish()])
      } finally {
        popDevScope(device, pushValidationError)
      }
    },
    render(items: DrawList, frameCtx, onSubmitted) {
      const receipts: DrawReceipt[] = []
      let hasBackdropPass = false
      let reveal: ReturnType<typeof admitDraws> | null = null
      beginGpuFrame(device)
      pushDevScope(device)
      try {
        samplingReceipts.clear()
        pendingSamples.clear()
        frameRing.ensureCapacity(items.length)
        reveal = items.sections || items.landings ? admitDraws(items, Boolean(blurEngine), bindDraw, performance.now()) : null
        const { baseIndices, backdropIndices } = orderDraws(items, reveal?.withheld)

        const colorTex = context.getCurrentTexture()
        const encoder = device.createCommandEncoder()
        encodePrePasses(encoder, items, reveal)
        hasBackdropPass = backdropIndices.length > 0 && Boolean(blurEngine)
        const request: FrameRequest = {
          items, canvas: colorTex, hasBackdropPass,
          drawn: hasBackdropPass ? [...baseIndices, ...backdropIndices] : baseIndices,
          bind: bindOnce(bindDraw, reveal?.bindings),
        }
        const { isSolid, bind, base, backdrop } = solidFrames?.passes(request) ?? flatPasses(request)
        items.forEach(writeFrameUniforms(frameRing, frameCtx, isSolid))
        frameRing.flush()
        const pass = encoder.beginRenderPass(base)
        cutToBand(pass, colorTex, frameCtx)

        const slices = depthSlices(items, request.drawn, bind)
        const encodeDraws = (target: GPURenderPassEncoder, indices: readonly number[], backdropBg: GPUBindGroup | null) => {
          let slice = 0
          if (slices.count > 1) setDepthSlice(target, colorTex, slice, slices.count)
          for (const idx of indices) {
            const item = items[idx]!
            const next = slices.of.get(idx) ?? slice
            if (next !== slice) setDepthSlice(target, colorTex, next, slices.count)
            slice = next
            const receipt = encodeDrawItem(target, item, idx * frameRing.stride, backdropBg, bind, isSolid)
            if (receipt) receipts.push({ item, receipt })
          }
        }
        encodeDraws(pass, baseIndices, null)
        pass.end()

        // Pass 2 draws all backdrop-reading surfaces against the single post-pass-1
        // snapshot cropped to the glass union rect, excluding glass behind glass.
        if (backdrop && blurEngine) {
          const backdropBg = blurEngine.encode(
            encoder,
            backdrop.scene,
            colorTex.width,
            colorTex.height,
            items,
            backdropIndices,
            frameCtx.tail[1] || 1,
          )
          const pass2 = encoder.beginRenderPass(backdrop.attachments)
          cutToBand(pass2, colorTex, frameCtx)
          backdrop.drawScene?.(pass2)
          encodeDraws(pass2, backdropIndices, backdropBg)
          pass2.end()
        }

        for (const fn of [...beforeSubmitHooks]) runCallback(fn)
        device.queue.submit([encoder.finish()])
        onSubmitted()
        framesInFlight += 1
        void device.queue.onSubmittedWorkDone().then(frameComplete, frameComplete)
      } finally {
        popDevScope(device, pushValidationError)
        endGpuFrame(device)
      }

      try {
        for (const r of receipts) {
          const receipt = pendingSamples.has(r.item) ? { ...r.receipt, samplesPending: true } : r.receipt
          runCallback(() => r.item.onPassComplete?.(receipt))
          for (const fn of samplingReceipts.get(r.item) ?? []) runCallback(() => fn(receipt, r.item.owner))
        }
      } finally {
        samplingReceipts.clear()
        pendingSamples.clear()
      }
      askForSolidFrames(receipts, hasBackdropPass)
      reveal?.submitted()
      return receipts.length
    },
    simulateDeviceLoss() {
      device.destroy()
    },
    dispose() {
      if (intentionallyDisposed) return
      intentionallyDisposed = true
      frameCompleteListeners.clear()
      pipelineCache.clear()
      beforeSubmitHooks.length = 0
      while (disposeHooks.length > 0) runCallback(disposeHooks.pop())
      frameRing.dispose()
      retireGpuResource(device, depthTex)
      depthTex = null
      depthView = null
      solidFrames?.dispose()
      blurEngine?.dispose()
      blurEngine = null
      retireGpuResource(device, dummyBackdropTex)
      flushGpuRetirements(device)
      device.destroy()
    },
  }
  rendererCanvases.set(renderer, canvas)
  return renderer
}

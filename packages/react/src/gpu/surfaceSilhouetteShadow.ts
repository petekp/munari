// Vertex-reusing deformed silhouette shadow for `@petepetrash/munari/gpu` —
// lazily loaded when a shadowed Surface uses a displacing material or deformed geometry.
//
// The law: rather than duplicating shader deformation constants into CPU proxy
// bounds, pass 0 projects the Surface's real displaced vertex stage (or the
// fallback vertex mask for CPU `ctx.deform()` geometry) onto `z = 0` into an
// `r8unorm` mask (`128x128`), blurs it in two separable Gaussian passes, and
// composites one quad at `layer: -1`, before its card at the card's `renderOrder`.
//
// Ownership: `surfaceShadow.ts` owns analytic CSS layers & elevation crossfade;
// this module owns deformed silhouette render targets & blur passes.

import { mat4Identity, mat4Multiply, type Mat4 } from './math'
import { BLUR_WGSL, COMPOSITE_WGSL } from './surfaceSilhouetteShaders'
import {
  SHADOW_MASK_FALLBACK_VERT_WGSL,
  SHADOW_MASK_FRAG_WGSL,
  SHADOW_MASK_TARGET,
  SHADOW_Z,
} from './surfaceShadowConstants'
import {
  createPlaneGeometry,
  FRAME_UNIFORM_BYTES,
  type GpuDrawItem,
  type GpuGeometry,
  type GpuMaterial,
  type GpuRenderer,
  type ShadowLight,
} from './webgpu'
import { GPU_BUFFER_USAGE_COPY_DST, GPU_BUFFER_USAGE_UNIFORM, GPU_COLOR_WRITE_ALL, GPU_TEXTURE_USAGE_RENDER_ATTACHMENT, GPU_TEXTURE_USAGE_TEXTURE_BINDING } from './gpuConstants'
import { createUniformWriter } from './gpuUniformWriter'

const MASK_SIZE = 128
// Conservative displacement pad outside card bounds when manifest `displace`
// runs on the GPU beyond static `cardGeo.bounds`, combined with `3.2 * sigma` blur tails.
const MAX_SHADER_XY_PAD_PX = 48
const MAX_SHADER_Z_PAD_PX = 96
const BLUR_CROP_SIGMAS = 3.2

export interface SilhouetteShadowHandle {
  readonly isReady: () => boolean
  prewarm(cardMaterial?: GpuMaterial | null, cardGeo?: GpuGeometry | null): void
  updateDrawItem(params: {
    readonly cardMaterial: GpuMaterial
    readonly cardGeo: GpuGeometry
    readonly worldMat: Mat4
    readonly size: readonly [number, number]
    readonly viewportSize: readonly [number, number]
    readonly camera: readonly [number, number, number, number]
    readonly radii: readonly [number, number, number, number]
    readonly light: ShadowLight
    readonly sigma: number
    readonly color: readonly [number, number, number]
    readonly alpha: number
    readonly viewProj: Mat4
    readonly cardView: GPUTextureView | null
    readonly cardSampler: GPUSampler
    readonly surfaceShare: readonly [number, number]
    readonly colorWrite: boolean
    readonly renderOrder: number
  }): GpuDrawItem | null
  dispose(): void
}

function buildPlanarShadowMatrix(light: ShadowLight, out: Float32Array): void {
  out.fill(0)
  const [lx, ly, lz] = light
  out[0] = lz
  out[5] = lz
  out[8] = -lx
  out[9] = -ly
  out[11] = -1
  out[15] = lz
}

function writeOrthoZeroToOne(minX: number, maxX: number, minY: number, maxY: number, out: Float32Array): void {
  out.fill(0)
  const w = Math.max(1, maxX - minX)
  const h = Math.max(1, maxY - minY)
  out[0] = 2 / w
  out[5] = 2 / h
  out[10] = 1 / 1000
  out[12] = -(maxX + minX) / w
  out[13] = -(maxY + minY) / h
  out[14] = 0.5
  out[15] = 1
}

function computeCropBounds(
  size: readonly [number, number],
  cardGeo: GpuGeometry,
  worldMat: Mat4,
  light: ShadowLight,
  sigma: number,
): readonly [number, number, number, number] {
  const hw = size[0] * 0.5 + MAX_SHADER_XY_PAD_PX
  const hh = size[1] * 0.5 + MAX_SHADER_XY_PAD_PX
  const minXBound = Math.min(-hw, cardGeo.bounds.minX)
  const maxXBound = Math.max(hw, cardGeo.bounds.maxX)
  const minYBound = Math.min(-hh, cardGeo.bounds.minY)
  const maxYBound = Math.max(hh, cardGeo.bounds.maxY)
  const minZBound = Math.min(-MAX_SHADER_Z_PAD_PX, cardGeo.bounds.minZ)
  const maxZBound = Math.max(MAX_SHADER_Z_PAD_PX, cardGeo.bounds.maxZ)
  const pad = Math.max(16, sigma * BLUR_CROP_SIGMAS)
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity

  for (const x of [minXBound, maxXBound]) {
    for (const y of [minYBound, maxYBound]) {
      for (const z of [minZBound, maxZBound]) {
        const wx = worldMat[0]! * x + worldMat[4]! * y + worldMat[8]! * z + worldMat[12]!
        const wy = worldMat[1]! * x + worldMat[5]! * y + worldMat[9]! * z + worldMat[13]!
        const wz = worldMat[2]! * x + worldMat[6]! * y + worldMat[10]! * z + worldMat[14]!
        const denom = Math.max(20, light[2] - wz)
        const t = wz / denom
        const px = wx + t * (wx - light[0])
        const py = wy + t * (wy - light[1])
        if (px < minX) minX = px
        if (px > maxX) maxX = px
        if (py < minY) minY = py
        if (py > maxY) maxY = py
      }
    }
  }
  return [minX - pad, maxX + pad, minY - pad, maxY + pad]
}

export function createSilhouetteShadow(renderer: GpuRenderer, invalidate: () => void = () => {}): SilhouetteShadowHandle {
  const { device } = renderer
  let disposed = false
  let blurPipe: GPURenderPipeline | null = null
  let compPipe: GPURenderPipeline | null = null
  let fallbackMaskPipe: GPURenderPipeline | null = null
  let fallbackRequested = false
  let failed = false

  const compGeo = createPlaneGeometry(device, 2, 2, 1, 1)
  const linearSamp = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })
  const maskTexA = device.createTexture({
    size: [MASK_SIZE, MASK_SIZE],
    format: 'r8unorm',
    usage: GPU_TEXTURE_USAGE_RENDER_ATTACHMENT | GPU_TEXTURE_USAGE_TEXTURE_BINDING,
  })
  const maskTexB = device.createTexture({
    size: [MASK_SIZE, MASK_SIZE],
    format: 'r8unorm',
    usage: GPU_TEXTURE_USAGE_RENDER_ATTACHMENT | GPU_TEXTURE_USAGE_TEXTURE_BINDING,
  })
  const viewA = maskTexA.createView()
  const viewB = maskTexB.createView()

  const maskFrameBuf = device.createBuffer({ size: FRAME_UNIFORM_BYTES, usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST })
  const blurHUniformBuf = device.createBuffer({ size: 16, usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST })
  const blurVUniformBuf = device.createBuffer({ size: 16, usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST })
  const compUniformBuf = device.createBuffer({ size: 16, usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST })

  const blurLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: 2, buffer: { type: 'uniform' } },
      { binding: 1, visibility: 2, sampler: { type: 'filtering' } },
      { binding: 2, visibility: 2, texture: { sampleType: 'float', viewDimension: '2d' } },
    ],
  })
  const blurHGroup = device.createBindGroup({
    layout: blurLayout,
    entries: [
      { binding: 0, resource: { buffer: blurHUniformBuf } },
      { binding: 1, resource: linearSamp },
      { binding: 2, resource: viewA },
    ],
  })
  const blurVGroup = device.createBindGroup({
    layout: blurLayout,
    entries: [
      { binding: 0, resource: { buffer: blurVUniformBuf } },
      { binding: 1, resource: linearSamp },
      { binding: 2, resource: viewB },
    ],
  })
  const compCustomGroup = device.createBindGroup({
    layout: renderer.customBindGroupLayout,
    entries: [{ binding: 0, resource: { buffer: compUniformBuf } }],
  })
  const createCompositeSurfaceGroup = (frameBuffer: GPUBuffer) => device.createBindGroup({
    layout: renderer.surfaceBindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: frameBuffer, size: FRAME_UNIFORM_BYTES } },
      { binding: 1, resource: linearSamp },
      { binding: 2, resource: viewA },
    ],
  })
  let compFrameBuffer = renderer.frameUniformBuffer
  let compSurfaceGroup = createCompositeSurfaceGroup(compFrameBuffer)
  const compExtras = [compCustomGroup] as const

  let cachedMaskBg: GPUBindGroup | null = null
  let lastCardView: GPUTextureView | null = null
  let lastCardSamp: GPUSampler | null = null
  const maskFrame = createUniformWriter(device, maskFrameBuf, new Float32Array(FRAME_UNIFORM_BYTES / 4))
  const maskFrameData = maskFrame.data
  const planarMat = new Float32Array(16)
  const orthoMat = new Float32Array(16)
  const planarWorld = new Float32Array(16)
  const compColor = createUniformWriter(device, compUniformBuf, new Float32Array(4))
  const blurH = createUniformWriter(device, blurHUniformBuf, new Float32Array([1, 0, 0, 0]))
  const blurV = createUniformWriter(device, blurVUniformBuf, new Float32Array([0, 1, 0, 0]))
  const compBox = [NaN, NaN, NaN, NaN]
  const shadowWorld = mat4Identity()

  const ensureFallbackMaskPipe = (): GPURenderPipeline | null => {
    if (fallbackMaskPipe) return fallbackMaskPipe
    if (fallbackRequested || failed) return null
    fallbackRequested = true
    void renderer
      .getOrCreatePipelines('munari:silhouette-fallback-mask', async () => {
        const vMod = device.createShaderModule({ label: 'munari-mask-fallback-vert', code: SHADOW_MASK_FALLBACK_VERT_WGSL })
        const fMod = device.createShaderModule({ label: 'munari-mask-fallback-frag', code: SHADOW_MASK_FRAG_WGSL })
        const pipe = await device.createRenderPipelineAsync({
          label: 'munari-silhouette-fallback-mask',
          layout: device.createPipelineLayout({ bindGroupLayouts: [renderer.surfaceBindGroupLayout] }),
          vertex: {
            module: vMod,
            entryPoint: 'vsShadowMask',
            buffers: [
              { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] },
              { arrayStride: 8, attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x2' }] },
            ],
          },
          fragment: { module: fMod, entryPoint: 'fsShadowMask', targets: [SHADOW_MASK_TARGET] },
          primitive: { topology: 'triangle-list', cullMode: 'none' },
        })
        return { color: pipe, warm: pipe }
      })
      .then(
        (p) => {
          if (!disposed) {
            fallbackMaskPipe = p.color
            invalidate()
          }
        },
        () => {
          failed = true
          if (!disposed) invalidate()
        },
      )
    return null
  }

  void renderer
    .getOrCreatePipelines('munari:silhouette-blur', async () => {
      const mod = device.createShaderModule({ label: 'munari-silhouette-blur', code: BLUR_WGSL })
      const pipe = await device.createRenderPipelineAsync({
        label: 'munari-silhouette-blur',
        layout: device.createPipelineLayout({ bindGroupLayouts: [blurLayout] }),
        vertex: { module: mod, entryPoint: 'vsBlur' },
        fragment: { module: mod, entryPoint: 'fsBlur', targets: [{ format: 'r8unorm' }] },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
      })
      return { color: pipe, warm: pipe }
    })
    .then(
      (p) => {
        if (!disposed) {
          blurPipe = p.color
          invalidate()
        }
      },
      () => {
        failed = true
        if (!disposed) invalidate()
      },
    )

  void renderer
    .getOrCreatePipelines('munari:silhouette-comp', async () => {
      const mod = device.createShaderModule({ label: 'munari-silhouette-comp', code: COMPOSITE_WGSL })
      const pipe = await device.createRenderPipelineAsync({
        label: 'munari-silhouette-comp',
        layout: device.createPipelineLayout({
          bindGroupLayouts: [renderer.surfaceBindGroupLayout, renderer.customBindGroupLayout],
        }),
        vertex: {
          module: mod,
          entryPoint: 'vsComp',
          buffers: [
            { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] },
            { arrayStride: 8, attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x2' }] },
          ],
        },
        fragment: {
          module: mod,
          entryPoint: 'fsComp',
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
      (p) => {
        if (!disposed) {
          compPipe = p.color
          invalidate()
        }
      },
      () => {
        failed = true
        if (!disposed) invalidate()
      },
    )

  const compMaterial: GpuMaterial = {
    ready: Promise.resolve(),
    isReady: () => Boolean(blurPipe && compPipe),
    usesDynamicFrameOffset: true,
    needsBackdrop: false,
    writeCustomUniforms() {},
    updateFrameUniforms() {},
    ensureBindGroup() {
      const frameBuffer = renderer.frameUniformBuffer
      if (compFrameBuffer !== frameBuffer) {
        compSurfaceGroup = createCompositeSurfaceGroup(frameBuffer)
        compFrameBuffer = frameBuffer
      }
      return compSurfaceGroup
    },
    extraBindGroups: () => compExtras,
    pipelineFor: (cw) => (cw ? compPipe : null),
    dispose() {},
  }

  return {
    isReady: () => failed || Boolean(blurPipe && compPipe),
    prewarm(cardMaterial, cardGeo) {
      if (cardMaterial?.getShadowMaskPipeline) cardMaterial.getShadowMaskPipeline(invalidate)
      else if (cardGeo?.deformed) ensureFallbackMaskPipe()
    },
    updateDrawItem(params) {
      if (disposed || failed || !blurPipe || !compPipe || !params.cardView) return null
      const usingManifestMask = Boolean(params.cardMaterial.getShadowMaskPipeline)
      const maskPipe = usingManifestMask
        ? params.cardMaterial.getShadowMaskPipeline!(invalidate)
        : ensureFallbackMaskPipe()
      if (!maskPipe) return null

      const [minX, maxX, minY, maxY] = computeCropBounds(
        params.size,
        params.cardGeo,
        params.worldMat,
        params.light,
        params.sigma,
      )
      buildPlanarShadowMatrix(params.light, planarMat)
      writeOrthoZeroToOne(minX, maxX, minY, maxY, orthoMat)
      mat4Multiply(planarMat, params.worldMat, planarWorld)
      const maskMvp = mat4Multiply(orthoMat, planarWorld)

      maskFrameData.fill(0)
      maskFrameData.set(maskMvp, 0)
      maskFrameData.set(planarWorld, 16)
      maskFrameData[32] = params.size[0]
      maskFrameData[33] = params.size[1]
      maskFrameData[34] = params.viewportSize[0]
      maskFrameData[35] = params.viewportSize[1]
      maskFrameData.set(params.radii, 36)
      maskFrameData.set(params.camera, 40)
      maskFrameData[44] = params.light[0]
      maskFrameData[45] = params.light[1]
      maskFrameData[46] = params.light[2]
      maskFrameData[47] = 1
      maskFrameData[56] = 0
      maskFrameData[57] = 0
      maskFrameData[58] = 1
      maskFrameData[59] = 1
      maskFrameData[62] = params.surfaceShare[0]
      maskFrameData[63] = params.surfaceShare[1]
      maskFrame.flush()

      const boxW = Math.max(1, maxX - minX)
      const boxH = Math.max(1, maxY - minY)
      blurH.data[2] = (params.sigma * 3) / boxW
      blurV.data[2] = (params.sigma * 3) / boxH
      blurH.flush()
      blurV.flush()

      compColor.data.set(params.color)
      compColor.data[3] = params.alpha
      compColor.flush()

      const compBoxMoved = compBox[0] !== minX || compBox[1] !== maxX || compBox[2] !== minY || compBox[3] !== maxY
      if (compBoxMoved) {
        compBox.splice(0, 4, minX, maxX, minY, maxY)
        const pos = compGeo.positions
        pos[0] = minX; pos[1] = maxY; pos[2] = SHADOW_Z
        pos[3] = maxX; pos[4] = maxY; pos[5] = SHADOW_Z
        pos[6] = minX; pos[7] = minY; pos[8] = SHADOW_Z
        pos[9] = maxX; pos[10] = minY; pos[11] = SHADOW_Z
        compGeo.updatePositions()
      }

      if (!cachedMaskBg || lastCardView !== params.cardView || lastCardSamp !== params.cardSampler) {
        lastCardView = params.cardView
        lastCardSamp = params.cardSampler
        cachedMaskBg = device.createBindGroup({
          layout: renderer.surfaceBindGroupLayout,
          entries: [
            { binding: 0, resource: { buffer: maskFrameBuf, size: FRAME_UNIFORM_BYTES } },
            { binding: 1, resource: params.cardSampler },
            { binding: 2, resource: params.cardView },
          ],
        })
      }

      const maskBg = cachedMaskBg
      const cardGeo = params.cardGeo
      const extras = usingManifestMask ? params.cardMaterial.extraBindGroups?.() : undefined
      const locs = usingManifestMask ? params.cardMaterial.extraLocations : undefined
      const needsBackdrop = usingManifestMask && Boolean(params.cardMaterial.needsBackdrop)

      const prePass = (encoder: GPUCommandEncoder) => {
        const p0 = encoder.beginRenderPass({
          colorAttachments: [{ view: viewA, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' }],
        })
        p0.setPipeline(maskPipe)
        p0.setBindGroup(0, maskBg, [0])
        if (extras) {
          for (let i = 0; i < extras.length; i++) p0.setBindGroup(i + 1, extras[i]!)
        }
        if (needsBackdrop) p0.setBindGroup(2, renderer.dummyBackdropBindGroup)
        p0.setVertexBuffer(0, cardGeo.posBuffer)
        p0.setVertexBuffer(1, cardGeo.uvBuffer)
        if (locs) {
          for (let i = 0; i < locs.length; i++) {
            const loc = locs[i]!
            const buf = cardGeo.extraBuffers.get(loc - 2) ?? cardGeo.extraBuffers.get(loc)
            if (buf) p0.setVertexBuffer(2 + i, buf)
          }
        }
        p0.setIndexBuffer(cardGeo.indexBuffer, 'uint32')
        p0.drawIndexed(cardGeo.indexCount)
        p0.end()

        const p1 = encoder.beginRenderPass({
          colorAttachments: [{ view: viewB, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' }],
        })
        p1.setPipeline(blurPipe!)
        p1.setBindGroup(0, blurHGroup)
        p1.draw(3)
        p1.end()

        const p2 = encoder.beginRenderPass({
          colorAttachments: [{ view: viewA, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' }],
        })
        p2.setPipeline(blurPipe!)
        p2.setBindGroup(0, blurVGroup)
        p2.draw(3)
        p2.end()
      }

      return {
        geometry: compGeo,
        material: compMaterial,
        view: viewA,
        sampler: linearSamp,
        modelWorld: shadowWorld,
        mvp: params.viewProj,
        size: params.size,
        radii: params.radii,
        colorWrite: params.colorWrite,
        renderOrder: params.renderOrder,
        layer: -1,
        prePass,
      }
    },
    dispose() {
      disposed = true
      compGeo.dispose()
      maskTexA.destroy()
      maskTexB.destroy()
      maskFrameBuf.destroy()
      blurHUniformBuf.destroy()
      blurVUniformBuf.destroy()
      compUniformBuf.destroy()
      cachedMaskBg = null
    },
  }
}

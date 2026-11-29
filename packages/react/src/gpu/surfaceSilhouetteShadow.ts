// Vertex-reusing deformed silhouette shadow for `@petepetrash/munari/gpu` —
// lazily loaded when a shadowed Surface uses a displacing material or deformed geometry.
//
// The law: rather than duplicating shader deformation constants into CPU proxy
// bounds, pass 0 projects the Surface's real displaced vertex stage (or the
// fallback vertex mask for CPU `ctx.deform()` geometry) onto `z = 0` into an
// `r8unorm` mask (`128x128`), blurs it in two separable Gaussian passes, and
// composites one quad at `drawOrder: -1` before its card.
//
// Ownership: `surfaceShadow.ts` owns analytic CSS layers & elevation crossfade;
// this module owns deformed silhouette render targets & blur passes.

import { mat4Identity, mat4Multiply, type Mat4 } from './math'
import {
  FRAME_UNIFORMS_WGSL,
  GPU_BUFFER_USAGE,
  GPU_COLOR_WRITE_ALL,
  GPU_TEXTURE_USAGE,
  SHADOW_MASK_FALLBACK_VERT_WGSL,
  SHADOW_MASK_FRAG_WGSL,
  SHADOW_Z,
} from './surfaceShadowConstants'
import {
  createPlaneGeometry,
  type GpuDrawItem,
  type GpuGeometry,
  type GpuMaterial,
  type GpuRenderer,
  type ShadowLight,
} from './webgpu'

const MASK_SIZE = 128
// Conservative displacement pad outside card bounds when manifest `displace`
// runs on the GPU beyond static `cardGeo.bounds`, combined with `3.2 * sigma` blur tails.
const MAX_SHADER_XY_PAD_PX = 48
const MAX_SHADER_Z_PAD_PX = 96
const BLUR_CROP_SIGMAS = 3.2

const BLUR_WGSL = /* wgsl */ `
struct BlurParams {
  stepAndRadius: vec4f, // [dirX, dirY, radiusUv, 0]
};
@group(0) @binding(0) var<uniform> params: BlurParams;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var srcTex: texture_2d<f32>;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vsBlur(@builtin(vertex_index) vid: u32) -> VsOut {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var u = array<vec2f, 3>(vec2f(0.0, 1.0), vec2f(2.0, 1.0), vec2f(0.0, -1.0));
  var out: VsOut;
  out.pos = vec4f(p[vid], 0.0, 1.0);
  out.uv = u[vid];
  return out;
}

@fragment
fn fsBlur(@location(0) uv: vec2f) -> @location(0) vec4f {
  let stepDir = params.stepAndRadius.xy;
  let radiusUv = params.stepAndRadius.z;
  var acc = 0.0;
  var wsum = 0.0;
  for (var i = 0; i < 29; i = i + 1) {
    let t = (f32(i) - 14.0) / 14.0;
    let s = t * 3.0;
    let w = exp(-0.5 * s * s);
    let suv = clamp(uv + stepDir * (t * radiusUv), vec2f(0.0), vec2f(1.0));
    acc = acc + textureSampleLevel(srcTex, samp, suv, 0.0).r * w;
    wsum = wsum + w;
  }
  let v = acc / max(wsum, 1e-5);
  return vec4f(v, v, v, v);
}
`

const COMPOSITE_WGSL = /* wgsl */ `${FRAME_UNIFORMS_WGSL}
struct SilhouetteUniforms {
  colorAlpha: vec4f,
};
@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var maskTex: texture_2d<f32>;
@group(1) @binding(0) var<uniform> u: SilhouetteUniforms;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vsComp(@location(0) position: vec3f, @location(1) uv: vec2f) -> VsOut {
  var out: VsOut;
  out.pos = frame.mvp * vec4f(position, 1.0);
  out.uv = vec2f(uv.x, 1.0 - uv.y);
  return out;
}

@fragment
fn fsComp(@location(0) uv: vec2f) -> @location(0) vec4f {
  let m = textureSample(maskTex, samp, uv).r;
  let a = clamp(m * u.colorAlpha.a, 0.0, 1.0);
  if (a < 0.002) {
    discard;
  }
  return vec4f(u.colorAlpha.rgb * a, a);
}
`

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
    readonly colorWrite: boolean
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
    usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
  })
  const maskTexB = device.createTexture({
    size: [MASK_SIZE, MASK_SIZE],
    format: 'r8unorm',
    usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
  })
  const viewA = maskTexA.createView()
  const viewB = maskTexB.createView()

  const maskFrameBuf = device.createBuffer({ size: 256, usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST })
  const blurHUniformBuf = device.createBuffer({ size: 16, usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST })
  const blurVUniformBuf = device.createBuffer({ size: 16, usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST })
  const compUniformBuf = device.createBuffer({ size: 16, usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST })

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
  const compSurfaceGroup = device.createBindGroup({
    layout: renderer.surfaceBindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: renderer.frameUniformBuffer, size: 256 } },
      { binding: 1, resource: linearSamp },
      { binding: 2, resource: viewA },
    ],
  })
  const compExtras = [compCustomGroup] as const

  let cachedMaskBg: GPUBindGroup | null = null
  let lastCardView: GPUTextureView | null = null
  let lastCardSamp: GPUSampler | null = null
  const maskFrameData = new Float32Array(64)
  const planarMat = new Float32Array(16)
  const orthoMat = new Float32Array(16)
  const planarWorld = new Float32Array(16)
  const compColorArr = new Float32Array(4)
  const blurHData = new Float32Array([1, 0, 0, 0])
  const blurVData = new Float32Array([0, 1, 0, 0])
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
          fragment: { module: fMod, entryPoint: 'fsShadowMask', targets: [{ format: 'r8unorm' }] },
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
    ensureBindGroup: () => compSurfaceGroup,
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
      device.queue.writeBuffer(maskFrameBuf, 0, maskFrameData)

      const boxW = Math.max(1, maxX - minX)
      const boxH = Math.max(1, maxY - minY)
      blurHData[2] = (params.sigma * 3) / boxW
      blurVData[2] = (params.sigma * 3) / boxH
      device.queue.writeBuffer(blurHUniformBuf, 0, blurHData)
      device.queue.writeBuffer(blurVUniformBuf, 0, blurVData)

      compColorArr[0] = params.color[0]
      compColorArr[1] = params.color[1]
      compColorArr[2] = params.color[2]
      compColorArr[3] = params.alpha
      device.queue.writeBuffer(compUniformBuf, 0, compColorArr)

      const pos = compGeo.positions
      pos[0] = minX; pos[1] = maxY; pos[2] = SHADOW_Z
      pos[3] = maxX; pos[4] = maxY; pos[5] = SHADOW_Z
      pos[6] = minX; pos[7] = minY; pos[8] = SHADOW_Z
      pos[9] = maxX; pos[10] = minY; pos[11] = SHADOW_Z
      compGeo.updatePositions()

      if (!cachedMaskBg || lastCardView !== params.cardView || lastCardSamp !== params.cardSampler) {
        lastCardView = params.cardView
        lastCardSamp = params.cardSampler
        cachedMaskBg = device.createBindGroup({
          layout: renderer.surfaceBindGroupLayout,
          entries: [
            { binding: 0, resource: { buffer: maskFrameBuf, size: 256 } },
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
        drawOrder: -1,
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

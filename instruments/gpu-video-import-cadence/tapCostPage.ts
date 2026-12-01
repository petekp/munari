// Per-tap sampling cost page — times a full-screen pass that samples one paused
// video frame k times per pixel, once through `texture_external` and once through an
// `rgba8unorm` copy of the same frame, with WebGPU timestamp queries. Raw
// WebGPU, so only the sampling path differs between the two variants. Also
// times `copyExternalImageToTexture` of that frame from the GPU gap between two
// timestamped passes submitted around 0, 1 and 4 copies: the first copy's gap
// over none, which includes any time the GPU waits on the copy's submission,
// and the marginal cost of each further copy.

const TARGET_W = 1920
const TARGET_H = 1080
const PASSES_PER_SUBMIT = 8
const WARMUP_ROUNDS = 8
const ROUNDS = 40
const FEW_TAPS = 1
const MANY_TAPS = 5
const TAP_COUNTS = [FEW_TAPS, MANY_TAPS] as const
const COPY_ROUNDS = 40
const MANY_COPIES = 4

// WebGPU usage and map-mode flag values; the DOM typings here do not declare
// the GPUTextureUsage, GPUBufferUsage and GPUMapMode globals.
const TEXTURE_BINDING = 0x04
const TEXTURE_COPY_DST = 0x02
const RENDER_ATTACHMENT = 0x10
const BUFFER_MAP_READ = 0x0001
const BUFFER_COPY_SRC = 0x0004
const BUFFER_COPY_DST = 0x0008
const BUFFER_QUERY_RESOLVE = 0x0200
const MAP_MODE_READ = 0x0001

const params = new URLSearchParams(window.location.search)
const filmUrl = params.get('film') ?? ''

function tapShader(kind: 'external' | 'copy', taps: number): string {
  const decl =
    kind === 'external' ? 'var src: texture_external;' : 'var src: texture_2d<f32>;'
  const sample =
    kind === 'external'
      ? 'textureSampleBaseClampToEdge(src, smp, uv + offset)'
      : 'textureSampleLevel(src, smp, uv + offset, 0.0)'
  return `
@group(0) @binding(0) var smp: sampler;
@group(0) @binding(1) ${decl}
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = array(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(p[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let uv = pos.xy / vec2f(${TARGET_W}.0, ${TARGET_H}.0);
  var acc = vec4f(0.0);
  for (var t = 0u; t < ${taps}u; t++) {
    let offset = vec2f(f32(t) * 0.0021, f32(t) * -0.0013);
    acc += ${sample};
  }
  return acc / ${taps}.0;
}`
}

// copyExternalImageToTexture throws "video element that doesn't have back
// resource" until the seeked frame reaches the compositor, which takes a
// varying number of frames in headless Chrome.
async function copyOnceFrameIsAvailable(device: GPUDevice, video: HTMLVideoElement, copy: GPUTexture) {
  for (let attempt = 0; attempt < 120; attempt++) {
    await new Promise((r) => requestAnimationFrame(r))
    try {
      device.queue.copyExternalImageToTexture({ source: video }, { texture: copy }, [video.videoWidth, video.videoHeight])
      return
    } catch (err) {
      if (attempt === 119) throw err
    }
  }
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN
}

async function measure() {
  const adapter = await navigator.gpu.requestAdapter()
  if (!adapter) throw new Error('no WebGPU adapter')
  if (!adapter.features.has('timestamp-query')) return { skipped: 'timestamp-query unavailable' }
  const device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'] })
  const errors: string[] = []
  device.addEventListener('uncapturederror', (e) => errors.push(e.error.message))

  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.loop = true
  video.src = filmUrl
  video.style.cssText = 'position:fixed;left:0;top:0;width:64px;height:36px'
  document.body.append(video)
  await new Promise<void>((resolve, reject) => {
    video.addEventListener('loadeddata', () => resolve(), { once: true })
    video.addEventListener('error', () => reject(new Error(`video load failed: ${filmUrl}`)), { once: true })
  })
  video.pause()
  await new Promise<void>((resolve) => {
    video.addEventListener('seeked', () => resolve(), { once: true })
    video.currentTime = 1
  })

  const copy = device.createTexture({
    size: [video.videoWidth, video.videoHeight],
    format: 'rgba8unorm',
    usage: TEXTURE_BINDING | TEXTURE_COPY_DST | RENDER_ATTACHMENT,
  })
  const copyView = copy.createView()
  const target = device.createTexture({
    size: [TARGET_W, TARGET_H],
    format: 'rgba8unorm',
    usage: RENDER_ATTACHMENT,
  })
  const targetView = target.createView()
  await copyOnceFrameIsAvailable(device, video, copy)
  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })
  const querySet = device.createQuerySet({ type: 'timestamp', count: PASSES_PER_SUBMIT * 2 })
  const resolveBuf = device.createBuffer({
    size: PASSES_PER_SUBMIT * 16,
    usage: BUFFER_QUERY_RESOLVE | BUFFER_COPY_SRC,
  })
  const readBuf = device.createBuffer({
    size: PASSES_PER_SUBMIT * 16,
    usage: BUFFER_MAP_READ | BUFFER_COPY_DST,
  })

  const variants = TAP_COUNTS.flatMap((taps) =>
    (['external', 'copy'] as const).map((kind) => {
      const module = device.createShaderModule({ code: tapShader(kind, taps) })
      const pipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module },
        fragment: { module, targets: [{ format: 'rgba8unorm' }] },
      })
      return { name: `${kind}-k${taps}`, kind, taps, pipeline, samples: new Array<number>() }
    }),
  )

  for (let round = 0; round < WARMUP_ROUNDS + ROUNDS; round++) {
    await new Promise((r) => requestAnimationFrame(r))
    const first = round % variants.length
    const order = [...variants.slice(first), ...variants.slice(0, first)]
    for (const variant of order) {
      const resource = variant.kind === 'external' ? device.importExternalTexture({ source: video }) : copyView
      const bindGroup = device.createBindGroup({
        layout: variant.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: sampler },
          { binding: 1, resource },
        ],
      })
      const encoder = device.createCommandEncoder()
      for (let p = 0; p < PASSES_PER_SUBMIT; p++) {
        const pass = encoder.beginRenderPass({
          colorAttachments: [{ view: targetView, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
          timestampWrites: { querySet, beginningOfPassWriteIndex: p * 2, endOfPassWriteIndex: p * 2 + 1 },
        })
        pass.setPipeline(variant.pipeline)
        pass.setBindGroup(0, bindGroup)
        pass.draw(3)
        pass.end()
      }
      encoder.resolveQuerySet(querySet, 0, PASSES_PER_SUBMIT * 2, resolveBuf, 0)
      encoder.copyBufferToBuffer(resolveBuf, 0, readBuf, 0, PASSES_PER_SUBMIT * 16)
      device.queue.submit([encoder.finish()])
      await readBuf.mapAsync(MAP_MODE_READ)
      const stamps = new BigUint64Array(readBuf.getMappedRange().slice(0))
      readBuf.unmap()
      const passMs: number[] = []
      for (let p = 0; p < PASSES_PER_SUBMIT; p++) {
        const begin = stamps[p * 2]
        const end = stamps[p * 2 + 1]
        if (begin !== undefined && end !== undefined && end > begin) passMs.push(Number(end - begin) / 1e6)
      }
      if (round >= WARMUP_ROUNDS && passMs.length > 0) variant.samples.push(median(passMs))
    }
  }

  const copyCost = await measureCopyCost(device, video, copy, querySet, resolveBuf, readBuf)

  const quantile = (sorted: readonly number[], q: number) =>
    Number((sorted[Math.floor(sorted.length * q)] ?? Number.NaN).toFixed(4))
  const passMs = variants.map((v) => {
    const sorted = [...v.samples].sort((a, b) => a - b)
    return { variant: v.name, samples: sorted.length, p25: quantile(sorted, 0.25), median: quantile(sorted, 0.5), p75: quantile(sorted, 0.75) }
  })
  const medianOf = (kind: 'external' | 'copy', taps: number) =>
    median(variants.find((v) => v.kind === kind && v.taps === taps)?.samples ?? [])
  const perExtraTapMs = (kind: 'external' | 'copy') =>
    (medianOf(kind, MANY_TAPS) - medianOf(kind, FEW_TAPS)) / (MANY_TAPS - FEW_TAPS)
  const extraTap = { external: Number(perExtraTapMs('external').toFixed(4)), copy: Number(perExtraTapMs('copy').toFixed(4)) }
  const externalOverCopy = TAP_COUNTS.map((taps) => {
    const ext = variants.find((v) => v.kind === 'external' && v.taps === taps)
    const cp = variants.find((v) => v.kind === 'copy' && v.taps === taps)
    if (!ext || !cp || ext.samples.length !== cp.samples.length) return { taps, medianRatio: null }
    const ratios = ext.samples.map((s, i) => s / (cp.samples[i] ?? Number.NaN))
    return { taps, medianRatio: Number(median(ratios).toFixed(3)) }
  })
  return {
    hardwareAdapter: adapter.info ? !adapter.info.isFallbackAdapter : null,
    target: `${TARGET_W}x${TARGET_H}`,
    video: `${video.videoWidth}x${video.videoHeight}`,
    rounds: ROUNDS,
    validationErrors: errors,
    passMs,
    externalOverCopy,
    perExtraTapMs: { ...extraTap, externalOverCopy: Number((extraTap.external / extraTap.copy).toFixed(2)) },
    copyCost,
  }
}

async function measureCopyCost(
  device: GPUDevice,
  video: HTMLVideoElement,
  copy: GPUTexture,
  querySet: GPUQuerySet,
  resolveBuf: GPUBuffer,
  readBuf: GPUBuffer,
) {
  const marker = device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: RENDER_ATTACHMENT })
  const markerView = marker.createView()
  const markerPass = (encoder: GPUCommandEncoder, first: number) => {
    encoder
      .beginRenderPass({
        colorAttachments: [{ view: markerView, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
        timestampWrites: { querySet, beginningOfPassWriteIndex: first, endOfPassWriteIndex: first + 1 },
      })
      .end()
  }
  const gapMs = async (copies: number) => {
    const before = device.createCommandEncoder()
    markerPass(before, 0)
    device.queue.submit([before.finish()])
    let cpuMs = 0
    for (let c = 0; c < copies; c++) {
      const t0 = performance.now()
      device.queue.copyExternalImageToTexture({ source: video }, { texture: copy }, [video.videoWidth, video.videoHeight])
      cpuMs += performance.now() - t0
    }
    const after = device.createCommandEncoder()
    markerPass(after, 2)
    after.resolveQuerySet(querySet, 0, 4, resolveBuf, 0)
    after.copyBufferToBuffer(resolveBuf, 0, readBuf, 0, 32)
    device.queue.submit([after.finish()])
    await readBuf.mapAsync(MAP_MODE_READ, 0, 32)
    const stamps = new BigUint64Array(readBuf.getMappedRange(0, 32).slice(0))
    readBuf.unmap()
    const endBefore = stamps[1]
    const beginAfter = stamps[2]
    const gap = endBefore !== undefined && beginAfter !== undefined && beginAfter > endBefore ? Number(beginAfter - endBefore) / 1e6 : 0
    return { gap, cpuMs }
  }
  const COPY_COUNTS = [0, 1, MANY_COPIES] as const
  const gaps = new Map<number, number[]>(COPY_COUNTS.map((n) => [n, []]))
  const firstCopy: number[] = []
  const extraCopy: number[] = []
  const cpu: number[] = []
  for (let round = 0; round < WARMUP_ROUNDS + COPY_ROUNDS; round++) {
    await new Promise((r) => requestAnimationFrame(r))
    const start = round % COPY_COUNTS.length
    const order = [...COPY_COUNTS.slice(start), ...COPY_COUNTS.slice(0, start)]
    const roundGaps = new Map<number, number>()
    for (const copies of order) {
      const { gap, cpuMs } = await gapMs(copies)
      roundGaps.set(copies, gap)
      if (copies === 1 && round >= WARMUP_ROUNDS) cpu.push(cpuMs)
    }
    if (round < WARMUP_ROUNDS) continue
    for (const [copies, gap] of roundGaps) gaps.get(copies)?.push(gap)
    const g0 = roundGaps.get(0) ?? 0
    const g1 = roundGaps.get(1) ?? 0
    const gMany = roundGaps.get(MANY_COPIES) ?? 0
    firstCopy.push(g1 - g0)
    extraCopy.push((gMany - g1) / (MANY_COPIES - 1))
  }
  marker.destroy()
  const spread = (values: readonly number[]) => {
    const sorted = [...values].sort((a, b) => a - b)
    const at = (q: number) => Number((sorted[Math.floor(sorted.length * q)] ?? Number.NaN).toFixed(4))
    return { p25: at(0.25), median: at(0.5), p75: at(0.75) }
  }
  return {
    video: `${video.videoWidth}x${video.videoHeight}`,
    rounds: firstCopy.length,
    gapMsByCopies: Object.fromEntries(COPY_COUNTS.map((n) => [n, Number(median(gaps.get(n) ?? []).toFixed(4))])),
    firstCopyGpuGapMs: spread(firstCopy),
    extraCopyGpuMs: spread(extraCopy),
    cpuMsPerCopy: Number(median(cpu).toFixed(4)),
  }
}

Object.assign(window, { __tapCost: measure() })

export {}

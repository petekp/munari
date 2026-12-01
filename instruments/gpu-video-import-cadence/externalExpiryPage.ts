// External texture expiry page — checks, in raw WebGPU, the two platform rules
// the external-texture slot relies on (decisions.md #85): an import from a paused
// HTMLVideoElement that is submitted in a later task without importing again,
// and a bind group built in an earlier task that is submitted after the same
// object is imported again.

const params = new URLSearchParams(window.location.search)
const filmUrl = params.get('film') ?? ''

const SHADER = `
@group(0) @binding(0) var smp: sampler;
@group(0) @binding(1) var src: texture_external;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = array(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(p[i], 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  return textureSampleBaseClampToEdge(src, smp, pos.xy / 64.0);
}`
const RENDER_ATTACHMENT = 0x10

const nextFrame = () => new Promise((r) => requestAnimationFrame(r))

async function check() {
  const adapter = await navigator.gpu.requestAdapter()
  if (!adapter) throw new Error('no WebGPU adapter')
  const device = await adapter.requestDevice()
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.src = filmUrl
  video.style.cssText = 'position:fixed;left:0;top:0;width:64px;height:36px'
  document.body.append(video)
  await new Promise<void>((resolve, reject) => {
    video.addEventListener('loadeddata', () => resolve(), { once: true })
    video.addEventListener('error', () => reject(new Error(`video load failed: ${filmUrl}`)), { once: true })
  })
  await new Promise<void>((resolve) => {
    video.addEventListener('seeked', () => resolve(), { once: true })
    video.currentTime = 1
  })

  const module = device.createShaderModule({ code: SHADER })
  const pipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module },
    fragment: { module, targets: [{ format: 'rgba8unorm' }] },
  })
  const target = device.createTexture({ size: [64, 64], format: 'rgba8unorm', usage: RENDER_ATTACHMENT })
  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })
  const bindGroupFor = (ext: GPUExternalTexture) =>
    device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: sampler },
        { binding: 1, resource: ext },
      ],
    })
  const submitError = async (bindGroup: GPUBindGroup) => {
    device.pushErrorScope('validation')
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store' }],
    })
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, bindGroup)
    pass.draw(3)
    pass.end()
    device.queue.submit([encoder.finish()])
    const error = await device.popErrorScope()
    return error ? error.message.split('\n')[0] ?? error.message : null
  }

  let first: GPUExternalTexture | null = null
  for (let attempt = 0; attempt < 120 && !first; attempt++) {
    await nextFrame()
    try {
      first = device.importExternalTexture({ source: video })
    } catch {
      first = null
    }
  }
  if (!first) throw new Error('the paused video never became importable')
  const bindGroup = bindGroupFor(first)

  await nextFrame()
  const staleSubmitError = await submitError(bindGroup)

  await nextFrame()
  const again = device.importExternalTexture({ source: video })
  const reimportedSubmitError = await submitError(bindGroup)

  return {
    sameObjectForUnchangedFrame: again === first,
    staleSubmitError,
    reimportedSubmitError,
  }
}

Object.assign(window, { __externalExpiry: check() })

export {}

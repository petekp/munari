// Shadow mask probe — does the silhouette shadow's mask pass cover a rounded
// corner the way the Surface above it does?
//
// The law: the mask pass and the Surface pass share surfaceRadiusMask
// (packages/react/src/gpu/surfaceRadiusWgsl.ts), whose ramp is one device
// pixel wide along the distance's gradient. Against coverage supersampled
// 16x16 per pixel, that ramp sits within 10 levels on every arc pixel.
//
// The fault (2026-12-06): the mask pass kept its own copy that sized the
// ramp with fwidth(distance), which widens it by up to √2 along an arc. On
// m2's Chrome it read up to 30-32 levels off the reference (mean 15.5-17.5)
// where the shared function reads 10 (mean 3.5-3.9).
//
// Each case renders fsShadowMask from SHADOW_MASK_FRAG_WGSL, with the frame
// uniforms laid out as FrameUniforms, over a full-target quad at device scale
// 1 and 2, and fails when an arc pixel is more than MAX_ARC_ERROR levels off
// the reference or the module reports a compile error. Limits: equal radii on
// a square, no transform; the blur that turns the mask into a shadow is not
// read.
import path from 'node:path'
import { createServer } from '../checkServer.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { launchChrome, requireChrome } from '../findChrome.mjs'
const root = path.resolve(import.meta.dirname, '..', '..')
// Half way between the shared ramp's 10 levels and the fault's 30.
const MAX_ARC_ERROR = 20
const vite = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
const { SHADOW_MASK_FRAG_WGSL } = await vite.ssrLoadModule('/packages/react/src/gpu/surfaceShadowConstants.ts')
const { FRAME_UNIFORM_BYTES } = await vite.ssrLoadModule('/packages/react/src/gpu/surfaceDrawState.ts')
await vite.close()
const browser = await launchChrome({ executablePath: requireChrome(), headless: true, args: WEBGPU_CHROME_ARGS })
const page = await browser.newPage()
const http = await import('node:http')
const srv = http.createServer((_request, s) => { s.setHeader('content-type', 'text/html'); s.end('<!doctype html><body></body>') })
await new Promise((r) => srv.listen(0, '127.0.0.1', r))
await page.goto('http://127.0.0.1:' + srv.address().port + '/')
const cases = [{ px: 64, size: 64, r: 24 }, { px: 64, size: 32, r: 12 }, { px: 96, size: 96, r: 40 }]
const mask = await page.evaluate(async (frag, frameBytes, cases) => {
  const adapter = await navigator.gpu.requestAdapter()
  const device = await adapter.requestDevice()
  const errors = []
  device.addEventListener('uncapturederror', (e) => errors.push(e.error.message))
  const vert = device.createShaderModule({ code: `struct O { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> O { let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); var o: O; o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); o.uv = vec2f(p.x, p.y); return o; }` })
  const fmod = device.createShaderModule({ code: frag })
  const info = await fmod.getCompilationInfo()
  const msgs = info.messages.filter((m) => m.type === 'error').map((m) => m.message)
  if (msgs.length) return { compileErrors: msgs }
  const results = []
  for (const c of cases) {
    const ubuf = device.createBuffer({ size: frameBytes, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
    const u = new Float32Array(frameBytes / 4)
    u[32] = c.size; u[33] = c.size; u[36] = c.r; u[37] = c.r; u[38] = c.r; u[39] = c.r
    device.queue.writeBuffer(ubuf, 0, u)
    const pipe = device.createRenderPipeline({ layout: 'auto', vertex: { module: vert, entryPoint: 'vs' }, fragment: { module: fmod, entryPoint: 'fsShadowMask', targets: [{ format: 'rgba8unorm' }] }, primitive: { topology: 'triangle-list' } })
    const bg = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: ubuf } }] })
    const tex = device.createTexture({ size: [c.px, c.px], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC })
    const bpr = Math.ceil(c.px * 4 / 256) * 256
    const rb = device.createBuffer({ size: bpr * c.px, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
    const enc = device.createCommandEncoder()
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: tex.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] })
    pass.setPipeline(pipe); pass.setBindGroup(0, bg); pass.draw(3); pass.end()
    enc.copyTextureToBuffer({ texture: tex }, { buffer: rb, bytesPerRow: bpr }, [c.px, c.px])
    device.queue.submit([enc.finish()])
    await rb.mapAsync(GPUMapMode.READ)
    const bytes = new Uint8Array(rb.getMappedRange().slice(0))
    const scale = c.size / c.px, half = c.size / 2, S = 16
    let maxArc = 0, maxAll = 0, sumArc = 0, nArc = 0
    for (let y = 0; y < c.px; y++) for (let x = 0; x < c.px; x++) {
      let inside = 0
      for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
        const px = (x + (i + 0.5) / S) * scale - half, py = (y + (j + 0.5) / S) * scale - half
        const dx = Math.abs(px) - half + c.r, dy = Math.abs(py) - half + c.r
        const d = Math.min(Math.max(dx, dy), 0) + Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) - c.r
        if (d <= 0) inside++
      }
      const ref = Math.round(inside / (S * S) * 255), got = bytes[y * bpr + x * 4]
      const err = Math.abs(ref - got)
      const cx = (x + 0.5) * scale - half, cy = (y + 0.5) * scale - half
      const onArc = Math.abs(cx) > half - c.r && Math.abs(cy) > half - c.r && ref > 0 && ref < 255
      if (onArc) { maxArc = Math.max(maxArc, err); sumArc += err; nArc++ }
      maxAll = Math.max(maxAll, err)
    }
    results.push({ ...c, maxArc, meanArc: +(sumArc / nArc).toFixed(2), nArc, maxAll })
  }
  return { errors, results }
}, SHADOW_MASK_FRAG_WGSL, FRAME_UNIFORM_BYTES, cases)
await browser.close()
srv.close()
const failures = []
if (mask.compileErrors) failures.push('compile: ' + mask.compileErrors.join('; '))
for (const e of mask.errors ?? []) failures.push('device: ' + e)
for (const r of mask.results ?? []) {
  const scale = r.px / r.size
  console.log(`  dpr ${scale} radius ${r.r}px: arc max ${r.maxArc} levels, mean ${r.meanArc} over ${r.nArc} pixels`)
  if (r.nArc < 50) failures.push(`dpr ${scale}: only ${r.nArc} arc pixels`)
  if (r.maxArc > MAX_ARC_ERROR) failures.push(`dpr ${scale} radius ${r.r}px: arc pixel ${r.maxArc} levels off, limit ${MAX_ARC_ERROR}`)
}
if (failures.length) {
  console.error('shadow mask: FAIL\n  ' + failures.join('\n  '))
  process.exit(1)
}
console.log('shadow mask: pass')

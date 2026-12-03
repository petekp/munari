// The plume canvas reader — the in-page draw and readback probe:plume samples
// particles with.
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

// In the page: draws one frame and copies the canvas's stored bytes in the
// same task. A WebGPU canvas texture is replaced once the browser presents,
// and a deferred read after the compositor has cleared it is not particle
// evidence. Returns the wait for premultiplied RGBA, rows from the bottom, as
// readPixels returns them. Draws captured back to back share one particle
// clock, because the frame loop cannot run between them. A draw that held an
// object back while its pipelines built throws (completeDraw.ts), so a sample
// first draws until one holds nothing back.
async function installCanvasReader(pixelsUrl, completeDrawUrl) {
  window.__plumeGpuErrors ??= (await import(pixelsUrl)).gpuErrors(window.__r3f.gl)
  const { isCompleteDraw, drawUntilComplete } = await import(completeDrawUrl)
  const readWebGL = (gl, width, height) => {
    const pixels = new Uint8Array(width * height * 4)
    const bound = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, bound)
    if (gl.isContextLost()) throw new Error('plume framebuffer read failed')
    return async () => pixels
  }
  const readWebGPU = (device, texture, width, height) => {
    if (texture.width !== width || texture.height !== height) throw new Error('plume canvas texture does not match the canvas')
    if (texture.format !== 'bgra8unorm' && texture.format !== 'rgba8unorm') throw new Error(`unread canvas format ${texture.format}`)
    const stride = Math.ceil(width * 4 / 256) * 256
    const buffer = device.createBuffer({ size: stride * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
    const encoder = device.createCommandEncoder()
    encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: stride }, [width, height])
    device.queue.submit([encoder.finish()])
    const [red, blue] = texture.format === 'bgra8unorm' ? [2, 0] : [0, 2]
    return async () => {
      await buffer.mapAsync(GPUMapMode.READ)
      const rows = new Uint8Array(buffer.getMappedRange())
      const pixels = new Uint8Array(width * height * 4)
      for (let row = 0; row < height; row++) {
        const from = (height - 1 - row) * stride
        for (let x = 0; x < width; x++) {
          const source = from + x * 4
          const destination = (row * width + x) * 4
          pixels[destination] = rows[source + red]
          pixels[destination + 1] = rows[source + 1]
          pixels[destination + 2] = rows[source + blue]
          pixels[destination + 3] = rows[source + 3]
        }
      }
      buffer.unmap()
      buffer.destroy()
      return pixels
    }
  }
  window.__plumeDrawUntilComplete = (renderer, scene, camera) => drawUntilComplete(renderer, () => {
    renderer.setRenderTarget(null)
    renderer.render(scene, camera)
  })
  window.__plumeDraw = (renderer, scene, camera) => {
    renderer.setRenderTarget(null)
    renderer.render(scene, camera)
    if (!isCompleteDraw(renderer)) throw new Error('a plume draw held an object back while its pipelines built')
    const { width, height } = renderer.domElement
    return renderer.backend.isWebGPUBackend
      ? readWebGPU(renderer.backend.device, renderer.getContext().getCurrentTexture(), width, height)
      : readWebGL(renderer.getContext(), width, height)
  }
}

// Installed as soon as the cloud exists: WebGPU errors are events, so a
// counter made later would miss the startup and layout draws, which the
// WebGL error flag kept until the first read.
export function installReader(page) {
  return page.evaluate(installCanvasReader, '/@fs' + path.join(repoRoot, 'instruments', 'canvasPixels.ts'), '/@fs' + path.join(repoRoot, 'instruments', 'completeDraw.ts'))
}

// Canvas origin — whether a canvas's pixels may be uploaded to the GPU.
//
// A canvas that has drawn cross-origin content is tainted, and the browser
// refuses to upload it: WebGPU ignores the failed copy and still reports the
// texture updated, and the WebGL 2 fallback throws from render().
// FrameSurface checks its source at every publish and uploads `blankCanvas()`
// in its place while the source is tainted (decisions.md #70). The check
// copies one texel of the canvas into a 1×1 texture on the renderer's own
// device or context, and the browser throws a SecurityError for a tainted
// canvas before it copies anything. A readback, which a renderer with neither
// handle falls back to, took 38 to 42 ms per check under HTML-in-canvas.
//
// Ownership: this module answers the question; FrameSurface decides what to draw.

import type { RootState } from '@react-three/fiber'
import { WebGPURenderer } from 'three/webgpu'
import { GPU_TEXTURE_USAGE_COPY_DST, GPU_TEXTURE_USAGE_RENDER_ATTACHMENT } from '../gpu/gpuConstants'

/** Whether a canvas's pixels may be uploaded now. */
export type OriginCheck = (canvas: HTMLCanvasElement) => boolean

const deviceChecks = new WeakMap<GPUDevice, OriginCheck>()
const contextChecks = new WeakMap<WebGL2RenderingContext, OriginCheck>()

/** The origin check that uploads through `renderer`'s own device or context. */
export function rendererOriginCheck(renderer: RootState['gl'] | WebGPURenderer): OriginCheck {
  if (renderer instanceof WebGPURenderer) {
    const { backend } = renderer
    if ('device' in backend && backend.device instanceof GPUDevice) return deviceOriginCheck(backend.device)
  }
  const context = renderer.getContext()
  if (context instanceof WebGL2RenderingContext) return contextOriginCheck(context)
  return canvasIsOriginClean
}

function deviceOriginCheck(device: GPUDevice): OriginCheck {
  const known = deviceChecks.get(device)
  if (known) return known
  // Made at the first check, so a page whose sources are all same-origin
  // never makes it.
  let texture: GPUTexture | null = null
  const check: OriginCheck = (canvas) => {
    texture ??= device.createTexture({
      label: 'munari origin check',
      size: [1, 1],
      format: 'rgba8unorm',
      usage: GPU_TEXTURE_USAGE_COPY_DST | GPU_TEXTURE_USAGE_RENDER_ATTACHMENT,
    })
    const destination = { texture }
    return gpuCopies(canvas, () => device.queue.copyExternalImageToTexture({ source: canvas }, destination, [1, 1]))
  }
  deviceChecks.set(device, check)
  return check
}

function contextOriginCheck(gl: WebGL2RenderingContext): OriginCheck {
  const known = contextChecks.get(gl)
  if (known) return known
  let texture: WebGLTexture | null = null
  // The renderer tracks which texture each unit holds, so the check puts
  // back whatever it found bound.
  const withProbeBound = (copy: () => void) => {
    // SAFETY: TEXTURE_BINDING_2D is a WebGLTexture or null by the WebGL 2 spec.
    const bound = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null
    gl.bindTexture(gl.TEXTURE_2D, texture)
    try {
      copy()
    } finally {
      gl.bindTexture(gl.TEXTURE_2D, bound)
    }
  }
  // A lost context returns from every call without checking anything, and a
  // restored one has dropped the texture, so the check makes it again.
  const check: OriginCheck = (canvas) => {
    if (gl.isContextLost()) return canvasIsOriginClean(canvas)
    if (!gl.isTexture(texture)) {
      texture = gl.createTexture()
      withProbeBound(() => gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 1, 1))
    }
    return gpuCopies(canvas, () => withProbeBound(() => gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, canvas)))
  }
  contextChecks.set(gl, check)
  return check
}

function copies(copy: () => void): boolean {
  try {
    copy()
    return true
  } catch (error) {
    if (error instanceof DOMException && error.name === 'SecurityError') return false
    throw error
  }
}

// A GPU copy refuses some canvases a readback accepts, for reasons other
// than their origin. The readback then answers for them.
function gpuCopies(canvas: HTMLCanvasElement, copy: () => void): boolean {
  try {
    copy()
    return true
  } catch (error) {
    if (error instanceof DOMException && error.name === 'SecurityError') return false
    return canvasIsOriginClean(canvas)
  }
}

let originProbe: CanvasRenderingContext2D | null | undefined

/**
 * Whether a canvas's pixels may be uploaded, read back on the CPU without
 * creating a context on the caller's canvas: drawing it into a private canvas
 * carries its taint there. True where no DOM exists to check with.
 */
export function canvasIsOriginClean(canvas: HTMLCanvasElement): boolean {
  if (originProbe === undefined) {
    originProbe = globalThis.document?.createElement('canvas').getContext('2d', { willReadFrequently: true }) ?? null
  }
  if (!originProbe || canvas.width === 0 || canvas.height === 0) return true
  // Setting the size clears the probe's own taint from an earlier check.
  originProbe.canvas.width = 1
  originProbe.canvas.height = 1
  return copies(() => {
    originProbe?.drawImage(canvas, 0, 0, 1, 1)
    originProbe?.getImageData(0, 0, 1, 1)
  })
}

export function blankCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  return canvas
}

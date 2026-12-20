// SurfaceCanvas renderer factory — probes hardware GPU capability (WebGPU
// fallback adapter / caveated WebGL 2) and boots Three's WebGPURenderer with
// mipmap prebuilds and granted texture-limit tracking.

import { WebGPURenderer, type WebGPURendererParameters } from 'three/webgpu'
import { prebuildMipmapPasses } from './surfaceMipmapPrebuild'
import { RendererStartError, SoftwareRendererSkippedError } from './surfaceRendererStart'
import type { SurfaceSoftwareRendering } from './surfaceSupport'
import { probeWebGpuAdapter, recordGrantedTextureLimit } from './surfaceTextureLimit'

/** The parts of Fiber's renderer defaults the WebGPU renderer uses. */
export interface FiberRendererDefaults {
  readonly canvas: object
  readonly antialias?: boolean
  readonly alpha?: boolean
}

// Fiber 9.8.1 calls this factory once per root and queues the Canvas's
// `configure()` calls until it resolves (decisions.md #69).
export function createSurfaceRenderer(
  parameters: Omit<WebGPURendererParameters, 'canvas'> | undefined,
  softwareRendering: SurfaceSoftwareRendering,
): (defaults: FiberRendererDefaults) => Promise<WebGPURenderer> {
  return (defaults) => {
    // Fiber types its canvas with its own OffscreenCanvas stand-in.
    if (!(defaults.canvas instanceof HTMLCanvasElement)) {
      return Promise.reject(new Error('[munari] SurfaceCanvas needs a DOM canvas'))
    }
    return startSurfaceRenderer(parameters, defaults.canvas, defaults, softwareRendering)
  }
}

const NO_RENDERER_MESSAGE = '[munari] SurfaceCanvas could not start WebGPU or its WebGL 2 fallback'

function acquireHardwareWebglContext(
  canvas: HTMLCanvasElement,
  parameters: Omit<WebGPURendererParameters, 'canvas'> | undefined,
  antialias: boolean | undefined,
): WebGL2RenderingContext | undefined {
  return (
    canvas.getContext('webgl2', {
      antialias: Boolean(parameters?.antialias ?? antialias),
      alpha: true,
      depth: parameters?.depth ?? true,
      stencil: Boolean(parameters?.stencil),
      failIfMajorPerformanceCaveat: true,
    }) ?? undefined
  )
}

// A caveated WebGL 2 request returns null both for a software context and
// for no WebGL 2 at all; only the first is a software renderer to skip. The
// probe asks on a spare canvas, since a canvas keeps its first context.
function hasAnyWebgl2(canvas: HTMLCanvasElement): boolean {
  const context = canvas.ownerDocument.createElement('canvas').getContext('webgl2')
  context?.getExtension('WEBGL_lose_context')?.loseContext()
  return context !== null
}

async function resolveRendererEnv(
  parameters: Omit<WebGPURendererParameters, 'canvas'> | undefined,
  canvas: HTMLCanvasElement,
  antialias: boolean | undefined,
  powerPreference: GPUPowerPreference,
  softwareRendering: SurfaceSoftwareRendering,
) {
  const probe =
    parameters?.forceWebGL || parameters?.device ? null : await probeWebGpuAdapter(powerPreference)
  if (probe?.isFallback && softwareRendering === 'page') throw new SoftwareRendererSkippedError()
  let webglContext = parameters?.context
  if (!probe && !parameters?.device && !webglContext && softwareRendering === 'page') {
    webglContext = acquireHardwareWebglContext(canvas, parameters, antialias)
    if (!webglContext && !hasAnyWebgl2(canvas)) throw new RendererStartError(NO_RENDERER_MESSAGE)
    if (!webglContext) throw new SoftwareRendererSkippedError()
  }
  return { adapterLimit: probe?.maxTextureDimension2D ?? null, webglContext }
}

export async function startSurfaceRenderer(
  parameters: Omit<WebGPURendererParameters, 'canvas'> | undefined,
  canvas: HTMLCanvasElement,
  { antialias, alpha }: FiberRendererDefaults,
  softwareRendering: SurfaceSoftwareRendering = 'page',
): Promise<WebGPURenderer> {
  const powerPreference = parameters?.powerPreference ?? 'high-performance'
  const { adapterLimit, webglContext } = await resolveRendererEnv(
    parameters,
    canvas,
    antialias,
    powerPreference,
    softwareRendering,
  )
  const options: WebGPURendererParameters = {
    antialias,
    alpha,
    ...parameters,
    powerPreference,
    canvas,
  }
  if (webglContext) options.context = webglContext
  if (adapterLimit !== null) {
    options.requiredLimits = { maxTextureDimension2D: adapterLimit, ...parameters?.requiredLimits }
  }
  const renderer = new WebGPURenderer(options)
  try {
    await renderer.init()
  } catch (cause) {
    // Three reaches its WebGL 2 fallback before rejecting, and a missing
    // context surfaces there as a null dereference.
    throw new RendererStartError(NO_RENDERER_MESSAGE, { cause })
  }
  // A renderer without the prebuild still draws; its first mipmapped upload
  // builds the pass with the blocking call instead.
  await prebuildMipmapPasses(renderer).catch(reportError)
  recordGrantedTextureLimit(renderer)
  return renderer
}

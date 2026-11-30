// Surface texture limit — the largest texture side a SurfaceCanvas renderer
// accepts, read from the device it draws with.
//
// The law: the limit is read from the device the renderer draws with, never
// from what was requested, because a larger upload draws nothing on both
// backends (decisions.md #70).
//
// Ownership: SurfaceCanvas asks for the adapter limit before it starts a
// renderer, records the granted limit after, and re-exports
// surfaceTextureLimit for FrameSurface.
import type { RootState } from '@react-three/fiber'
import type { WebGPURenderer } from 'three/webgpu'
import { isFallbackGpuAdapter } from './surfaceSupport'

export interface WebGpuAdapterProbe {
  readonly maxTextureDimension2D: number
  readonly isFallback: boolean
}

const textureLimits = new WeakMap<RootState['gl'] | WebGPURenderer, number>()

/**
 * The largest texture side a SurfaceCanvas renderer accepts. Both backends
 * reject a larger upload and draw nothing, while Three still reports the
 * texture updated (decisions.md #70). Null for a renderer this file did not
 * create.
 */
export function surfaceTextureLimit(renderer: RootState['gl'] | WebGPURenderer): number | null {
  return textureLimits.get(renderer) ?? null
}

/**
 * Probes the WebGPU adapter that Three requests: texture limit plus whether
 * the adapter is software/fallback. Returns null when WebGPU is unavailable.
 */
export async function probeWebGpuAdapter(powerPreference: GPUPowerPreference | undefined): Promise<WebGpuAdapterProbe | null> {
  const gpu = globalThis.navigator?.gpu
  if (!gpu) return null
  // Three requests its adapter with these options; matching them asks the
  // same adapter. TypeScript's DOM types do not list `featureLevel` yet.
  const options: GPURequestAdapterOptions & { readonly featureLevel: 'compatibility' } = { powerPreference, featureLevel: 'compatibility' }
  // A rejection is not a start failure: Three's own request fails the same
  // way inside `init()` and reaches its WebGL 2 fallback from there.
  const adapter = await gpu.requestAdapter(options).catch(() => null)
  if (!adapter) return null
  return {
    maxTextureDimension2D: adapter.limits.maxTextureDimension2D,
    isFallback: isFallbackGpuAdapter(adapter),
  }
}

// Read from what the renderer draws with, not from what was requested: a
// supplied `gl.device` ignores `requiredLimits`.
function grantedTextureLimit(renderer: WebGPURenderer): number | null {
  const context = renderer.getContext()
  if (context instanceof WebGL2RenderingContext) return context.getParameter(context.MAX_TEXTURE_SIZE)
  const { backend } = renderer
  return 'device' in backend && backend.device instanceof GPUDevice ? backend.device.limits.maxTextureDimension2D : null
}

/** Records the limit `renderer` draws with, for `surfaceTextureLimit`. */
export function recordGrantedTextureLimit(renderer: WebGPURenderer): void {
  const limit = grantedTextureLimit(renderer)
  if (limit !== null) textureLimits.set(renderer, limit)
}

// Lazy WebGPU engine bundle — groups pipeline compilation, geometry buffers,
// material manifest drivers, pointer raycasting, and hover bridging behind a
// single `import('./gpuEngine')` split in `SurfaceCanvas`.
//
// The law: fallback/SSR and initial page-only renders never parse or execute
// WebGPU shader/raycast/pointer-forwarder code until `navigator.gpu` exists
// and a canvas initializes.
//
// Ownership: `@petepetrash/munari/gpu`.

import { cameraDistance } from '@munari/core'
import { mat4FromPositionEulerScale, mat4Invert, mat4Multiply, mat4PerspectiveZeroToOne } from './math'
import { computeScrollWindow, type CanvasScrollState } from './scrollWindow'
import { hostInternals, type GpuHost, type SurfaceFrame } from './host'
import { FRAME_KEY_BRIGHTNESS, resolveFrameContext } from './gpuGeometry'
import { surfaceDrawOrderFor } from './gpuPointerGate'
import type { GpuRenderer } from './webgpu'

export { selectSurfaceMaterial } from './surfaceMaterialSlot'
export { createProximityTracker } from './proximity'
export { exclusiveContentRefusal, observeExclusiveContent, requestGpuCrossing } from './surfaceContent'
export { clearCapturePointerMirror, registerPointerLifecycleBridge, syncLiftingSnapshot, syncMaterialBody, syncSurfaceDomHold } from './surfaceDomHold'
export { clearSurfaceGpuSlots, needsSurfaceWorkClaim, observesKeyLight, startSurfaceSlots, updateSurfaceGeometry, updateSurfaceMaterial, updateSurfaceShadow } from './surfaceSlots'

export function invalidateForKeyLight(host: GpuHost): void {
  const internal = hostInternals.get(host)
  if (!internal) return
  for (const surface of internal.surfaces.values()) {
    if (surface.observesKeyLight()) {
      host.invalidate()
      return
    }
  }
}

export function syncScrollViewport(params: {
  readonly hostEl: HTMLElement
  readonly canvasEl: HTMLCanvasElement
  readonly host: GpuHost
  readonly renderer: GpuRenderer | null
  readonly overscan: number
  readonly fov: number
  readonly scroll: CanvasScrollState
  readonly applyStyle: boolean
}): boolean {
  const { hostEl, canvasEl, host, renderer, overscan, fov, scroll, applyStyle } = params
  const { viewport } = host
  const wrapperRect = hostEl.getBoundingClientRect()
  const previousBounds = scroll.lastObservedBounds ?? wrapperRect
  // A draw can see a scroll offset before the browser delivers its scroll event.
  if (!applyStyle || !scroll.lastObservedBounds) scroll.lastObservedBounds = wrapperRect
  const next = computeScrollWindow(wrapperRect, window.innerWidth, window.innerHeight, overscan, scroll.appliedWindow)
  const win = applyStyle ? next.state : scroll.appliedWindow ?? next.state
  if (applyStyle && next.changed) {
    scroll.appliedWindow = next.state
    if (next.state.active) {
      canvasEl.style.width = `${next.state.width}px`
      canvasEl.style.height = `${next.state.height}px`
      canvasEl.style.transform = `translate3d(${next.state.x}px, ${next.state.y}px, 0)`
      canvasEl.style.willChange = 'transform'
    } else {
      canvasEl.style.width = '100%'
      canvasEl.style.height = '100%'
      canvasEl.style.transform = ''
      canvasEl.style.willChange = ''
    }
  }
  const width = Math.max(1, win.width)
  const height = Math.max(1, win.height)
  const dpr = window.devicePixelRatio || 1
  const camZ = cameraDistance(height, fov)
  viewport.left = wrapperRect.left + hostEl.clientLeft + win.x
  viewport.top = wrapperRect.top + hostEl.clientTop + win.y
  viewport.width = width
  viewport.height = height
  viewport.dpr = dpr
  viewport.fov = fov
  viewport.cameraZ = camZ
  const proj = mat4PerspectiveZeroToOne(fov, width / height, 1, camZ * 3, viewport.proj)
  const view = mat4FromPositionEulerScale(0, 0, -camZ, 0, 0, 0, 1, 1, 1, viewport.view)
  mat4Multiply(proj, view, viewport.viewProj)
  mat4Invert(viewport.viewProj, viewport.invViewProj)
  renderer?.resize(width * dpr, height * dpr)
  if (applyStyle || next.changed) return next.changed
  const internal = hostInternals.get(host)
  if (!internal?.surfaces.size) return false
  if (!win.active) return true
  const moved = wrapperRect.left !== previousBounds.left || wrapperRect.top !== previousBounds.top
  return moved && scroll.redrawOnMove
}

export function drawSurfaceFrame(
  host: GpuHost, renderer: GpuRenderer, dtMs: number, frameTail: Float32Array<ArrayBuffer>,
): boolean {
  const internal = hostInternals.get(host)
  const drawOrder = surfaceDrawOrderFor(renderer)
  const frame: SurfaceFrame = {
    dtMs, elapsedMs: host.elapsedMs, viewport: host.viewport, items: [], surfaceDrawOrder: drawOrder.begin(), usesViewport: false, usesKeyLight: false,
  }
  if (internal) {
    const surfaces = [...internal.surfaces.values()]
    const rects = surfaces.map(surface => surface.pageEl()?.getBoundingClientRect() ?? null)
    surfaces.forEach((surface, index) => surface.tick(frame, rects[index]))
  }
  const uniforms = resolveFrameContext(frame.viewport, host.lighting, frame.elapsedMs, dtMs, frameTail)
  renderer.render(frame.items, uniforms)
  drawOrder.commit()
  return frame.usesViewport || (frame.usesKeyLight && uniforms.tail[FRAME_KEY_BRIGHTNESS] !== 0)
}
export { clearCaptureHover, enterCaptureHover, installPointerGate, leaveCaptureToPage } from './gpuPointerGate'
export { advanceAndTickSurface } from './surfaceTick'
export {
  createGpuRenderer,
  createGpuSurfaceTexture,
  createPlaneGeometry,
  deformGpuGeometry,
  resolveShadowLight,
} from './webgpu'

export type GpuEngine = typeof import('./gpuEngine')

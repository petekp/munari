// Video draw coordinator for `@petepetrash/munari/gpu` — resolves a dynamic
// material's `@group(1)` in each draw task when it has `external-texture` or
// `video-copy` slots, and chooses the primary, fallback or skipped draw.
//
// The law: every external slot imports in the draw task, and every copy slot
// copies a new frame there, before the draw is encoded. A slot without a
// picture swaps to a render-pass-compatible fallback material, a `2x2`
// transparent `VideoFrame` (external) or a `1x1` transparent texture (copy)
// (`decisions.md #85`). The `@group(1)` bind group is rebuilt only when an
// import returns a different object or a view changes. Chrome returns the same
// object while the video frame is unchanged, and re-importing it makes a bind
// group that holds it valid for the new task. Before this, every draw built a
// bind group: 6 per render for 6 playing cards, against 2.5 new frames. A
// texture submitted in a later task without a new import fails with "External
// texture used in a submit is not active", even on a paused video, so imports
// cannot be skipped (M2 hardware Chrome 159, 2026-12-01,
// `instruments/gpu-video-import-cadence`).
//
// Ownership: `@petepetrash/munari/gpu` (`dynamicTextures.ts` loads this module with a
// dynamic `import()` only for a material with a video slot, so a page without one never
// fetches it or `videoCopy.ts`; `decisions.md #85`).

import type { DynamicBoundSlot, DynamicTexture2DSlot } from './externalTexture'
import { buildGroup1Entries, importExternalVideoTexture, isExternalTextureSlot } from './slotBinding'
import type { GpuRenderer } from './gpuGeometry'
import type { GpuMaterial } from './gpuDrawTypes'
import { createVideoCopy } from './videoCopy'

export type VideoDrawState =
  | { readonly mode: 'primary'; readonly group1: GPUBindGroup }
  | { readonly mode: 'fallback' }
  | { readonly mode: 'skip' }

function getFallbackVideoFrame(holder: { fallbackVideoFrame: VideoFrame | null | undefined }): VideoFrame | null {
  if (holder.fallbackVideoFrame !== undefined) return holder.fallbackVideoFrame
  if (!('VideoFrame' in globalThis) || !globalThis.VideoFrame) {
    holder.fallbackVideoFrame = null
    return null
  }
  try {
    holder.fallbackVideoFrame = new globalThis.VideoFrame(new Uint8Array(16), {
      format: 'RGBA',
      codedWidth: 2,
      codedHeight: 2,
      timestamp: 0,
    })
  } catch {
    holder.fallbackVideoFrame = null
  }
  return holder.fallbackVideoFrame
}

const FALLBACK_DRAW: VideoDrawState = { mode: 'fallback' }
const SKIP_DRAW: VideoDrawState = { mode: 'skip' }

export interface VideoDrawCoordinator {
  readonly beginPipelineDraw: () => VideoDrawState
  readonly activeState: () => VideoDrawState | null
  readonly consumeExtraBindGroups: () => readonly GPUBindGroup[]
  /** The primary draw's `@group(1)` for another pass in this task, such as the shadow mask; null on a fallback or skipped draw. */
  readonly maskBindGroups: () => readonly GPUBindGroup[] | null
  readonly clear: () => void
}

export function createVideoDrawCoordinator(params: {
  readonly renderer: GpuRenderer
  readonly slots: readonly DynamicBoundSlot[]
  readonly samplers: readonly (GPUSampler | null)[]
  readonly group1Layout: GPUBindGroupLayout
  readonly customBuffer: GPUBuffer | null
  readonly fallbackView: GPUTextureView
  readonly transparentView: GPUTextureView
  readonly fallbackHolder: { fallbackVideoFrame: VideoFrame | null | undefined }
  readonly fallbackMat: GpuMaterial | null
}): VideoDrawCoordinator {
  const { renderer, slots, samplers, group1Layout, customBuffer, fallbackView, transparentView, fallbackHolder, fallbackMat } =
    params
  const { device } = renderer
  let currentDraw: VideoDrawState | null = null
  // The shadow mask pass resolves the slots just before the Surface's own
  // draw in the same task, and the draw reuses that import.
  let maskDraw: VideoDrawState | null = null
  let drawFromPipeline = false
  let clearScheduled = false
  let boundGroup1: VideoDrawState | null = null
  const copies = slots.map((s) => (s.kind === 'video-copy' ? createVideoCopy(device, s.colorSpace) : null))
  const boundResources: (GPUTextureView | GPUExternalTexture | null)[] = slots.map(() => null)
  const drawResources: (GPUTextureView | GPUExternalTexture)[] = []

  const scheduleClearDraw = () => {
    if (clearScheduled) return
    clearScheduled = true
    queueMicrotask(() => {
      currentDraw = null
      maskDraw = null
      drawFromPipeline = false
      clearScheduled = false
    })
  }

  // Video slots resolve first: a 2D slot's `getView` claims the draw samples
  // its texture (`decisions.md #95`), so it runs only once the primary draw is chosen.
  const isVideoSlot = (s: DynamicBoundSlot) => isExternalTextureSlot(s) || s.kind === 'video-copy'
  const resolveOrder = [...slots.keys()].sort((a, b) => Number(isVideoSlot(slots[b]!)) - Number(isVideoSlot(slots[a]!)))

  const resolveVideoDraw = (): VideoDrawState => {
    let changed = false
    for (const i of resolveOrder) {
      const s = slots[i]!
      let resource: GPUTextureView | GPUExternalTexture
      if (isExternalTextureSlot(s)) {
        let ext = importExternalVideoTexture(device, s.getSource(renderer), s.colorSpace)
        if (!ext) {
          if (fallbackMat) return FALLBACK_DRAW
          ext = importExternalVideoTexture(device, getFallbackVideoFrame(fallbackHolder), s.colorSpace)
        }
        if (!ext) return SKIP_DRAW
        resource = ext
      } else if (s.kind === 'video-copy') {
        const source = s.getSource(renderer)
        const copied = source ? (copies[i]?.view(source) ?? null) : null
        if (!copied && fallbackMat) return FALLBACK_DRAW
        resource = copied ?? transparentView
      } else {
        resource = textureView(s)
      }
      if (resource !== boundResources[i]) changed = true
      drawResources[i] = resource
    }
    if (changed || !boundGroup1) {
      return bindGroup1()
    }
    return boundGroup1
  }

  const textureView = (s: DynamicTexture2DSlot) => {
    const view = s.getView(renderer)
    if (!view) renderer.markSamplePending()
    return view ?? fallbackView
  }

  const bindGroup1 = (): VideoDrawState => {
    const entries = buildGroup1Entries(slots, samplers, drawResources, customBuffer)
    boundGroup1 = { mode: 'primary', group1: device.createBindGroup({ layout: group1Layout, entries }) }
    for (let i = 0; i < slots.length; i++) boundResources[i] = drawResources[i]!
    return boundGroup1
  }

  // A 2D slot's `getView` tells the sampled Surface which draw shows it. The
  // shadow mask resolved the reused draw outside any draw's binding, so the
  // draw reads its 2D views again and binds the ones it read, keeping this
  // task's video imports (`decisions.md #95`). A fallback draw binds none of them.
  const rebindTextureSlots = (draw: VideoDrawState): VideoDrawState => {
    if (draw.mode !== 'primary') return draw
    let changed = false
    for (const [i, s] of slots.entries()) {
      if (isExternalTextureSlot(s) || s.kind === 'video-copy') continue
      const resource = textureView(s)
      if (resource !== boundResources[i]) changed = true
      drawResources[i] = resource
    }
    return changed ? bindGroup1() : draw
  }

  return {
    beginPipelineDraw() {
      const reused = maskDraw
      currentDraw = reused ? rebindTextureSlots(reused) : resolveVideoDraw()
      maskDraw = null
      drawFromPipeline = true
      scheduleClearDraw()
      return currentDraw
    },
    activeState: () => currentDraw,
    maskBindGroups() {
      currentDraw ??= resolveVideoDraw()
      maskDraw = currentDraw
      scheduleClearDraw()
      return currentDraw.mode === 'primary' ? [currentDraw.group1] : null
    },
    consumeExtraBindGroups() {
      if (!drawFromPipeline || !currentDraw) return []
      drawFromPipeline = false
      if (currentDraw.mode === 'fallback') return fallbackMat?.extraBindGroups?.() ?? []
      if (currentDraw.mode === 'skip') return []
      return [currentDraw.group1]
    },
    clear() {
      currentDraw = null
      maskDraw = null
      drawFromPipeline = false
      boundGroup1 = null
      boundResources.fill(null)
      drawResources.length = 0
      for (const copy of copies) copy?.release()
    },
  }
}

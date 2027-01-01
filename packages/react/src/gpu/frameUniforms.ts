// Frame uniforms — what each draw of a frame reads about its card and its canvas.
//
// The law: all draws share one buffer, and each binds its own `512 B` slot with
// a dynamic offset, so several Surfaces never overwrite one another's values.
// The buffer grows with the number of draws and never shrinks. A material that
// does not use the dynamic offset gets its values through
// `updateFrameUniforms` instead.
//
// A bent card's nearest and farthest vertices fill the depth slice it draws in
// (webgpuDraws.ts). The camera's near plane stands 1 px from the eye, so
// without this one slice of 100 told a card's layers apart only in steps of
// 5.5 px (calculated).
//
// Ownership: this module lays out and writes the values; webgpu.ts decides
// which draws a frame has.

import type { GpuDrawItem } from './gpuDrawTypes'
import { GPU_BUFFER_USAGE_COPY_DST, GPU_BUFFER_USAGE_UNIFORM } from './gpuConstants'
import { retireGpuResource } from './gpuRetire'
import type { GpuFrameContext } from './gpuGeometry'
import type { Aabb, Mat4 } from './math'
import { FRAME_UNIFORM_BYTES } from './surfaceDrawState'

const DEFAULT_UV_RECT = [0, 0, 1, 1] as const
const FULL_SHARE = [1, 1] as const
const NO_ORIGIN = [0, 0] as const

export function createFrameRing(device: GPUDevice) {
  const align = Math.max(256, device.limits.minUniformBufferOffsetAlignment || 256)
  const stride = Math.ceil(FRAME_UNIFORM_BYTES / align) * align
  const strideFloats = stride / 4
  let capacity = 32
  let buffer = device.createBuffer({
    size: stride * capacity,
    usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST,
  })
  let staging = new Float32Array(strideFloats * capacity)
  let firstDirty = Infinity
  let lastDirty = -1

  return {
    stride,
    get buffer() {
      return buffer
    },
    ensureCapacity(draws: number) {
      if (draws <= capacity) return
      retireGpuResource(device, buffer)
      capacity = Math.max(draws, capacity * 2)
      buffer = device.createBuffer({
        size: stride * capacity,
        usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST,
      })
      staging = new Float32Array(strideFloats * capacity)
      firstDirty = Infinity
      lastDirty = -1
    },
    write(
      slot: number,
      mvp: Mat4,
      modelWorld: Mat4,
      size: readonly [number, number],
      radii: readonly [number, number, number, number],
      frameCtx: GpuFrameContext,
      uvRect: readonly [number, number, number, number],
      deformed: boolean,
      cornersCarried: boolean,
      surfaceShare: readonly [number, number],
      paintOrigin: readonly [number, number],
      strength: number,
    ) {
      const base = slot * strideFloats
      staging.set(mvp, base)
      staging.set(modelWorld, base + 16)
      staging[base + 32] = size[0]
      staging[base + 33] = size[1]
      staging[base + 34] = frameCtx.viewportW
      staging[base + 35] = frameCtx.viewportH
      staging.set(radii, base + 36)
      staging.set(frameCtx.tail, base + 40)
      staging.set(uvRect, base + 56)
      // _r1: deformed, corners carried, then the box's share of the texture; then where its paint starts and how much of an effect shows.
      staging[base + 60] = deformed ? 1 : 0
      staging[base + 61] = cornersCarried ? 1 : 0
      staging[base + 62] = surfaceShare[0]
      staging[base + 63] = surfaceShare[1]
      staging.set(paintOrigin, base + 64)
      staging[base + 66] = strength
      if (slot < firstDirty) firstDirty = slot
      if (slot > lastDirty) lastDirty = slot
    },
    flush() {
      if (lastDirty < firstDirty) return
      const offsetFloats = firstDirty * strideFloats
      const countFloats = (lastDirty - firstDirty + 1) * strideFloats
      device.queue.writeBuffer(buffer, offsetFloats * 4, staging, offsetFloats, countFloats)
      firstDirty = Infinity
      lastDirty = -1
    },
    dispose() {
      firstDirty = Infinity
      lastDirty = -1
      retireGpuResource(device, buffer)
    },
  }
}

// Room past the nearest and farthest vertex, in px, so that rounding clips neither.
const DEPTH_MARGIN_PX = 0.5

/** `mvp` with the depth of everything in `bounds` spread over the whole range, or `mvp` itself where part of it lies outside the camera's own range. */
export function spreadDepth(mvp: Mat4, { minX, maxX, minY, maxY, minZ, maxZ }: Aabb): Mat4 {
  const row = (at: number, x: number, y: number, z: number) => (mvp[at] ?? 0) * x + (mvp[at + 4] ?? 0) * y + (mvp[at + 8] ?? 0) * z + (mvp[at + 12] ?? 0)
  let nearest = Infinity
  let farthest = -Infinity
  for (const x of [minX, maxX]) for (const y of [minY, maxY]) for (const z of [minZ, maxZ]) {
    const distance = row(3, x, y, z)
    const depth = row(2, x, y, z)
    if (depth < 0 || depth > distance) return mvp
    nearest = Math.min(nearest, distance)
    farthest = Math.max(farthest, distance)
  }
  nearest -= DEPTH_MARGIN_PX
  farthest += DEPTH_MARGIN_PX
  if (nearest <= 0) return mvp
  // Depth is linear in 1 / distance, as in the camera's own projection.
  const scale = 1 / (1 / nearest - 1 / farthest)
  const spread = new Float32Array(mvp)
  for (let column = 0; column < 4; column += 1) {
    const toDistance = mvp[column * 4 + 3] ?? 0
    spread[column * 4 + 2] = scale * (toDistance / nearest - (column === 3 ? 1 : 0))
  }
  return spread
}

/** Writes one draw's values into the slot of its place in the frame. A solid frame's cut draws are told they have no margin. */
export function writeFrameUniforms(frameRing: ReturnType<typeof createFrameRing>, frameCtx: GpuFrameContext, isSolid: boolean) {
  return (item: GpuDrawItem, index: number) => {
    if (item.material.usesDynamicFrameOffset) {
      // A shader that moves the vertices can take them past the bounds known here.
      const spansBounds = item.geometry.deformed && !item.material.deformsVertices
      frameRing.write(
        index, spansBounds ? spreadDepth(item.mvp, item.geometry.bounds) : item.mvp, item.modelWorld, item.size, item.radii, frameCtx,
        (isSolid && item.cutAtBox ? null : item.uvRect) ?? DEFAULT_UV_RECT, item.geometry.deformed, item.cornersCarried === true,
        item.surfaceShare ?? FULL_SHARE,
        item.paintOrigin ?? NO_ORIGIN,
        item.strength ?? 1,
      )
    } else {
      item.material.updateFrameUniforms(item.mvp, item.modelWorld, item.size, item.radii)
    }
  }
}

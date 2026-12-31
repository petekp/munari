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
import type { GpuFrameContext } from './gpuGeometry'
import type { Aabb, Mat4 } from './math'
import { FRAME_UNIFORM_BYTES } from './surfaceDrawState'

const DEFAULT_UV_RECT = [0, 0, 1, 1] as const
const FULL_SHARE = [1, 1] as const
const NO_ORIGIN = [0, 0] as const

export function createFrameRing(device: GPUDevice) {
  const align = Math.max(256, device.limits.minUniformBufferOffsetAlignment || 256)
  const stride = Math.ceil(FRAME_UNIFORM_BYTES / align) * align
  let capacity = 32
  let buffer = device.createBuffer({
    size: stride * capacity,
    usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST,
  })
  const scratch = new Float32Array(FRAME_UNIFORM_BYTES / 4)

  return {
    stride,
    get buffer() {
      return buffer
    },
    ensureCapacity(draws: number) {
      if (draws <= capacity) return
      buffer.destroy()
      capacity = Math.max(draws, capacity * 2)
      buffer = device.createBuffer({
        size: stride * capacity,
        usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST,
      })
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
      scratch.set(mvp, 0)
      scratch.set(modelWorld, 16)
      scratch[32] = size[0]
      scratch[33] = size[1]
      scratch[34] = frameCtx.viewportW
      scratch[35] = frameCtx.viewportH
      scratch.set(radii, 36)
      scratch.set(frameCtx.tail, 40)
      scratch.set(uvRect, 56)
      // _r1: deformed, corners carried, then the box's share of the texture; then where its paint starts and how much of an effect shows.
      scratch[60] = deformed ? 1 : 0
      scratch[61] = cornersCarried ? 1 : 0
      scratch[62] = surfaceShare[0]
      scratch[63] = surfaceShare[1]
      scratch.set(paintOrigin, 64)
      scratch[66] = strength
      device.queue.writeBuffer(buffer, slot * stride, scratch)
    },
    dispose() {
      buffer.destroy()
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

// Frame uniforms — what each draw of a frame reads about its card and its canvas.
//
// The law: all draws share one buffer, and each binds its own `512 B` slot with
// a dynamic offset, so several Surfaces never overwrite one another's values.
// The buffer grows with the number of draws and never shrinks. A material that
// does not use the dynamic offset gets its values through
// `updateFrameUniforms` instead.
//
// Ownership: this module lays out and writes the values; webgpu.ts decides
// which draws a frame has.

import type { GpuDrawItem } from './gpuDrawTypes'
import { GPU_BUFFER_USAGE_COPY_DST, GPU_BUFFER_USAGE_UNIFORM } from './gpuConstants'
import type { GpuFrameContext } from './gpuGeometry'
import type { Mat4 } from './math'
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
      // _r1: deformed, corners carried, then the box's share of the texture; then where its paint starts.
      scratch[60] = deformed ? 1 : 0
      scratch[61] = cornersCarried ? 1 : 0
      scratch[62] = surfaceShare[0]
      scratch[63] = surfaceShare[1]
      scratch.set(paintOrigin, 64)
      device.queue.writeBuffer(buffer, slot * stride, scratch)
    },
    dispose() {
      buffer.destroy()
    },
  }
}

/** Writes one draw's values into the slot of its place in the frame. */
export function writeFrameUniforms(frameRing: ReturnType<typeof createFrameRing>, frameCtx: GpuFrameContext) {
  return (item: GpuDrawItem, index: number) => {
    if (item.material.usesDynamicFrameOffset) {
      frameRing.write(
        index, item.mvp, item.modelWorld, item.size, item.radii, frameCtx,
        item.uvRect ?? DEFAULT_UV_RECT, item.geometry.deformed, item.cornersCarried === true,
        item.surfaceShare ?? FULL_SHARE,
        item.paintOrigin ?? NO_ORIGIN,
      )
    } else {
      item.material.updateFrameUniforms(item.mvp, item.modelWorld, item.size, item.radii)
    }
  }
}

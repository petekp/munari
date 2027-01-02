// Shared shadow pool — one static unit quad and one uniform buffer with a slot
// per shadow for each GpuRenderer, written at most once a frame before submit.
//
// The law: every flat grounded shadow on a renderer draws the same unit quad
// with its own affine model matrix and binds its own aligned slot in the pool's
// uniform buffer. Growing past capacity keeps the staged values and marks every
// slot dirty, so the next flush fills the new buffer before the draws that bind
// it are submitted.
//
// Ownership: `@petepetrash/munari/gpu`; `surfaceShadow.ts` allocates one slot
// per Surface shadow and frees it on dispose.

import { GPU_BUFFER_USAGE_COPY_DST, GPU_BUFFER_USAGE_UNIFORM } from './gpuConstants'
import { retireGpuResource } from './gpuRetire'
import { SHADOW_UNIFORM_BYTES } from './surfaceShadowConstants'
import { createPlaneGeometry, type GpuGeometry, type GpuRenderer } from './webgpu'

const INITIAL_POOL_CAPACITY = 32
export const SHADOW_UNIFORM_FLOATS = SHADOW_UNIFORM_BYTES / 4

export interface ShadowPool {
  readonly unitGeo: GpuGeometry
  readonly stride: number
  readonly buffer: GPUBuffer
  allocate(): number
  stage(slot: number, data: Float32Array): void
  free(slot: number): void
}

const shadowPools = new WeakMap<GpuRenderer, ShadowPool>()

/** Returns the per-renderer shared shadow quad and batched uniform ring. */
export function getShadowPool(renderer: GpuRenderer): ShadowPool {
  const existing = shadowPools.get(renderer)
  if (existing) return existing
  const { device } = renderer
  const align = Math.max(256, device.limits?.minUniformBufferOffsetAlignment || 256)
  const stride = Math.ceil(SHADOW_UNIFORM_BYTES / align) * align
  const strideFloats = stride / 4
  const unitGeo = createPlaneGeometry(device, 2, 2, 1, 1)
  let capacity = INITIAL_POOL_CAPACITY
  let buffer = device.createBuffer({
    size: stride * capacity,
    usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST,
  })
  let staging = new Float32Array(strideFloats * capacity)
  let firstDirty = Infinity
  let lastDirty = -1
  let highWater = -1
  let nextSlot = 0
  const freeSlots: number[] = []

  const flush = () => {
    if (lastDirty < firstDirty) return
    const offsetFloats = firstDirty * strideFloats
    const countFloats = (lastDirty - firstDirty + 1) * strideFloats
    device.queue.writeBuffer(buffer, offsetFloats * 4, staging, offsetFloats, countFloats)
    firstDirty = Infinity
    lastDirty = -1
  }

  const unsubFlush = renderer.onBeforeSubmit(flush)
  renderer.onDispose(() => {
    unsubFlush()
    firstDirty = Infinity
    lastDirty = -1
    retireGpuResource(device, buffer)
    unitGeo.dispose()
    shadowPools.delete(renderer)
  })

  const pool: ShadowPool = {
    unitGeo,
    stride,
    get buffer() {
      return buffer
    },
    allocate() {
      const slot = freeSlots.pop() ?? nextSlot++
      if (slot > highWater) highWater = slot
      if (slot >= capacity) {
        const prevBuffer = buffer
        const prevStaging = staging
        capacity = Math.max(slot + 1, capacity * 2)
        buffer = device.createBuffer({
          size: stride * capacity,
          usage: GPU_BUFFER_USAGE_UNIFORM | GPU_BUFFER_USAGE_COPY_DST,
        })
        staging = new Float32Array(strideFloats * capacity)
        staging.set(prevStaging)
        retireGpuResource(device, prevBuffer)
        firstDirty = 0
        lastDirty = highWater
      }
      return slot
    },
    stage(slot, data) {
      staging.set(data.subarray(0, SHADOW_UNIFORM_FLOATS), slot * strideFloats)
      if (slot < firstDirty) firstDirty = slot
      if (slot > lastDirty) lastDirty = slot
    },
    free(slot) {
      freeSlots.push(slot)
    },
  }
  shadowPools.set(renderer, pool)
  return pool
}

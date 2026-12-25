// Environment GPU timer — how long the GPU spent on one live bake, read from
// the GPU's own timer on WebGPU and its WebGL 2 fallback alike, so live bakes
// can hold to their share of the GPU (environmentPacing.ts).
//
// The law: on WebGPU, every render and compute pass three opens while the
// bake runs writes timestamps into the timer's query set, and the bake's GPU
// time is the union of those passes' intervals. WebGL 2 wraps the bake in one
// TIME_ELAPSED query. A sample the GPU marks disjoint, a pass three already
// times, or a timer that cannot start gives no time.
//
// The faults this replaces, all on m2's Metal (Chrome 159, 2026-12-19):
// - Completion callbacks heard a near-empty 256 px bake finish 6.7 ms
//   (WebGPU) and 13.9 ms (WebGL 2) after it began, while the timers read
//   0.02 ms for a comparable draw: the callbacks count the bake's CPU
//   encoding.
// - Two 1 × 1 clear passes around the bake read 3.3 ms around a draw that
//   timed 3.7-4.0 ms inside its own pass, and Chrome writes no timestamps for
//   an empty compute pass, so such a bracket read an earlier pair's stamps.
// - A bake's passes overlap on the GPU, so summing them overcounts: 21 passes
//   of a 32 px bake summed to a median 38.7 ms against a union of 6.2 ms.
//   three's own `trackTimestamp` sums them.
// A query set keeps an unwritten query's last value, so an interval that
// opens before the last one read is stale and does not count.
//
// A page without a timer (no `timestamp-query`, no
// `EXT_disjoint_timer_query_webgl2`, or three's own timer running) gets
// none, and its live bakes are not paced by GPU time (decisions.md #135).
//
// Ownership: environmentSession.ts times each live bake and disposes the
// timer with the session.

import type { WebGPURenderer } from 'three/webgpu'
import { GPU_BUFFER_USAGE_COPY_DST, GPU_BUFFER_USAGE_COPY_SRC, GPU_BUFFER_USAGE_MAP_READ, GPU_BUFFER_USAGE_QUERY_RESOLVE, GPU_MAP_MODE_READ } from '../../gpu/gpuConstants'

export interface GpuTimer {
  /** Starts timing work encoded from now; the returned call ends it and resolves with the GPU milliseconds it took, or null without a usable sample. */
  begin(): () => Promise<number | null>
  dispose(): void
}

// A query result's availability changes only between tasks; setTimeout's floor keeps the reads to one per few milliseconds.
const QUERY_READ_MS = 1

// Chrome hand's bake opened 21 passes and live-gpu's 28 (m2, 2026-12-19); a bake that opens more is not timed.
const MAX_TIMED_PASSES = 256
const STAMP_BYTES = 8

interface TimestampSlot {
  readonly querySet: GPUQuerySet
  readonly resolve: GPUBuffer
  readonly read: GPUBuffer
}

type Interval = readonly [opened: bigint, closed: bigint]

/** The time covered by at least one of `intervals`, in the intervals' unit. */
function unionLength(intervals: Interval[]): bigint {
  const sorted = [...intervals].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  let total = 0n
  let runOpened = 0n
  let runClosed = -1n
  for (const [opened, closed] of sorted) {
    if (opened > runClosed) {
      if (runClosed >= 0n) total += runClosed - runOpened
      runOpened = opened
      runClosed = closed
    } else if (closed > runClosed) runClosed = closed
  }
  return runClosed >= 0n ? total + runClosed - runOpened : total
}

function webgpuTimer(device: GPUDevice, threeTracksTime: () => boolean): GpuTimer {
  const slots: TimestampSlot[] = []
  const free: TimestampSlot[] = []
  const bytes = MAX_TIMED_PASSES * 2 * STAMP_BYTES
  let disposed = false
  // The latest timestamp read; the GPU's clock only moves forward.
  let lastClosed = 0n
  const take = (): TimestampSlot => {
    const reused = free.pop()
    if (reused) return reused
    const slot = {
      querySet: device.createQuerySet({ type: 'timestamp', count: MAX_TIMED_PASSES * 2 }),
      resolve: device.createBuffer({ size: bytes, usage: GPU_BUFFER_USAGE_QUERY_RESOLVE | GPU_BUFFER_USAGE_COPY_SRC }),
      read: device.createBuffer({ size: bytes, usage: GPU_BUFFER_USAGE_COPY_DST | GPU_BUFFER_USAGE_MAP_READ }),
    }
    slots.push(slot)
    return slot
  }
  const none = () => Promise.resolve(null)
  return {
    begin() {
      if (threeTracksTime()) return none
      const slot = take()
      let timed = 0
      let untimed = 0
      const withStamps = <Descriptor extends GPURenderPassDescriptor | GPUComputePassDescriptor>(descriptor: Descriptor): Descriptor => {
        if (descriptor.timestampWrites || timed >= MAX_TIMED_PASSES) {
          untimed++
          return descriptor
        }
        const pass = timed++
        return { ...descriptor, timestampWrites: { querySet: slot.querySet, beginningOfPassWriteIndex: 2 * pass, endOfPassWriteIndex: 2 * pass + 1 } }
      }
      const createCommandEncoder = device.createCommandEncoder
      device.createCommandEncoder = (descriptor) => {
        const encoder = createCommandEncoder.call(device, descriptor)
        const beginRenderPass = encoder.beginRenderPass.bind(encoder)
        const beginComputePass = encoder.beginComputePass.bind(encoder)
        encoder.beginRenderPass = (pass) => beginRenderPass(withStamps(pass))
        encoder.beginComputePass = (pass) => beginComputePass(withStamps(pass ?? {}))
        return encoder
      }
      return () => {
        device.createCommandEncoder = createCommandEncoder
        if (timed === 0 || untimed > 0) {
          free.push(slot)
          return none()
        }
        const stampBytes = timed * 2 * STAMP_BYTES
        const closing = device.createCommandEncoder()
        closing.resolveQuerySet(slot.querySet, 0, timed * 2, slot.resolve, 0)
        closing.copyBufferToBuffer(slot.resolve, 0, slot.read, 0, stampBytes)
        device.queue.submit([closing.finish()])
        return slot.read.mapAsync(GPU_MAP_MODE_READ, 0, stampBytes).then(
          () => {
            const stamps = new BigUint64Array(slot.read.getMappedRange(0, stampBytes))
            const intervals: Interval[] = []
            for (let pass = 0; pass < timed; pass++) {
              const opened = stamps[2 * pass]
              const closed = stamps[2 * pass + 1]
              if (opened !== undefined && closed !== undefined && opened > lastClosed && closed >= opened) intervals.push([opened, closed])
            }
            slot.read.unmap()
            if (disposed) return null
            free.push(slot)
            if (intervals.length === 0) return null
            for (const [, closed] of intervals) if (closed > lastClosed) lastClosed = closed
            return Number(unionLength(intervals)) / 1e6
          },
          () => null,
        )
      }
    },
    dispose() {
      disposed = true
      for (const slot of slots) {
        slot.querySet.destroy()
        slot.resolve.destroy()
        slot.read.destroy()
      }
    },
  }
}

interface WebglTimerExtension {
  readonly TIME_ELAPSED_EXT: GLenum
  readonly GPU_DISJOINT_EXT: GLenum
}

function webglTimer(gl: WebGL2RenderingContext, ext: WebglTimerExtension, threeTracksTime: () => boolean): GpuTimer {
  const none = () => Promise.resolve(null)
  return {
    begin() {
      if (threeTracksTime() || gl.getQuery(ext.TIME_ELAPSED_EXT, gl.CURRENT_QUERY) !== null) return none
      const query = gl.createQuery()
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query)
      return () => {
        gl.endQuery(ext.TIME_ELAPSED_EXT)
        return new Promise((resolve) => {
          const read = () => {
            if (gl.isContextLost()) return resolve(null)
            if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return void setTimeout(read, QUERY_READ_MS)
            const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT) === true
            const elapsedNs = Number(gl.getQueryParameter(query, gl.QUERY_RESULT))
            gl.deleteQuery(query)
            resolve(disjoint ? null : elapsedNs / 1e6)
          }
          setTimeout(read, 0)
        })
      }
    },
    dispose() {},
  }
}

/** A timer for live bakes on `renderer`, or null when its backend has no GPU timer to read. */
export function createGpuTimer(renderer: WebGPURenderer): GpuTimer | null {
  const { backend } = renderer
  // three r186 sets `trackTimestamp` on its backends but leaves it out of their types.
  const threeTracksTime = () => 'trackTimestamp' in backend && backend.trackTimestamp === true
  if ('device' in backend && backend.device instanceof GPUDevice) {
    return backend.device.features.has('timestamp-query') ? webgpuTimer(backend.device, threeTracksTime) : null
  }
  if ('gl' in backend && backend.gl instanceof WebGL2RenderingContext) {
    const { gl } = backend
    const ext: WebglTimerExtension | null = gl.getExtension('EXT_disjoint_timer_query_webgl2')
    return ext ? webglTimer(gl, ext, threeTracksTime) : null
  }
  return null
}

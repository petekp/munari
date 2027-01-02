// Pass timer — the active GPU time of each frame's render passes, from WebGPU
// timestamp queries added to the page's own passes.
//
// `installPassTimer` runs in the page before its scripts. It asks for the
// timestamp feature on each device and gives each render pass a begin and an end
// query. Every counted submission in the same animation frame joins one bucket,
// which closes at the next animation frame or when `paused` turns true. Once
// every readback in the bucket resolves, `passMs` adds the union of its pass
// intervals in BigInt nanoseconds (so overlapping passes and submissions count
// once, and idle gaps between them do not count), and `onSample` receives that
// frame's milliseconds or `null`.
//
// Fault (2026-12-31, Apple M2 Pro Metal-3, glass8 + pageShadow): summing per
// pass reported 39.64 ms across 8 overlapping passes while active GPU time was
// 6.49 ms; `docs/platform/gpu-raster.md` #54 recorded the same overlap on
// `probe:environment-bake` (38.7 ms summed vs 6.2 ms union).
//
// A renderer that times its own passes when it has the feature loses its
// queries to these. A pass past the 32 a submission can hold is counted in
// `untimed`, and the caller fails. A frame with any reversed pair (`end < start`),
// failed readback, or union `>= 1000 ms` is dropped from `passMs`, and all of
// its passes are added to `untimed` so callers checking `untimed === 0` fail
// instead of averaging a lowered total. While `paused` is true, new passes are
// not timed and new submissions add to no count, so `pending` drains to `0`.
// A submission made before the pause still counts once its readback finishes.
// `onSample` is captured when a counted frame opens (or on a later counted
// submission in that frame if it was still `null`). It receives
// `(frameUnionMs, passDurations)` with `passDurations` in submission and pass
// order (or `(null, null)` when the frame was dropped as untimed), while
// `passMs` always adds the active-interval union.
//
// Leaves out idle gaps between passes, uploads, copies, CPU work, and
// presentation.
//
// Limit: frames are added one by one. When the GPU still draws one frame while
// it starts the next, the time they share counts in both.

export function installPassTimer() {
  const PASSES = 32
  const BYTES = PASSES * 16
  let paused = false
  let openFrame = null
  const finalizeFrame = (bucket) => {
    let ms = null
    let passDurations = null
    if (bucket.valid && bucket.intervals.length > 0 && bucket.intervals.length === bucket.passes) {
      let complete = true
      passDurations = new Array(bucket.passes)
      for (let i = 0; i < bucket.passes; i++) {
        const pair = bucket.intervals[i]
        if (!pair) {
          complete = false
          break
        }
        passDurations[i] = Number(pair[1] - pair[0]) / 1e6
      }
      if (complete) {
        const sorted = [...bucket.intervals].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
        let totalNs = 0n
        let [curStart, curEnd] = sorted[0]
        for (let i = 1; i < sorted.length; i++) {
          const [start, end] = sorted[i]
          if (start <= curEnd) {
            if (end > curEnd) curEnd = end
          } else {
            totalNs += curEnd - curStart
            curStart = start
            curEnd = end
          }
        }
        totalNs += curEnd - curStart
        const totalMs = Number(totalNs) / 1e6
        if (totalMs < 1000) ms = totalMs
      }
      if (ms === null) passDurations = null
    }
    if (ms !== null) timer.passMs += ms
    else timer.untimed += bucket.passes
    timer.pending--
    bucket.onSample?.(ms, passDurations)
  }
  const closeFrame = (bucket) => {
    if (!bucket || bucket.closed) return
    bucket.closed = true
    if (bucket.pending === 0) finalizeFrame(bucket)
  }
  const closeOpenFrame = () => {
    if (!openFrame) return
    const closing = openFrame
    openFrame = null
    closeFrame(closing)
  }
  const timer = { frames: 0, passMs: 0, passes: 0, untimed: 0, pending: 0, timed: false, onSample: null }
  Object.defineProperty(timer, 'paused', {
    enumerable: true,
    get() { return paused },
    set(next) {
      const value = Boolean(next)
      if (value && !paused) closeOpenFrame()
      paused = value
    },
  })
  window.passTimer = timer
  const open = new WeakMap()
  const recorded = new WeakMap()
  const devices = new WeakMap()
  let frame = 0
  const count = () => {
    closeOpenFrame()
    frame++
    requestAnimationFrame(count)
  }
  requestAnimationFrame(count)

  const patch = (target, name, wrap) => {
    const original = target[name]
    target[name] = function (...args) { return wrap.call(this, original, args) }
  }
  patch(GPUAdapter.prototype, 'requestDevice', function (original, [descriptor = {}]) {
    if (!this.features.has('timestamp-query')) return original.call(this, descriptor)
    timer.timed = true
    return original.call(this, { ...descriptor, requiredFeatures: [...new Set([...(descriptor.requiredFeatures ?? []), 'timestamp-query'])] })
  })
  patch(GPUDevice.prototype, 'createCommandEncoder', function (original, args) {
    const encoder = original.apply(this, args)
    devices.set(encoder, this)
    return encoder
  })
  patch(GPUCommandEncoder.prototype, 'beginRenderPass', function (original, [descriptor]) {
    const device = devices.get(this)
    if (!timer.timed || paused || !device) return original.call(this, descriptor)
    let queries = open.get(this)
    if (!queries) {
      queries = { device, count: 0, set: device.createQuerySet({ type: 'timestamp', count: PASSES * 2 }) }
      open.set(this, queries)
    }
    if (queries.count === PASSES) {
      if (!paused) timer.untimed++
      return original.call(this, descriptor)
    }
    const at = queries.count++ * 2
    return original.call(this, { ...descriptor, timestampWrites: { querySet: queries.set, beginningOfPassWriteIndex: at, endOfPassWriteIndex: at + 1 } })
  })
  patch(GPUCommandEncoder.prototype, 'finish', function (original, args) {
    const queries = open.get(this)
    if (!queries) return original.apply(this, args)
    const { device, count: passes, set } = queries
    const resolved = device.createBuffer({ size: BYTES, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC })
    const read = device.createBuffer({ size: BYTES, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST })
    this.resolveQuerySet(set, 0, passes * 2, resolved, 0)
    this.copyBufferToBuffer(resolved, 0, read, 0, passes * 16)
    const commands = original.apply(this, args)
    recorded.set(commands, { passes, set, resolved, read })
    return commands
  })
  patch(GPUQueue.prototype, 'submit', function (original, args) {
    const batch = [...args[0]].map((commands) => recorded.get(commands)).filter(Boolean)
    const isCounted = !paused
    original.apply(this, args)
    if (batch.length === 0) return
    if (isCounted) {
      if (openFrame && openFrame.frame !== frame) closeOpenFrame()
      if (!openFrame) {
        timer.frames++
        timer.pending++
        openFrame = { frame, closed: false, pending: 0, passes: 0, valid: true, intervals: [], onSample: timer.onSample }
      } else if (!openFrame.onSample && timer.onSample) {
        openFrame.onSample = timer.onSample
      }
      const bucket = openFrame
      for (const { passes, set, resolved, read } of batch) {
        const offset = bucket.passes
        timer.passes += passes
        bucket.passes += passes
        bucket.pending++
        read.mapAsync(GPUMapMode.READ).then(() => {
          const times = new BigUint64Array(read.getMappedRange())
          for (let i = 0; i < passes; i++) {
            const start = times[i * 2]
            const end = times[i * 2 + 1]
            if (end < start) {
              bucket.valid = false
              break
            }
            bucket.intervals[offset + i] = [start, end]
          }
        }).catch(() => {
          bucket.valid = false
        }).finally(() => {
          for (const resource of [set, resolved, read]) resource.destroy()
          bucket.pending--
          if (bucket.closed && bucket.pending === 0) finalizeFrame(bucket)
        })
      }
    } else {
      for (const { set, resolved, read } of batch) {
        timer.pending++
        read.mapAsync(GPUMapMode.READ).catch(() => {}).finally(() => {
          timer.pending--
          for (const resource of [set, resolved, read]) resource.destroy()
        })
      }
    }
  })
}

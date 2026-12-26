// Pass timer — the GPU time of every render pass a page submits, from WebGPU
// timestamp queries added to the page's own passes.
//
// `installPassTimer` runs in the page before its scripts. It asks for the
// timestamp feature on each device and gives each render pass a begin and an end
// query. A pass that already carries its own queries cannot be timed here, so it
// is counted in `untimed` and the caller fails.
//
// Limit: a GPU that shades tiles can overlap two passes, and the sum then counts
// the overlap twice.

export function installPassTimer() {
  const PASSES = 32
  const BYTES = PASSES * 16
  const timer = { frames: 0, passMs: 0, passes: 0, untimed: 0, pending: 0, timed: false }
  window.passTimer = timer
  const open = new WeakMap()
  const recorded = new WeakMap()
  const devices = new WeakMap()
  let lastFrame = -1
  let frame = 0
  const count = () => { frame++; requestAnimationFrame(count) }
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
    if (!timer.timed || !device) return original.call(this, descriptor)
    if (descriptor.timestampWrites) {
      timer.untimed++
      return original.call(this, descriptor)
    }
    let queries = open.get(this)
    if (!queries) {
      queries = { device, count: 0, set: device.createQuerySet({ type: 'timestamp', count: PASSES * 2 }) }
      open.set(this, queries)
    }
    if (queries.count === PASSES) {
      timer.untimed++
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
    original.apply(this, args)
    if (batch.length && frame !== lastFrame) {
      lastFrame = frame
      timer.frames++
    }
    for (const { passes, set, resolved, read } of batch) {
      timer.passes += passes
      timer.pending++
      read.mapAsync(GPUMapMode.READ).then(() => {
        const times = new BigUint64Array(read.getMappedRange())
        for (let i = 0; i < passes; i++) timer.passMs += Number(times[i * 2 + 1] - times[i * 2]) / 1e6
      }).finally(() => {
        timer.pending--
        for (const resource of [set, resolved, read]) resource.destroy()
      })
    }
  })
}

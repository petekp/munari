import { getGpuHostStats, paintStats } from '@petepetrash/munari/gpu'

export function observeWork() {
  const uploads = new Map()
  const canvasIds = new WeakMap()
  const resolves = new WeakMap()
  const reads = new WeakMap()
  let sequence = 0
  let active = null
  if (globalThis.GPUQueue) {
    const original = GPUQueue.prototype.copyExternalImageToTexture
    GPUQueue.prototype.copyExternalImageToTexture = function (source, ...args) {
      if (source.source instanceof HTMLCanvasElement) {
        if (!canvasIds.has(source.source)) canvasIds.set(source.source, ++sequence)
        const id = canvasIds.get(source.source)
        uploads.set(id, (uploads.get(id) ?? 0) + 1)
      }
      return original.call(this, source, ...args)
    }
  }
  if (globalThis.GPUCommandEncoder && globalThis.GPUBuffer) {
    const enc = GPUCommandEncoder.prototype
    const resolve = enc.resolveQuerySet,
      copy = enc.copyBufferToBuffer,
      mapped = GPUBuffer.prototype.getMappedRange
    enc.resolveQuerySet = function (set, first, count, dest, ...remaining) {
      if (set.type === 'timestamp' && first === 0 && count === 2) resolves.set(dest, active)
      return resolve.call(this, set, first, count, dest, ...remaining)
    }
    enc.copyBufferToBuffer = function (...args) {
      const [source, , dest, , size] = args
      if (size === 16 && resolves.has(source)) {
        const phase = resolves.get(source)
        reads.set(dest, phase)
        if (phase) phase.resolved++
      }
      return copy.apply(this, args)
    }
    GPUBuffer.prototype.getMappedRange = function (...args) {
      const buffer = mapped.apply(this, args)
      const phase = reads.get(this)
      if (phase && buffer.byteLength === 16) {
        const pair = new BigUint64Array(buffer)
        const ms = Number(pair[1] - pair[0]) / 1e6
        if (ms >= 0 && ms < 1000) phase.values.push(ms)
        reads.delete(this)
      }
      return buffer
    }
  }
  return {
    start() {
      active = { resolved: 0, values: [] }
      return active
    },
    stop() {
      active = null
    },
    state(session) {
      return { host: getGpuHostStats(session.id), paints: paintStats(), uploads: Object.fromEntries(uploads) }
    },
  }
}

export function workDelta(before, after) {
  const paints = (values) => values.reduce((n, entry) => n + entry.paints, 0)
  const adds = (values) => Object.values(values).reduce((n, value) => n + value, 0)
  const sameSources =
    before.paints.length === after.paints.length &&
    before.paints.every((source, i) => source.label === after.paints[i].label)
  return {
    draws: after.host.renderCount - before.host.renderCount,
    paints: paints(after.paints) - paints(before.paints),
    uploads: adds(after.uploads) - adds(before.uploads),
    sources: [before.paints.length, after.paints.length],
    claims: after.host.workClaims,
    changedSources: sameSources
      ? after.paints
          .filter((source, i) => source.paints !== before.paints[i].paints)
          .map((source) => source.label)
      : null,
  }
}

import { getGpuHostStats, paintStats } from '@petepetrash/munari/gpu'

export function observeWork() {
  const uploads = new Map()
  const canvasIds = new WeakMap()
  let sequence = 0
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
  return {
    start() {
      const phase = { resolved: 0, values: [] }
      if (globalThis.passTimer) {
        globalThis.passTimer.onSample = (ms) => {
          phase.resolved++
          if (ms !== null) phase.values.push(ms)
        }
      }
      return phase
    },
    stop() {
      if (globalThis.passTimer) globalThis.passTimer.onSample = null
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

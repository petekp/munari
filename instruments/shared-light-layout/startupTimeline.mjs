// Safari startup events on the navigation clock. The fixture installs this before its entry module.
export function installStartupProfile() {
  const arm = new URLSearchParams(location.search).get('startup')
  if (arm !== 'trace' && arm !== 'control') return
  window.materialStartupResources = navigationTrace
  if (arm === 'control') return
  const events = []
  const ids = new WeakMap()
  const draws = new WeakMap()
  const finishForPipe = new WeakMap()
  const missing = []
  const restore = []
  let next = 0,
    stopped = false,
    overflow = false,
    frame = 0
  const id = (object) => {
    if (!object) return null
    if (!ids.has(object)) ids.set(object, ++next)
    return ids.get(object)
  }
  function mark(name, data = {}) {
    if (stopped) return
    if (events.length >= 12000) {
      overflow = true
      return
    }
    events.push({ at: performance.now(), name, ...data })
  }
  function watch(prototype, key, name) {
    const original = prototype?.[key]
    if (!original) {
      missing.push(key)
      return
    }
    const wrapped = function (...args) {
      if (stopped) return original.apply(this, args)
      const call = ++next
      const fields = { call, owner: id(this), label: args[0]?.label ?? '' }
      mark(name + '.begin', fields)
      let value
      try {
        value = original.apply(this, args)
      } catch (error) {
        mark(name + '.error', { call, error: String(error) })
        throw error
      }
      mark(name + '.returned', { call })
      if (value?.then)
        value.then(
          (object) => mark(name + '.ready', { call, object: id(object) }),
          (error) => mark(name + '.error', { call, error: String(error) }),
        )
      else mark(name + '.ready', { call, object: id(value) })
      return value
    }
    try {
      prototype[key] = wrapped
    } catch {
      missing.push(key)
      return
    }
    if (prototype[key] !== wrapped) {
      missing.push(key)
      return
    }
    restore.push(() => {
      if (prototype[key] === wrapped) prototype[key] = original
    })
  }
  function navigationTrace() {
    const onlyPath = (name) => {
      try {
        return new URL(name).pathname
      } catch {
        return String(name)
      }
    }
    const nav = performance.getEntriesByType('navigation')[0]
    const resources = performance
      .getEntriesByType('resource')
      .filter((e) => /^https?:/.test(e.name))
      .map((e) => ({
        path: onlyPath(e.name),
        initiator: e.initiatorType,
        start: e.startTime,
        fetch: e.fetchStart,
        request: e.requestStart,
        response: e.responseStart,
        end: e.responseEnd,
        transfer: e.transferSize,
        encoded: e.encodedBodySize,
        decoded: e.decodedBodySize,
        protocol: e.nextHopProtocol,
      }))
    return { navigation: nav?.toJSON?.() ?? performance.timing?.toJSON?.(), resources }
  }
  const api = (window.materialStartup = {
    mark,
    id,
    frame() {
      if (!stopped) mark('frame.begin', { frame: ++frame })
    },
    submit(edge) {
      mark('frame.submit.' + edge, { frame })
    },
    pair(color, warm) {
      if (!stopped) mark('pipeline.pair', { color: id(color), warm: id(warm) })
    },
    using(pipe, variant) {
      if (!stopped && pipe && variant) finishForPipe.set(pipe, id(variant))
    },
    encoded(item, pipe) {
      if (!stopped) draws.set(item, { pipe: id(pipe), label: pipe.label, material: finishForPipe.get(pipe), frame })
    },
    receipt(tick, tex, item, receipt, shown) {
      if (stopped) return
      mark('draw.receipt', {
        ...draws.get(item),
        part: tick.props.pageEl?.closest('[data-part]')?.dataset.part,
        source: tick.source.sourceId,
        surface: tick.surfaceId,
        epoch: tick.acquiredEpoch,
        generation: tex.uploadedGeneration(),
        read: tex.uploadedRead(),
        requestedRead: tick.askRead,
        liftStartMs: tick.crossingRef.current.liftStartMs,
        phase: tick.crossingRef.current.phase,
        kind: shown.kind,
        color: receipt.colorWritten,
        triangles: receipt.triangles,
      })
    },
    accepted(part, at) {
      if (stopped) return
      mark('surface.accepted', { part, callbackAt: at })
      stopped = true
      for (const undo of restore) undo()
    },
    snapshot() {
      return { version: 1, events, missing, overflow, timeOrigin: performance.timeOrigin, ...navigationTrace() }
    },
  })
  mark('html.trace', { visibility: document.visibilityState })
  performance.setResourceTimingBufferSize?.(500)
  document.addEventListener('visibilitychange', () => api.mark('visibility', { state: document.visibilityState }))
  watch(
    globalThis.GPU?.prototype ?? (navigator.gpu && Object.getPrototypeOf(navigator.gpu)),
    'requestAdapter',
    'adapter',
  )
  watch(globalThis.GPUAdapter?.prototype, 'requestDevice', 'device')
  watch(globalThis.GPUDevice?.prototype, 'createShaderModule', 'shader')
  watch(globalThis.GPUDevice?.prototype, 'createRenderPipelineAsync', 'pipeline')
}

export function observeTiming() {
  window.touchTiming = { events: [], firstPaint: [], frames: [], active: false }
  const observe = (type, key, accept) => {
    if (!globalThis.PerformanceObserver?.supportedEntryTypes?.includes(type)) return
    const observer = new PerformanceObserver(list => {
      for (const entry of list.getEntries()) if (accept(entry)) window.touchTiming[key].push(entry.toJSON())
    })
    const options = type === 'event' ? { type, buffered: true, durationThreshold: 16 } : { type, buffered: true }
    observer.observe(options)
  }
  observe('paint', 'firstPaint', () => true)
  observe('event', 'events', entry => entry.target?.id === 'first-tap')
  observe('first-input', 'events', entry => entry.target?.id === 'first-tap')
}

export function observeAdapter({ trace, hold }) {
  const gpu = navigator.gpu
  if (!gpu) return
  const request = gpu.requestAdapter
  const deferred = Promise.withResolvers()
  const records = []
  window.mobileAdapterTrace = { records, release: deferred.resolve }
  gpu.requestAdapter = async function (...args) {
    const record = { requested: performance.now() }
    records.push(record)
    try {
      const adapter = await request.apply(this, args)
      record.resolved = performance.now()
      record.hasAdapter = adapter !== null
      record.info = adapter?.info?.toJSON?.() ?? (adapter ? {
        vendor: adapter.info?.vendor, architecture: adapter.info?.architecture, device: adapter.info?.device,
        description: adapter.info?.description, isFallbackAdapter: adapter.info?.isFallbackAdapter,
      } : null)
      if (hold) await deferred.promise
      record.delivered = performance.now()
      if (adapter && trace) {
        const requestDevice = adapter.requestDevice
        adapter.requestDevice = async function (...args) {
          record.deviceRequested = performance.now()
          try {
            const device = await requestDevice.apply(this, args)
            record.deviceReady = performance.now()
            return device
          } catch (error) {
            record.deviceError = String(error)
            throw error
          }
        }
      }
      return adapter
    } catch (error) {
      record.adapterError = String(error)
      throw error
    }
  }
}

export async function collectStartupRequests(client) {
  const requests = new Map()
  await client.send('Network.enable')
  client.on('Network.requestWillBeSent', event => {
    const name = new URL(event.request.url).pathname
    if (!['Script', 'Media'].includes(event.type) || requests.size >= 80) return
    requests.set(event.requestId, { name, type: event.type, start: event.timestamp, status: 'pending' })
  })
  const complete = (event, status) => {
    const request = requests.get(event.requestId)
    if (!request) return
    request.elapsedMs = (event.timestamp - request.start) * 1000
    request.status = status
  }
  client.on('Network.loadingFinished', event => complete(event, 'loaded'))
  client.on('Network.loadingFailed', event => complete(event, event.errorText))
  return () => [...requests.values()]
}

export async function browserStartupTrace(page) {
  return page.evaluate(() => ({
    secureContext: isSecureContext,
    hasGpu: Boolean(navigator.gpu),
    adapter: window.mobileAdapterTrace?.records ?? [],
    scripts: performance.getEntriesByType('resource').filter(entry => entry.name.endsWith('.js')).slice(0, 32).map(entry => ({
      name: new URL(entry.name).pathname, requestStart: entry.requestStart, responseEnd: entry.responseEnd,
      transferSize: entry.transferSize,
    })),
  }))
}

export function observeScrollJumps() {
  const scroller = document.getElementById('scroller')
  const original = window.touchProbe.original
  const row = original.closest('.row')
  const jumps = []
  const transitions = []
  const read = () => ({
    at: performance.now(), scrollTop: scroller.scrollTop,
    focused: document.activeElement === original, inCapture: original.closest('canvas') !== null,
    pageFrame: window.__screencastClock?.current() ?? null,
  })
  const checkpoint = (reason, state) => {
    const { top, bottom } = row.getBoundingClientRect()
    const viewport = scroller.getBoundingClientRect()
    return {
      ...state, reason, top, bottom, viewportTop: viewport.top, viewportBottom: viewport.bottom,
      visible: bottom > viewport.top && top < viewport.bottom,
      sceneReceipt: window.touchProbe.scene.has(0), scrollHeight: scroller.scrollHeight,
    }
  }
  let before = read()
  let captured = before.inCapture
  const transition = reason => {
    if (transitions.length < 50) transitions.push(checkpoint(reason, read()))
  }
  const observer = new MutationObserver(() => {
    const next = original.closest('canvas') !== null
    if (next === captured) return
    captured = next
    transition('retained input reparented')
  })
  observer.observe(row, { childList: true, subtree: true })
  for (const type of ['focusin', 'focusout']) document.addEventListener(type, event => {
    if (event.target === original) transition(event.type)
  })
  scroller.addEventListener('scroll', () => {
    const after = read()
    if (Math.abs(after.scrollTop - before.scrollTop) > 80 && jumps.length < 30) {
      jumps.push({ before, after: checkpoint('scroll jump', after) })
    }
    before = after
  }, { passive: true })
  window.mobileScrollJumps = { jumps, transitions }
}

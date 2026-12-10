// Run context — the browser, the WebGPU adapter and the capture storage each
// recording ran with, written into the report so a run on another machine
// says what it used.
//
// The law: the capture storage is read back from the context every capture
// canvas actually got (`getContextAttributes().willReadFrequently`), not
// inferred from the adapter, because captureMemory.ts falls back to GPU
// storage when the adapter takes over 3 s to answer (decisions.md #74). The
// fault it answers: on 2026-12-10 the hosted runner's fixture failures came
// from CPU storage on its SwiftShader adapter, and neither its report nor its
// log said which storage or which Chrome it had used.
//
// Ownership: this module watches and reads; run.mjs puts the readings in the
// report. A capture canvas is one whose context captureMemory.ts created,
// recognized by that module in the creating call's stack, which holds while
// the gate serves the library unbundled through Vite.

export function watchCaptureStorage() {
  const seen = new Set()
  Object.defineProperty(window, '__handoffCaptureStorage', { value: seen })
  const getContext = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (type, options) {
    const context = getContext.call(this, type, options)
    if (type === '2d' && context && /captureMemory\.ts/.test(new Error().stack ?? '')) {
      seen.add(context.getContextAttributes().willReadFrequently ? 'cpu' : 'gpu')
    }
    return context
  }
}

export function readCaptureStorage(page) {
  return page.evaluate(() => {
    const seen = [...(window.__handoffCaptureStorage ?? [])]
    return seen.length === 0 ? 'none' : seen.length === 1 ? seen[0] : 'mixed'
  })
}

export function readAdapter(page) {
  return page.evaluate(async () => {
    const adapter = await navigator.gpu?.requestAdapter()
    if (!adapter) return null
    const { vendor, architecture, isFallbackAdapter } = adapter.info
    return { vendor, architecture, fallback: isFallbackAdapter === true }
  })
}

export function describeRunContext({ browser, adapter, rows }) {
  const counts = new Map()
  for (const row of rows) counts.set(row.captureStorage ?? 'unread', (counts.get(row.captureStorage ?? 'unread') ?? 0) + 1)
  const storage = [...counts].map(([kind, count]) => `${kind} in ${count}`).join(', ')
  const gpu = adapter ? `${adapter.vendor || 'unnamed'} ${adapter.architecture || ''}`.trim() + (adapter.fallback ? ' (fallback adapter)' : '') : 'none'
  return `[handoff-fidelity] ${browser}; WebGPU adapter ${gpu}; capture storage ${storage} recordings`
}

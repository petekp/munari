// Author callback runner — calls a callback the author passed, if any, and
// reports what it throws without letting the throw unwind the caller, so
// one failing callback cannot stop the Surface state change that called it.

export function runCallback(fn: (() => void) | undefined): void {
  if (!fn) return
  try {
    fn()
  } catch (error) {
    queueMicrotask(() => globalThis.reportError(error))
  }
}

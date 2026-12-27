// Relayed hover — the Surfaces the relay has under the pointer, and the work
// that runs only while there is one.
//
// The law: a wheel can only belong to Surface content while the relay hovers
// it. A blocking `wheel` listener makes the browser ask the page's script
// before every scroll it covers, so `trackWheel` holds one only while this set
// has a member. The set changes through the two functions below, so the
// listener cannot outlive the last hover or miss the first.
//
// The fault: both bindings kept such a listener on the document for good. A
// page beside a Surface began to scroll after 31 ms and not 12, and after 205
// ms and not 34 while the script ran 200 ms tasks (headless Chrome 159 on the
// M2, 26 Dec 2026).
//
// Ownership: `updateHover` adds a root and `clearPointerState` removes it. A
// hover that `seedHoverFromPage` copies from the page is not relayed, so it
// does not count.

const roots = new Set<HTMLElement>()
let start: (() => () => void) | null = null
let stop: (() => void) | null = null

export function noteRelayedHover(root: HTMLElement): void {
  roots.add(root)
  if (start) stop ??= start()
}

export function endRelayedHover(root: HTMLElement): void {
  roots.delete(root)
  if (roots.size > 0) return
  stop?.()
  stop = null
}

/** Whether the relay has the pointer over `root`'s content. */
export function hasRelayedHover(root: HTMLElement): boolean {
  return roots.has(root)
}

export function relayedHovers(): Iterable<HTMLElement> {
  return roots
}

/** Runs `install` at each first hover and what it returns at each last one, until released. One caller at a time. */
export function whileRelayedHover(install: () => () => void): () => void {
  start = install
  if (roots.size > 0) stop = install()
  return () => {
    stop?.()
    stop = null
    start = null
  }
}

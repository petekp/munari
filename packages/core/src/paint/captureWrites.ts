// Capture writes — the edits a capture engine makes to the live subtree
// while it reads it, and undoes before it finishes.
//
// The law: a mutation observer that triggers a capture must not count the
// capture's own writes as a content change. snapDOM 3.8 shortens the text of
// a line-clamped or ellipsized element in place to measure where it breaks,
// and forces some inline styles with !important, then restores both. Every
// observer on that subtree sees those writes. Measured 2026-12-12 on
// FrontierBounce with snapDOM forced: the inspector title's text went "X" and
// back 310 times in one trace window. The /gpu repaint observer answered each
// one with another capture, so the scene never settled and gpu-wave3 timed
// out.
//
// A text or style record that lands while a capture of an ancestor is open
// waits until the capture ends. If the node's value then matches the value
// before the first such record, nothing changed and the record is dropped.
// Otherwise its observer's change callback runs once, if the observer was
// following changes when the record arrived. An edit that is undone while a
// capture runs is dropped as well, and the picture can keep the edited value
// the capture read until the next change.
//
// The capture ends a microtask after the source's `await` returns, so a
// record for a write made just before it, such as a restore in a rejected
// capture, is delivered while the window is still open.
//
// Ownership: the source that runs a capture opens and closes the window
// (rasterizedSource.ts). Each observer filters its own records here.

interface HeldRecord {
  readonly target: Node
  readonly attribute: string | null
  readonly before: string | null
  readonly filter: object
  followed: boolean
}

interface CaptureWindow {
  opens: number
  readonly records: HeldRecord[]
}

const windows = new Map<Node, CaptureWindow>()
const changeCallbacks = new WeakMap<object, () => void>()

/** Hold text and style records under `root` until the returned function ends the capture. */
export function openCaptureWrites(root: Node): () => void {
  const open = windows.get(root) ?? { opens: 0, records: [] }
  open.opens++
  windows.set(root, open)
  let ended = false
  return () => {
    if (ended) return
    ended = true
    queueMicrotask(() => {
      if (--open.opens > 0) return
      windows.delete(root)
      const owed = new Set<() => void>()
      for (const record of open.records) {
        const changed = changeCallbacks.get(record.filter)
        if (changed && record.followed && !sameValue(record)) owed.add(changed)
      }
      for (const changed of owed) changed()
    })
  }
}

/**
 * A filter for one mutation observer that removes a capture's own writes.
 *
 * Pass `followed` as whether the observer acts on a content change right
 * now; a held record that turns out to be a real change runs `changed` when
 * the capture ends only if it was followed when it arrived.
 *
 * The observer must ask for `characterDataOldValue` and `attributeOldValue`.
 */
export function captureWritesFilter(
  changed: () => void,
): (records: readonly MutationRecord[], followed: boolean) => MutationRecord[] {
  const filter = {}
  changeCallbacks.set(filter, changed)
  return (records, followed) => {
    if (windows.size === 0) return [...records]
    const kept: MutationRecord[] = []
    for (const record of records) {
      const attribute = record.type === 'attributes' ? record.attributeName : null
      const open = record.type === 'characterData' || attribute === 'style' ? windowOf(record.target) : undefined
      if (!open) {
        kept.push(record)
        continue
      }
      const seen = open.records.find((entry) =>
        entry.filter === filter && entry.target === record.target && entry.attribute === attribute)
      if (seen) seen.followed ||= followed
      else open.records.push({ target: record.target, attribute, before: record.oldValue, filter, followed })
    }
    return kept
  }
}

function windowOf(node: Node): CaptureWindow | undefined {
  for (const [root, open] of windows) if (root.contains(node)) return open
  return undefined
}

function sameValue(record: HeldRecord): boolean {
  const { target, attribute, before } = record
  if (attribute === null) return target.nodeValue === before
  if (!(target instanceof Element)) return false
  const now = target.getAttribute(attribute)
  return attribute === 'style' ? declarations(now) === declarations(before) : now === before
}

let styleProbe: HTMLElement | null = null

// snapDOM restores a style through `cssText`, which serializes the
// declarations its own way and leaves an empty attribute where there was
// none, so two style attributes are compared by the declarations they parse to.
function declarations(style: string | null): string {
  styleProbe ??= document.createElement('div')
  styleProbe.setAttribute('style', style ?? '')
  return styleProbe.style.cssText
}

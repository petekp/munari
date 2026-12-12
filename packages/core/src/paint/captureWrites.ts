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
// Otherwise its observer's change callback runs once. A user edit made during
// the capture and reverted before it ends is dropped as well; the capture
// read the subtree at some point inside that window, so the picture can show
// the reverted state until the next change.
//
// Ownership: the source that runs a capture opens and closes the window
// (rasterizedSource.ts). Each observer filters its own records here.

interface HeldRecord {
  readonly target: Node
  readonly attribute: string | null
  readonly before: string | null
  readonly changed: () => void
}

const held = new Map<Node, HeldRecord[]>()

/** Hold text and style records under `root` until the returned function ends the capture. */
export function openCaptureWrites(root: Node): () => void {
  if (!held.has(root)) held.set(root, [])
  let ended = false
  return () => {
    if (ended) return
    ended = true
    const records = held.get(root) ?? []
    held.delete(root)
    const owed = new Set<() => void>()
    for (const record of records) {
      if (valueOf(record.target, record.attribute) !== record.before) owed.add(record.changed)
    }
    for (const changed of owed) changed()
  }
}

/**
 * A filter for one mutation observer that removes a capture's own writes.
 *
 * `changed` runs when a held record turns out to be a real change. Build the
 * filter once per observer: held records are compared against the value
 * before the first one, and that bookkeeping is per filter.
 *
 * The observer must ask for `characterDataOldValue` and `attributeOldValue`;
 * a record without its old value cannot be compared and passes through.
 */
export function captureWritesFilter(changed: () => void): (records: readonly MutationRecord[]) => MutationRecord[] {
  return (records) => withoutCaptureWrites(records, changed)
}

function withoutCaptureWrites(records: readonly MutationRecord[], changed: () => void): MutationRecord[] {
  if (held.size === 0) return [...records]
  const kept: MutationRecord[] = []
  for (const record of records) {
    const attribute = record.type === 'attributes' ? record.attributeName : null
    const comparable = record.type === 'characterData' || attribute === 'style'
    const root = comparable && record.oldValue !== null ? captureRootOf(record.target) : undefined
    if (!root) {
      kept.push(record)
      continue
    }
    const list = held.get(root) ?? []
    const seen = list.some((entry) =>
      entry.target === record.target && entry.attribute === attribute && entry.changed === changed)
    if (!seen) list.push({ target: record.target, attribute, before: record.oldValue, changed })
  }
  return kept
}

function captureRootOf(node: Node): Node | undefined {
  for (const root of held.keys()) if (root.contains(node)) return root
  return undefined
}

function valueOf(node: Node, attribute: string | null): string | null {
  if (attribute === null) return node.nodeValue
  return node instanceof Element ? node.getAttribute(attribute) : null
}

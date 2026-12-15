// Restored writes — attribute writes that one batch of mutation records
// leaves where it found them.
//
// The law: an attribute whose value at the end of a batch matches its value
// before the batch's first write to it changed nothing a selector or a read
// of the attribute can see, so an observer that answers page changes drops
// its records. Attributes are compared by namespace and local name, which is
// what a record names. Every node the observer watches must ask for
// `attributeOldValue`, or a removed attribute reads as restored; the lint
// rule mutation-records/require-attribute-old-value checks the observing
// module. A write undone in a later batch still counts as two changes.
//
// The fault: React 19 commits every update of an <input> by writing
// name="", writing its type again and then writing name back (or removing
// it, when the input has none), so the attributes end as they were. Measured 2026-12-14 (m2, headless Chrome): an ElementSurface's
// lift re-rendered its form, and the copy follower took those three records
// for a page change, restarted the build in progress and raised copyBehind.
//
// The limit: what an in-between value does that leaves no record, such as an
// input's type changing and back clearing its value, is not seen; neither is
// a property change, which no observer sees.
//
// Ownership: this module reads one batch. Each observer applies it after its
// own filters (captureWrites.ts) and decides what a change means to it.

/** The batch without the records of attributes that end it at the value they had before it. */
export function withoutRestoredWrites(records: readonly MutationRecord[]): MutationRecord[] {
  const firstWrites = new Map<Element, Map<string, { readonly record: MutationRecord; readonly name: string }>>()
  const kept: MutationRecord[] = []
  for (const record of records) {
    const name = record.attributeName
    if (record.type !== 'attributes' || !(record.target instanceof Element) || name === null) {
      kept.push(record)
      continue
    }
    let writes = firstWrites.get(record.target)
    if (!writes) {
      writes = new Map()
      firstWrites.set(record.target, writes)
    }
    const key = `${record.attributeNamespace ?? ''} ${name}`
    if (!writes.has(key)) writes.set(key, { record, name })
  }
  for (const [target, writes] of firstWrites) {
    for (const { record, name } of writes.values()) {
      if (target.getAttributeNS(record.attributeNamespace, name) !== record.oldValue) kept.push(record)
    }
  }
  return kept
}

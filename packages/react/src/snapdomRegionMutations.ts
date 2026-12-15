// Region mutations — which mutation records change what an input region
// rasterizer has cached.
//
// The law: any record other than an attribute write changes the root. An
// attribute write changes it only when the attribute's value at the end of the
// batch differs from its value before the batch's first write to it, and is
// not the focused field's `value` attribute: the rasterizer reads the focused
// field's value from the field itself. A record under the document's head can
// change any style, so the next capture must not reuse snapDOM's cached ones.
//
// Ownership: this module reads one batch of records. The rasterizer removes
// snapDOM's own writes first (captureWrites.ts) and owns the cache.

export interface RegionMutations {
  readonly changed: boolean
  readonly headChanged: boolean
}

export function readRegionMutations(
  records: readonly MutationRecord[],
  document: Document,
  field: HTMLInputElement | null,
): RegionMutations {
  const attributes = new Map<Element, Map<string, string | null>>()
  let changed = false
  let headChanged = false
  for (const record of records) {
    if (document.head?.contains(record.target)) headChanged = true
    if (record.type !== 'attributes' || !(record.target instanceof Element) || !record.attributeName) {
      changed = true
      continue
    }
    let target = attributes.get(record.target)
    if (!target) {
      target = new Map()
      attributes.set(record.target, target)
    }
    if (!target.has(record.attributeName)) target.set(record.attributeName, record.oldValue)
  }
  for (const [target, values] of attributes) {
    for (const [name, before] of values) {
      if (target.getAttribute(name) === before) continue
      if (target !== field || name !== 'value') changed = true
    }
  }
  return { changed, headChanged }
}

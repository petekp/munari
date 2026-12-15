// Region mutations — which mutation records change what an input region
// rasterizer has cached.
//
// The law: a record changes the root unless it writes the focused field's
// `value` attribute: the rasterizer reads the focused field's value from the
// field itself. A record
// under the document's head can change any style, so the next capture must
// not reuse snapDOM's cached ones.
//
// Ownership: this module reads one batch of records. The rasterizer removes
// snapDOM's own writes (captureWrites.ts) and the attribute writes a batch
// restores (restoredWrites.ts) first, and owns the cache.

export interface RegionMutations {
  readonly changed: boolean
  readonly headChanged: boolean
}

export function readRegionMutations(
  records: readonly MutationRecord[],
  document: Document,
  field: HTMLInputElement | null,
): RegionMutations {
  let changed = false
  let headChanged = false
  for (const record of records) {
    if (document.head?.contains(record.target)) headChanged = true
    if (record.type !== 'attributes' || record.target !== field || record.attributeName !== 'value') changed = true
  }
  return { changed, headChanged }
}

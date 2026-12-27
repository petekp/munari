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

/**
 * The rasterizer's answer to whether the controls are unchanged, for the
 * restored writes it drops: a restored write changes nothing it caches,
 * whatever the controls did, because its cache key carries every control's
 * state (readControlState).
 */
export const KEY_HOLDS_CONTROL_STATE = () => true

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

export function readControlState(root: HTMLElement, field: HTMLInputElement | null) {
  return Array.from(root.querySelectorAll('input,textarea,select'), (control) => {
    if (control instanceof HTMLInputElement) {
      return [control === field ? null : control.value, control === field ? null : control.defaultValue, control.type, control.checked,
        control.indeterminate, control.disabled, control.readOnly, control.required, control.validity.valid,
        control.placeholder, control.matches(':placeholder-shown'), control.scrollTop, control === field ? null : control.scrollLeft]
    }
    if (control instanceof HTMLTextAreaElement) {
      return [control.value, control.defaultValue, control.disabled, control.readOnly, control.required,
        control.validity.valid, control.scrollTop, control.scrollLeft]
    }
    if (control instanceof HTMLSelectElement) {
      return [control.value, control.selectedIndex, control.disabled, control.required, control.validity.valid,
        Array.from(control.options, (option) => [option.selected, option.disabled])]
    }
    return null
  })
}

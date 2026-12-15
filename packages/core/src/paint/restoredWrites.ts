// Restored writes — attribute writes that one batch of mutation records
// leaves where it found them, and the control state that says whether they
// changed anything.
//
// The law: an attribute written only with the value it already had changed
// nothing, so an observer that answers page changes drops its records. An
// attribute that held another value in between and came back is a change: the
// in-between value can restart an animation, reset a scroll offset or move a
// radio group's checked input, none of which an attribute shows. One such
// write is dropped: an input's name, which reaches the picture only through
// radio grouping, which the checked state shows. A form control's records are
// often the only sign that a property of it changed, so a control's writes
// are dropped only while every form control under the observer's root, the
// root included, has the value, checked, indeterminate and selected options
// it had when the observer took its previous batch. Attributes are compared by
// namespace and local name, which is what a record names. Every node the
// observer watches must ask for `attributeOldValue`, or a removed attribute
// reads as unchanged; the lint rule
// mutation-records/require-attribute-old-value checks the observing module.
//
// The fault: React 19 commits every update of an <input> by writing name="",
// writing its type again and then writing name back (or removing it, when the
// input has none). Measured 2026-12-14 (m2, headless Chrome): an
// ElementSurface's lift re-rendered its form, and the copy build in progress
// took those records for a page change, started over and raised copyBehind. Dropping every attribute that ends a batch as it began fixed
// that and lost a controlled checkbox toggled from outside its form (happy-dom
// probe, React 19, 2026-12-15): React writes only those records, and checked
// is a property.
//
// The limits: a name removed and written back with a forced style read in
// between restarts an animation keyed on `[name]` and is dropped. A property
// write that leaves no record, such as a script setting `checked`, is seen by
// no observer; a later commit that puts the control back writes only records
// this drops, so a copy that read the script's value keeps it.
//
// Ownership: this module reads one batch. Each observer applies it after its
// own filters (captureWrites.ts), reads the controls again after each batch it
// takes, and decides what a change means to it.

const CONTROLS = 'input,textarea,select'

/** One control's state: what a property write can change without a record. */
function controlState(control: Element): string {
  if (control instanceof HTMLInputElement) return `${control.value}\u0000${control.checked}\u0000${control.indeterminate}`
  if (control instanceof HTMLTextAreaElement) return control.value
  if (control instanceof HTMLSelectElement) return Array.from(control.options, (option) => option.selected ? '1' : '0').join('')
  return ''
}

const controlsIn = (root: Element) => root.matches(CONTROLS) ? [root] : Array.from(root.querySelectorAll(CONTROLS))

const isControl = (target: Element) =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement

/**
 * Reads the form controls in `root`, itself included, now, and returns
 * whether each of them still has the state it had then, with no control
 * added or removed.
 */
export function controlsUnchangedSince(root: Element): () => boolean {
  const controls = controlsIn(root)
  const states = controls.map(controlState)
  return () => {
    const now = controlsIn(root)
    if (now.length !== controls.length) return false
    return controls.every((control, index) => now[index] === control && controlState(control) === states[index])
  }
}

const NO_CONTROLS_READ = () => false

type Writes = readonly [MutationRecord, ...MutationRecord[]]

/** Whether one attribute's writes in a batch left it as it was, and changed nothing in between. */
function changedNothing(target: Element, writes: Writes, controlsUnchanged: () => boolean): boolean {
  const [first] = writes
  const now = Element.prototype.getAttributeNS.call(target, first.attributeNamespace, first.attributeName ?? '')
  if (now !== first.oldValue) return false
  const sameValueOnly = writes.every((record) => record.oldValue === now)
  if (!isControl(target)) return sameValueOnly
  const nameWrittenBack = target instanceof HTMLInputElement && first.attributeNamespace === null && first.attributeName === 'name'
  return (sameValueOnly || nameWrittenBack) && controlsUnchanged()
}

/**
 * The batch without the records of attributes it wrote only with the values
 * they had, and without an input's name written away and back. A form
 * control's records are dropped only while `controlsUnchanged` answers
 * true; an observer that holds no reading of the controls passes none, and
 * keeps them all.
 */
export function withoutRestoredWrites(records: readonly MutationRecord[], controlsUnchanged: () => boolean = NO_CONTROLS_READ): MutationRecord[] {
  const writes = new Map<Element, Map<string, [MutationRecord, ...MutationRecord[]]>>()
  for (const record of records) {
    const name = record.attributeName
    if (record.type !== 'attributes' || !(record.target instanceof Element) || name === null) continue
    let byAttribute = writes.get(record.target)
    if (!byAttribute) writes.set(record.target, byAttribute = new Map())
    const key = `${record.attributeNamespace ?? ''} ${name}`
    const list = byAttribute.get(key)
    if (list) list.push(record)
    else byAttribute.set(key, [record])
  }
  let controlsRead: boolean | null = null
  const readControlsOnce = () => controlsRead ??= controlsUnchanged()
  const dropped = new Set<MutationRecord>()
  for (const [target, byAttribute] of writes) {
    for (const list of byAttribute.values()) {
      if (changedNothing(target, list, readControlsOnce)) for (const record of list) dropped.add(record)
    }
  }
  return dropped.size === 0 ? [...records] : records.filter((record) => !dropped.has(record))
}

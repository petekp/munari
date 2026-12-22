// Source selection — whether a rasterized source has selected text, and when
// that changed.
//
// The law: a page with nothing selected in a source downloads no selection code
// and captures nothing for it. textSelection.ts and what the rasterizer draws a
// selection with load when text under the source is first selected. A load that
// is slow or fails costs the scene its highlight and holds no capture back: past
// `TEXT_MODULE_WAIT_MS` the source captures without one, and again once both are
// there.
//
// Ownership: this module owns the listener and the load. textSelection.ts reads
// what the page paints, rasterizedSource.ts paces the captures, and the engine
// draws the selection into them.

import type { CaptureClock } from './captureClock'
import { TEXT_MODULE_WAIT_MS } from './capturePacing'
import type { ElementSelection } from './textSelection'

type Edge = Node | number | boolean | null

export interface SourceSelection {
  /** Settles when a started load ends, or has taken `TEXT_MODULE_WAIT_MS`. */
  readonly loaded: () => Promise<void> | null
  readonly read: () => ElementSelection | null
  readonly dispose: () => void
}

export interface SourceSelectionOptions {
  /** The captured element, and each live node a copy inside it stands for. */
  readonly roots: ReadonlySet<HTMLElement>
  readonly clock: CaptureClock
  /** Loads what the rasterizer draws a selection with. One without it draws none, and is never asked to. */
  readonly loadDrawing: (() => Promise<void>) | undefined
  /** The scene shows another selection than the page does. */
  readonly changed: () => void
}

/** What tells one selection inside `root` from another, or null when it holds none. */
function selectedIn(root: HTMLElement): readonly Edge[] | null {
  const { activeElement: active } = root.ownerDocument
  const field = (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) && root.contains(active) ? active : null
  if (field && field.selectionStart !== field.selectionEnd) return [field, field.selectionStart, field.selectionEnd]
  const selection = root.ownerDocument.getSelection()
  if (!selection || selection.isCollapsed) return null
  const edges = Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index)).flatMap((range) => {
    if (!range.intersectsNode(root)) return []
    const [startsHere, endsHere] = [root.contains(range.startContainer), root.contains(range.endContainer)]
    return [startsHere && range.startContainer, startsHere && range.startOffset, endsHere && range.endContainer, endsHere && range.endOffset]
  })
  return edges.length > 0 ? edges : null
}

const NO_SELECTION: SourceSelection = { loaded: () => null, read: () => null, dispose: () => undefined }

export function createSourceSelection(element: HTMLElement, { roots, clock, loadDrawing, changed }: SourceSelectionOptions): SourceSelection {
  if (!loadDrawing) return NO_SELECTION
  let reader: typeof import('./textSelection') | null = null
  let release: (() => void) | null = null
  let wait: Promise<void> | null = null
  let failed = false
  let missed = false
  let disposed = false
  let captured: readonly Edge[] | null = null
  const doc = element.ownerDocument
  const held = () => {
    for (const root of roots) {
      const edges = selectedIn(root)
      if (edges) return { root, edges }
    }
    return null
  }

  const load = () => {
    failed = false
    const loading = Promise.all([import('./textSelection'), loadDrawing()]).then(([module]) => {
      reader = module
      if (missed && !disposed) changed()
    }, (cause) => {
      // The next change of the selection tries again.
      failed = true
      globalThis.reportError(cause)
    })
    wait = Promise.race([loading, new Promise<void>((resolve) => { clock.wait(resolve, TEXT_MODULE_WAIT_MS) })])
  }
  const moved = () => {
    const next = held()?.edges ?? null
    const same = next === captured || (next !== null && captured?.length === next.length && next.every((edge, index) => edge === captured?.[index]))
    if (same) return
    if (failed) wait = null
    changed()
  }
  // A page may stop the event at the field it comes from.
  doc.addEventListener('selectionchange', moved, { capture: true })

  return {
    loaded: () => {
      if (!wait && held()) load()
      return reader ? null : wait
    },
    read: () => {
      const now = held()
      captured = now?.edges ?? null
      missed ||= now !== null && reader === null
      if (!now) {
        release?.()
        release = null
        return null
      }
      if (!reader) return null
      release ??= reader.holdPrivateRoot(doc)
      const found = reader.readTextSelection(now.root)
      if (!found || element.contains(now.root)) return found
      // A copy built like this live root stands for it in the source.
      const copy = element.firstElementChild
      const [live, copies] = [now.root, copy].map((top) => top ? [top, ...top.querySelectorAll('*')] : [])
      const inCopy = (node: Element) => copies?.[live?.indexOf(node) ?? -1]
      return {
        blocks: found.blocks.flatMap((block) => {
          const own = inCopy(block.element)
          return own instanceof HTMLElement ? [{ ...block, element: own }] : []
        }),
        recolored: found.recolored.flatMap((text) => {
          const parent = inCopy(text.parent)
          return parent ? [{ ...text, parent }] : []
        }),
      }
    },
    dispose: () => {
      disposed = true
      release?.()
      release = null
      doc.removeEventListener('selectionchange', moved, { capture: true })
    },
  }
}

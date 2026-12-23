// Visual copy — the public copy of live content, for an app that shows or
// captures the copy itself.
//
// The law: the copy it returns is styled as the original is, from its first
// paint. It returns at once and cannot wait for code to load, so this module
// imports the rules' code (copiedNameRules.ts) that a Surface loads on demand,
// and only an app that calls `createVisualCopy` pays for it up front.
//
// Each copy's node holds the rules it needs, and the garbage collector releases
// that hold once the app has dropped the node. A copy that `installIn` merges
// into the one already in a parent gives its hold to the node that stays. One
// hold for all copies kept every id and shadow root it had seen until the page
// closed (found in review, 2026-12-23).
//
// Ownership: domSnapshot.ts builds the copy. This module holds the page's rules
// for it. A Surface builds its own copies through `buildVisualCopy`.

import { isDevelopmentRuntime } from '../lib/developmentRuntime'
import { holdNames, type NameHold } from './copiedNameRules'
import { namesIn } from './copiedNames'
import { buildVisualCopy, type VisualCopy, type VisualCopyOptions } from './domSnapshot'

/** A node's hold. The finalizer keeps this, so it must not reach the node or its root. */
interface NodeHold { current: NameHold }

const holdOf = new WeakMap<Element, NodeHold>()
const dropped = /* @__PURE__ */ new FinalizationRegistry<NodeHold>(({ current }) => { current.release() })

function holdRulesFor(node: Element, root: Node, values: readonly string[]): void {
  const next = holdNames(isDevelopmentRuntime())
  next.update(root, values)
  const held = holdOf.get(node)
  if (held) {
    held.current.release()
    held.current = next
    return
  }
  const first = { current: next }
  holdOf.set(node, first)
  dropped.register(node, first)
}

/**
 * An inert copy of `root` that paints like it: field values, checked and
 * selected state, scroll offsets, 2D canvas bitmaps and
 * :hover/:active/:focus-visible twins (as `data-hover`, `data-active` and
 * `data-focus-visible`). It has no ids, runs no inline handler, takes no
 * autofocus, and joins no live radio group, accordion, form submission or
 * document named property. The page's rules that name an id, or a control's
 * `name`, still style it: see decision #144 for the stylesheets they cannot reach.
 *
 * A copied `style` keeps only its implicitly scoped `@scope` rules, so the
 * copy relies on the live sheet for the rest: insert it while the original
 * stays connected in the same document tree. A copied `link`, `base`, `meta`
 * or `script` does nothing. A linked stylesheet's implicitly scoped rules
 * move into a `style` in its place, unless the sheet comes from another origin.
 *
 * snapDOM's own clone of the live node is outside this function: see
 * decision #61 for the inline `onload` it can still run.
 *
 * Content a copy cannot hold is refused unless `replace` stands in for it.
 */
export function createVisualCopy(root: HTMLElement, options?: VisualCopyOptions): VisualCopy {
  const copy = buildVisualCopy(root, options)
  const values = copy.node ? namesIn(root) : []
  if (!copy.node || values.length === 0) return copy
  const { node } = copy
  const styledRoot = new WeakRef(root.getRootNode())
  holdRulesFor(node, root.getRootNode(), values)
  return {
    ...copy,
    installIn(parent: Element) {
      const installed = copy.installIn(parent)
      if (installed !== node) holdRulesFor(installed, styledRoot.deref() ?? parent.getRootNode(), values)
      return installed
    },
  }
}

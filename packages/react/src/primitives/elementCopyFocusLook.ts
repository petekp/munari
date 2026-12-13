// Element copy focus look — what focus changed on an element's copy, kept
// for copies rebuilt after the page hold blurs the element.
//
// The law: two copies of one element read at the same page, one focused and
// one blurred, differ only by what focus changed. A later copy takes the
// focused value of each declaration that differs wherever its own value
// still equals the blurred one, so a change the page made since keeps its
// value, and a pseudo-element present only while focused comes back whole.
//
// The fault (gate:gpu `hold focus-rebuild`, m2, Chrome 159, both engines at
// DPR 1 and 2, 2026-12-12): a copy rebuilt during the hold without the
// focus look differed from the focused copy the scene showed on 1,304 of
// 39,840 pixels at DPR 1 and 5,216 of 159,360 at DPR 2, its focus ring
// gone. With it, on none.
//
// Ownership: this module compares two copies' declarations and writes the
// difference back into a third. The copy follower (elementCopyFollow.ts)
// decides when to read the blurred copy and which focus look a build gets.

/** One property focus changed on a copied node: its declared value focused and blurred ('' when not declared). */
interface FocusedValue {
  readonly focused: string
  readonly blurred: string
}

/** What focus changed on one node or pseudo-element of a copy. */
export interface FocusedNode {
  readonly values: ReadonlyMap<string, FocusedValue>
  /** The whole focused declaration text of a pseudo-element that exists only while focused. */
  readonly focusedOnly: string | null
}

/**
 * The look focus gave an element, as two copies read it: one focused and
 * one blurred, at the same page. Per source node, then per pseudo-element
 * ('' for the node itself).
 */
export type FocusLook = ReadonlyMap<Element, ReadonlyMap<string, FocusedNode>>

/** Each source node's declarations as a copy wrote them, per pseudo-element ('' for the node). */
export type CopyLooks = ReadonlyMap<Element, ReadonlyMap<string, string>>

/** A declaration block's properties and values, as the CSSOM parses them, so two reads compare by value. */
function parsedDeclarations(scratch: CSSStyleDeclaration, text: string): Map<string, string> {
  scratch.cssText = text
  const values = new Map<string, string>()
  for (let i = 0; i < scratch.length; i++) {
    const name = scratch.item(i)
    values.set(name, scratch.getPropertyValue(name))
  }
  return values
}

/**
 * What focus changed between a copy read focused and one read blurred at the
 * same page. Nodes whose declarations read the same are skipped unparsed.
 */
export function focusLookBetween(focused: CopyLooks, blurred: CopyLooks): FocusLook {
  const scratch = document.createElement('div').style
  const look = new Map<Element, Map<string, FocusedNode>>()
  for (const [source, byPseudo] of focused) {
    const blurredByPseudo = blurred.get(source)
    if (!blurredByPseudo) continue
    const changed = new Map<string, FocusedNode>()
    for (const [pseudo, text] of byPseudo) {
      const blurredText = blurredByPseudo.get(pseudo)
      if (blurredText === text) continue
      if (blurredText === undefined) {
        changed.set(pseudo, { values: new Map(), focusedOnly: text })
        continue
      }
      const before = parsedDeclarations(scratch, text)
      const after = parsedDeclarations(scratch, blurredText)
      const values = new Map<string, FocusedValue>()
      for (const name of new Set([...before.keys(), ...after.keys()])) {
        const value = { focused: before.get(name) ?? '', blurred: after.get(name) ?? '' }
        if (value.focused !== value.blurred) values.set(name, value)
      }
      if (values.size) changed.set(pseudo, { values, focusedOnly: null })
    }
    if (changed.size) look.set(source, changed)
  }
  return look
}

/** `declarations` with each focused value appended where the node still has its blurred one. */
export function withFocusLook(scratch: CSSStyleDeclaration, declarations: string, node: FocusedNode | undefined): string {
  if (!node || node.values.size === 0) return declarations
  const now = parsedDeclarations(scratch, declarations)
  let restored = declarations
  for (const [name, value] of node.values) {
    if ((now.get(name) ?? '') === value.blurred && value.focused) restored += `${name}:${value.focused};`
  }
  return restored
}

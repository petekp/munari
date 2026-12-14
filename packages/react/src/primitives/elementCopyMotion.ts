// Animated looks read at once — the poses a copy's build reads at its start.
//
// The law: a copy shows every animated element and pseudo-element at the
// pose it records (core's `readMotionPoses`), which is where a hold stops
// the page's motion (decisions.md #125). A build runs in slices of a few
// milliseconds a frame, so an element visited in a later slice would show a
// later pose than one visited first, and a paused one the pose a hold moved
// it to meanwhile. gate:gpu's hold motion case draws two bars hundreds of
// elements apart and requires one pose. Reading each element when the build
// reached it put a native landing 30 to 34 px from the scene's bar (m2,
// Chrome 159, 2026-12-13).
//
// elementCopy.ts owns what a look is; this module owns when the animated
// ones are read.

import { readMotionPoses, type MotionPoses } from '@munari/core'
import { PSEUDOS, type Pseudo } from './elementCopyStyle'

export interface MotionRead {
  /** Each animation's current time when the animated looks were read. */
  readonly poses: MotionPoses
  /** An animated element's own look read with `poses`, or else `read()`. */
  ownLook(source: Element, read: () => string): string
  /** An animated pseudo-element's look read with `poses`, or else `read()`. */
  pseudoLook(source: Element, pseudo: Pseudo, read: () => string | null): string | null
}

/**
 * Reads now the look of every element and pseudo-element animating in
 * `element`, running or paused, outside the subtrees `omitted` leaves out.
 */
export function readMotionNow(
  element: HTMLElement,
  read: { readonly own: (target: Element) => string; readonly pseudo: (target: Element, pseudo: Pseudo) => string | null },
  omitted: (node: Element) => boolean,
): MotionRead {
  const own = new Map<Element, string>()
  const pseudos = new Map<Element, Map<Pseudo, string | null>>()
  const held = (target: Element) => {
    for (let node: Element | null = target; node && node !== element; node = node.parentElement) if (omitted(node)) return false
    return true
  }
  // Absent under a DOM stub, as core's runningAnimations checks.
  const animations = 'getAnimations' in element ? element.getAnimations({ subtree: true }) : []
  for (const animation of animations) {
    const effect = animation.effect
    if (!(effect instanceof KeyframeEffect)) continue
    const target = effect.target
    if (!target || !held(target)) continue
    if (!effect.pseudoElement) {
      if (!own.has(target)) own.set(target, read.own(target))
      continue
    }
    const pseudo = PSEUDOS.find((name) => effect.pseudoElement === `::${name}`)
    if (!pseudo) continue
    let byPseudo = pseudos.get(target)
    if (!byPseudo) pseudos.set(target, byPseudo = new Map())
    if (!byPseudo.has(pseudo)) byPseudo.set(pseudo, read.pseudo(target, pseudo))
  }
  return {
    poses: readMotionPoses(animations),
    ownLook: (source, readLater) => own.get(source) ?? readLater(),
    pseudoLook(source, pseudo, readLater) {
      const byPseudo = pseudos.get(source)
      return byPseudo?.has(pseudo) ? byPseudo.get(pseudo) ?? null : readLater()
    },
  }
}

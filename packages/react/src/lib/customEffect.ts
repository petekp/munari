// Custom effect — what the draws of a developer's effect share on both renderers.
//
// The law: a developer's code that throws costs its card that effect and
// nothing else. The error names the effect, and the card draws on. An effect
// that has nowhere to stand, because the card's own shader moves its corners,
// says so once in development, since it otherwise draws nothing without a sign.
//
// Ownership: this module holds the reach, the messages and nothing that draws.
// `gpu/customEffectDraw.ts` and `primitives/surface/CustomEffect.tsx` load it
// with the first effect of a developer's own.

import { isDevelopmentRuntime } from './developmentRuntime'

/** How far an effect draws past its card's box, CSS px: a number, or worked out from its options. */
export type EffectReach<TOptions> = number | ((options: TOptions) => number)

/** The reach for these options. One that is negative or not a number is 0. */
export function reachOf<TOptions>(reach: EffectReach<TOptions> | undefined, options: TOptions): number {
  const px = reach instanceof Function ? reach(options) : (reach ?? 0)
  return px > 0 && Number.isFinite(px) ? px : 0
}

/** What a page reads when the code of an effect threw. */
export function effectError(name: string, cause: unknown): Error {
  return new Error(`munari: the effect "${name}" threw, so its Surface draws without it.`, { cause })
}

const warned = new Set<string>()

/** Says once for each effect why a card draws without it. */
export function warnCannotFollow(name: string, because: string): void {
  if (warned.has(name) || !isDevelopmentRuntime()) return
  warned.add(name)
  console.warn(`[munari] the effect "${name}" draws nothing on a Surface ${because}. It stands on a flat plane around the card, which cannot follow that shape.`)
}

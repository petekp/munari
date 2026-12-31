// Effect list — the rules of a Surface's `effects` prop, the same on both renderers.
//
// The law: an effect is a value, `{ kind, options }`, made by a factory such as
// `edgeLight()`. A card draws one effect of each kind: a later entry of a kind
// stands in for an earlier one, so a card can spread shared effects and change
// one of them. A new list with the same values is the same list,
// since an inline `effects={[edgeLight()]}` is a new array in each render. So
// options hold data alone: a function in them could change with no sign of it.
// A card that lands keeps the effects it draws (`landingEffects.ts`).
//
// Ownership: this module holds the list and its comparison. Each renderer owns
// its own kinds: `gpu/surfaceEffect.ts` and `primitives/surface/surfaceEffect.ts`.

import { useState } from 'react'
import { isDevelopmentRuntime } from './developmentRuntime'
import { landingEffects, type EffectValue } from './landingEffects'

/** An entry that is `false`, `null` or `undefined` draws nothing, so `isLit && edgeLight()` works. */
export type EffectList<TEffect> = readonly (TEffect | false | null | undefined)[]

/** `T`, with `never` where it holds what JSON cannot: a function, a `bigint` or a symbol. */
export type DataOnly<T> = T extends ((...args: never[]) => void) | bigint | symbol ? never : T extends object ? { readonly [K in keyof T]: DataOnly<T[K]> } : T

const NO_EFFECTS: readonly never[] = []
// A list written inline resolves in each render, and its bad entry is a new object each time.
let hasReportedBadEntry = false

/** The effects a card draws: the last entry of each kind, in its own place, as if the earlier ones were not written. */
export function resolveEffects<TEffect extends EffectValue>(list: EffectList<TEffect> | undefined, binding: TEffect['kind']['binding'], entryPoint: string): readonly TEffect[] {
  if (!list) return NO_EFFECTS
  const byKind = new Map<EffectValue['kind'], TEffect>()
  for (const effect of list) {
    if (!effect) continue
    if (effect.kind?.binding === binding) {
      byKind.delete(effect.kind)
      byKind.set(effect.kind, effect)
    }
    else if (!hasReportedBadEntry && isDevelopmentRuntime()) {
      hasReportedBadEntry = true
      console.error(`[munari] \`effects\` holds an entry that no effect factory of "${entryPoint}" made, so it draws nothing.`, effect)
    }
  }
  return byKind.size > 0 ? [...byKind.values()] : NO_EFFECTS
}

/** Whether two entries draw the same: one kind, and options that hold the same JSON values. */
function isSameEffect(a: EffectValue, b: EffectValue | undefined): boolean {
  return a === b || (a.kind === b?.kind && JSON.stringify(a.options) === JSON.stringify(b.options))
}

/** What a factory of `defineSurfaceEffect` takes: nothing, where every option can be left out. */
export type EffectArguments<TOptions extends object> = Partial<TOptions> extends TOptions ? [options?: TOptions & DataOnly<TOptions>] : [options: TOptions & DataOnly<TOptions>]

/** The list to draw: `listed`, or while the card lands the effects it drew. It stays the same array while its values do. */
export function useHeldEffectList<TEffect extends EffectValue>(listed: readonly TEffect[], isLanding = false): readonly TEffect[] {
  const [held, setHeld] = useState(listed)
  const next = isLanding ? landingEffects(held, listed) : listed
  const isSame = held.length === next.length && held.every((effect, i) => isSameEffect(effect, next[i]))
  if (!isSame) setHeld(next)
  return isSame ? held : next
}

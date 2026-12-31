// Landing effects — what a card draws beside itself while it lands.
//
// The law: a card that lands keeps the effects it draws until it has landed.
// `effects={[isOpen && edgeLight()]}` drops the light in the render that lands
// the card, and the light would go out in one frame (decisions.md #156).
//
// Ownership: this module holds that rule and imports nothing. The `/gpu` draw
// code reads it from a chunk that loads later. In `effectList.ts`, beside
// `react`, it made Vite split a page's first load, which grew by 2.3 kB gzip
// (`gate:payload`, 2026-12-30).

/** What the rules of the list read of an effect. */
export interface EffectValue {
  readonly kind: { readonly binding: string }
  readonly options: unknown
}

/** The effects of a card that is landing: those it `drew`, with the options the list now gives them. One the list adds waits for the next lift. */
export function landingEffects<TEffect extends EffectValue>(drew: readonly TEffect[], listed: readonly TEffect[]): readonly TEffect[] {
  return drew.map((effect) => listed.find(({ kind }) => kind === effect.kind) ?? effect)
}

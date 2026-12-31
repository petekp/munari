// Added effects — the ones `?with=` names, listed after the card's own.

/** The effects of `made` that `?with=` names, in the order it names them. */
export function addedEffects<TEffect>(made: Readonly<Record<string, TEffect>>): readonly TEffect[] {
  const names = new URLSearchParams(location.search).get('with')?.split(',') ?? []
  return names.map((name) => {
    const effect = made[name]
    if (!effect) throw new Error(`effects-list: this renderer has no effect "${name}"`)
    return effect
  })
}

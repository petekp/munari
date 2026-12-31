// Define a Surface effect — a developer's own entry in `effects`.
//
// The law: the effect names a Material Manifest, and Munari draws it on a
// plane of its own in the place `stage` names. The manifest loads with the
// first Surface that lists the effect, beside the draw code. The page copy has
// no effects, so this one fades in after the lift and out before the landing,
// as `edgeLight()` does. A card whose material moves its corners in the shader
// draws without it, and says so once in development.
//
// Ownership: this module holds the definition; `customEffectDraw.ts` draws it.
// `defineEffectMaterial` (packages/cli/src/author.ts) authors the manifest.

import { lazyModule } from '@munari/core'
import type { MaterialManifest } from './manifestShape'
import type { EffectReach } from '../lib/customEffect'
import type { EffectArguments } from '../lib/effectList'
import type { EffectKind, SurfaceEffect } from './surfaceEffect'

/** What an effect can work its uniforms out from. */
export interface SurfaceEffectCard {
  /** The card's box, CSS px. */
  readonly size: readonly [number, number]
  /** Its corner radii as of the last capture, CSS px: top left, top right, bottom right, bottom left. */
  readonly radii: readonly [number, number, number, number]
  /** How far it stands above the page, CSS px. */
  readonly altitude: number
  readonly elapsedMs: number
}

export interface SurfaceEffectDefinition<TOptions, TUniforms> {
  readonly name: string
  /** `'behind'` draws under every card of the render order and over their shadows. `'front'` draws over the card. */
  readonly stage: 'behind' | 'front'
  /** The most it can draw past the card's box, CSS px, as a number or worked out from its options. Default 0. */
  readonly reach?: EffectReach<TOptions>
  /** How it lies over what is there: `'over'` covers it, `'screen'` lightens it. Default `'over'`. */
  readonly blend?: 'over' | 'screen'
  /** Loads the manifest `munari compile` wrote from a `defineEffectMaterial`. */
  readonly material: () => Promise<MaterialManifest<TUniforms>>
  /** The shader's uniforms for one frame. Without it the material's initial values stay. */
  readonly uniforms?: (options: TOptions, card: SurfaceEffectCard) => TUniforms
}

/** Makes the factory of an effect, for `effects={[myEffect({ … })]}`. Its options hold data, with no functions. Call it once, outside a component. */
export function defineSurfaceEffect<TOptions extends object, TUniforms = Record<string, never>>(
  definition: SurfaceEffectDefinition<TOptions, TUniforms>,
): (...args: EffectArguments<TOptions>) => SurfaceEffect {
  const kind: EffectKind<TOptions> = {
    binding: 'gpu',
    name: definition.name,
    needsKeyLight: false,
    load: lazyModule(async () => {
      const [{ effectCode }, manifest] = await Promise.all([import('./customEffectDraw'), definition.material()])
      return effectCode(definition, manifest)
    }, `the code of the effect "${definition.name}" could not load, so Surfaces draw without it.`),
  }
  return (...[options]) => ({ kind, options: options ?? {} })
}

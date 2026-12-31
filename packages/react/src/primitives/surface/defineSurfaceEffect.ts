// Define a Surface effect — a developer's own entry in `effects`, in TSL.
//
// The law: the effect's nodes load with the first Surface that lists it, and
// Munari draws them on a mesh of its own in the place `stage` names. The page
// copy has no effects, so this one fades in after the lift and out before the
// landing, as `edgeLight()` does. A mesh with its own geometry, or a material
// that moves its corners, draws without it and says so once in development.
//
// Ownership: this module holds the definition; CustomEffect.tsx draws it. The
// twin on /gpu is gpu/defineSurfaceEffect.ts.

import type { Node } from 'three/webgpu'
import { lazyModule } from '@munari/core'
import type { EffectReach } from '../../lib/customEffect'
import type { EffectArguments } from '../../lib/effectList'
import type { EffectKind, SurfaceEffect } from './surfaceEffect'

/** What an effect's nodes can read of its card. */
export interface SurfaceEffectNodes {
  /** CSS px from the card's center, y down. */
  readonly at: Node<'vec2'>
  /** CSS px to the card's rounded outline, negative inside. */
  readonly distance: Node<'float'>
  /** The unit direction out of the card there, y down. */
  readonly outward: Node<'vec2'>
  /** The card's box, CSS px. */
  readonly size: Node<'vec2'>
  /** The canvas's key light, in world space as `positionWorld` is. Its brightness is 0 where nothing is lit. */
  readonly key: {
    readonly position: Node<'vec3'>
    readonly color: Node<'color'>
    readonly brightness: Node<'float'>
  }
}

export interface SurfaceEffectShade<TOptions> {
  /** Linear color and alpha, not premultiplied. */
  readonly color: Node<'vec4'>
  /** Writes the options into the uniforms `color` reads. */
  readonly update?: (options: TOptions) => void
}

export interface SurfaceEffectDefinition<TOptions> {
  readonly name: string
  /** `'behind'` draws under every card of the render order. `'front'` draws over the card. */
  readonly stage: 'behind' | 'front'
  /** The most it can draw past the card's box, CSS px, as a number or worked out from its options. Default 0. */
  readonly reach?: EffectReach<TOptions>
  /** How it lies over what is there: `'over'` covers it, `'screen'` lightens it. Default `'over'`. */
  readonly blend?: 'over' | 'screen'
  /** Its color reads `time`, so it draws every frame. Default false. */
  readonly animated?: boolean
  /** Loads the function that builds the effect's nodes, once for each mesh. */
  readonly nodes: () => Promise<(card: SurfaceEffectNodes) => SurfaceEffectShade<TOptions>>
}

let made = 0

/** Makes the factory of an effect, for `effects={[myEffect({ … })]}`. Its options hold data, with no functions. Call it once, outside a component. */
export function defineSurfaceEffect<TOptions extends object>(
  definition: SurfaceEffectDefinition<TOptions>,
): (...args: EffectArguments<TOptions>) => SurfaceEffect {
  const kind: EffectKind<TOptions> = {
    binding: 'three',
    id: `${definition.name}-${++made}`,
    needsKeyLight: false,
    load: lazyModule(async () => {
      const [{ effectCode }, build] = await Promise.all([import('./CustomEffect'), definition.nodes()])
      return effectCode(definition, build)
    }, `the code of the effect "${definition.name}" could not load, so Surfaces draw without it.`),
  }
  return (...[options]) => ({ kind, options: options ?? {} })
}

// Page shadow — the effect that casts a `/gpu` card's shadow on the page.
//
// The law: this module holds the factory and the loaders, and the draw code
// (`surfaceShadow.ts`) loads with the first Surface that lists the effect. The
// capture that fades the CSS shadow loads only for `fadeCssShadow`.
//
// Ownership: `surfaceShadow.ts` owns the look; `surfaceEffects.ts` runs it.

import { lazyModule } from '@munari/core'
import type { EffectKind, SurfaceEffect } from './surfaceEffect'
import type { SurfaceShadowOptions } from './surfaceShadow'

const PAGE_SHADOW: EffectKind<SurfaceShadowOptions> = {
  binding: 'gpu',
  name: 'pageShadow',
  needsKeyLight: false,
  load: /* @__PURE__ */ lazyModule(() => import('./pageShadowRuntime'), 'the shadow code could not load, so Surfaces cast no shadow in the scene.'),
  cssShadow: {
    fades: (options) => options.fadeCssShadow === true,
    load: /* @__PURE__ */ lazyModule(() => import('./surfaceShadowApart'), 'the shadow capture code could not load, so a Surface draws its shadow with its content.'),
  },
}

/** The shadow a card casts on the page as it rises, away from the canvas's key light. */
export function pageShadow(options: SurfaceShadowOptions = {}): SurfaceEffect {
  return { kind: PAGE_SHADOW, options }
}

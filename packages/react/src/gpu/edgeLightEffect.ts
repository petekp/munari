// Edge light — the effect that lights a `/gpu` card's rounded outline.
//
// The law: this module holds the factory and the loader, and the draw code
// (`surfaceEdgeLightDraw.ts`) loads with the first Surface that lists the
// effect. A canvas with `lighting="none"` has no key, so there nothing loads
// and nothing waits.
//
// Ownership: `edgeLightLaw.ts` owns the look for both renderers;
// `surfaceEffects.ts` runs it.

import { lazyModule } from '@munari/core'
import type { SurfaceEdgeLight } from '../primitives/surface/edgeLightLaw'
import type { EffectKind, SurfaceEffect } from './surfaceEffect'

const EDGE_LIGHT: EffectKind<SurfaceEdgeLight> = {
  binding: 'gpu',
  name: 'edgeLight',
  needsKeyLight: true,
  load: /* @__PURE__ */ lazyModule(() => import('./surfaceEdgeLightDraw'), 'the edge light code could not load, so Surfaces draw without their edgeLight().'),
}

/**
 * Light along the content's rounded outline in the scene, from the canvas's
 * `lighting` key: a thin line, a glow inside it and a glow on what is behind.
 * It follows the content's CSS `border-radius` as of the last capture, over
 * the page's own look, a `finish` or your own material. The page copy has no
 * light, so it fades in after the lift and out before the landing.
 *
 * A bent card gets no outer glow. A Surface behind the content needs a
 * `renderOrder` at least 1 lower, or it covers the outer glow. A material that
 * moves its vertices and exposes no vertex stage gets no light.
 */
export function edgeLight(options: SurfaceEdgeLight = {}): SurfaceEffect {
  return { kind: EDGE_LIGHT, options }
}

// Edge light — the effect that lights a three.js Surface's rounded outline.
//
// The law: this module holds the factory and the loader, and the draw code
// loads with the first Surface on a lit canvas that lists the effect.
//
// Ownership: edgeLightLaw.ts owns the look's options and the fade for both
// renderers; SurfaceEdgeLightMeshes.tsx draws it. The twin on /gpu is
// gpu/edgeLightEffect.ts.

import { lazyModule } from '@munari/core'
import type { SurfaceEdgeLight } from './edgeLightLaw'
import type { EffectKind, SurfaceEffect } from './surfaceEffect'

const EDGE_LIGHT: EffectKind<SurfaceEdgeLight> = {
  binding: 'three',
  id: 'edgeLight',
  needsKeyLight: true,
  load: /* @__PURE__ */ lazyModule(() => import('./SurfaceEdgeLightMeshes'), 'the edge light code could not load, so Surfaces draw without their edgeLight().'),
}

/**
 * Light along the content's rounded outline in the scene, from the canvas's
 * `lighting` key: a thin line, a glow inside it and a glow on what is behind.
 * It follows the content's CSS `border-radius` as of the last capture, over
 * the page's own look, a `finish` or your own material. The page copy has no
 * light, so it fades in after the lift and out before the landing.
 *
 * A mesh with its own `geometry`, or a material that moves its vertices, gets
 * no outer glow. Give what lies behind the content a `renderOrder` at least 1
 * lower, or it can cover the outer glow. A translucent object behind an
 * `alpha="opaque"` mesh always does. An orthographic camera gets no light.
 */
export function edgeLight(options: SurfaceEdgeLight = {}): SurfaceEffect {
  return { kind: EDGE_LIGHT, options }
}

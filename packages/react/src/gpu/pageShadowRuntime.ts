// Page shadow runtime — runs one card's `pageShadow()` inside the engine.
//
// The law: the shadow draws only once the canvas shows the card, since the page
// copy still has its own CSS shadow. While the card draws the pad of its
// capture, that pad holds the CSS shadow, so this one leaves those layers out.
//
// Height alone sets its strength, so one that lifts with its card needs no fade
// at either end. One that comes to a card already up would appear at full
// strength in one frame, so it fades in, and the content's own CSS shadow goes
// no faster than this one comes. A card on its way to the page gets no more.
//
// Ownership: `pageShadowEffect.ts` loads this module; `surfaceShadow.ts` owns
// the shadow's look and its pipelines; `edgeLightLaw.ts` owns the fade's time.

import { crossingDraws } from '@munari/core'
import { FADE_MS, LONGEST_STEP_MS } from '../primitives/surface/edgeLightLaw'
import type { EffectEnvironment, EffectRuntime } from './surfaceEffect'
import { createGpuSurfaceShadow, cssShadowWeight, type SurfaceShadowOptions } from './surfaceShadow'
import { resolveShadowLight } from './webgpu'

// How far past the box a shadow at rest on the page counts as on the canvas, CSS px.
const RESTING_REACH_PX = 112

export function createEffect({ renderer, changed }: EffectEnvironment, options: SurfaceShadowOptions): EffectRuntime<SurfaceShadowOptions> {
  const shadow = createGpuSurfaceShadow(renderer, options, changed)
  let fades = options.fadeCssShadow === true
  // How far a late shadow has faded in, linear, 0 to 1.
  let arrived = 1
  let isArriving = false
  let time: number | null = null
  const strength = () => arrived * arrived * (3 - 2 * arrived)
  return {
    reach: RESTING_REACH_PX,
    readsKeyLight: true,
    update(next) {
      fades = next.fadeCssShadow === true
      shadow.updateOptions(next)
    },
    follow: shadow.prewarmDeformed,
    setLate(isLate) { arrived = isLate ? 0 : 1 },
    isSettled: shadow.isReady,
    prewarm: (material, geometry) => shadow.prewarmDeformed(material, geometry) && shadow.isReady(),
    cssShadowWeight(altitude) {
      const weight = cssShadowWeight(altitude, fades)
      return weight + (1 - strength()) * (1 - weight)
    },
    draws({ tick: { frame, surface, lighting, source }, card, material, tex, pose, padDrawn }) {
      isArriving = false
      if (crossingDraws(surface.crossing.phase).page) return null
      const mayArrive = arrived < 1 && card.colorWrite && surface.headedToScene() && shadow.isReady()
      if (mayArrive) {
        const stepMs = Math.min(Math.max(frame.nowMs - (time ?? frame.nowMs), 0), LONGEST_STEP_MS)
        arrived = Math.min(1, arrived + stepMs / FADE_MS)
        isArriving = arrived < 1
      }
      time = mayArrive ? frame.nowMs : null
      if (arrived === 0) return null
      const { viewport } = frame
      const { chrome } = surface.gpu.upload
      const items = shadow.updateDrawItem({
        size: surface.props.size,
        viewportSize: [viewport.width, viewport.height],
        camera: [viewport.cameraZ, viewport.dpr, frame.elapsedMs * 0.001, frame.dtMs * 0.001],
        cameraPos: [viewport.cameraX, viewport.cameraY, viewport.cameraZ],
        radii: chrome.radii,
        shadowLayers: padDrawn ? undefined : chrome.shadow,
        pose,
        light: resolveShadowLight(viewport, lighting),
        viewProj: viewport.viewProj,
        view: card.view,
        resolveView: card.resolveView,
        sampler: tex.sampler,
        surfaceShare: tex.share(source.size()),
        colorWrite: card.colorWrite,
        renderOrder: surface.props.renderOrder,
        strength: strength(),
        cardMaterial: material,
        cardGeo: card.geometry,
        worldMat: surface.worldMat,
      })
      return items && { behind: items }
    },
    isMoving: () => isArriving,
    dispose: shadow.dispose,
  }
}

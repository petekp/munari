// Surface edge light — loads the code that lights a `/gpu` card's outline,
// and hands it what the Surface's tick knows.
//
// The law: the light belongs to the Surface and not to its material, so it is
// kept beside the material slot and works with any. The scene shows a
// material only once the light can draw with it, so a card never lifts dark
// and lights up later. A canvas with `lighting="none"` has no key, so there
// nothing loads and nothing waits. A load or a build that fails draws the card
// without its light.
//
// Ownership: `surfaceSlots.ts` syncs and disposes it, `surfaceUpload.ts` waits
// for it, and `surfaceTick.ts` places its draws. The draws are
// `surfaceEdgeLightDraw.ts`, loaded when the first Surface has an `edgeLight`.

import { lazyModule } from '../lib/lazyModule'
import type { GpuDrawItem } from './gpuDrawTypes'
import { resolveKeyLight } from './gpuGeometry'
import { hostInternals } from './host'
import type { SurfaceMaterialPresentation } from './surfaceMaterialSlot'
import type { EdgeLightDraws } from './surfaceEdgeLightDraw'
import type { SurfaceRuntime } from './surfaceRuntimeTypes'
import type { SurfaceTick } from './surfaceTick'
import type { GpuMaterial, GpuSurfaceTexture } from './webgpu'

const loadDraw = lazyModule(() => import('./surfaceEdgeLightDraw'), 'the edge light code could not load, so Surfaces draw without their edgeLight.')

/** Creates or disposes the light's draws to match the Surface's props and the canvas's lighting. `wake` runs when the code or a pipeline settles. */
export function syncEdgeLight<T>(surface: SurfaceRuntime<T>, wake: () => void): void {
  const { gpu, props, inputs: { host } } = surface
  const { renderer } = host
  if (!props.edgeLight || !props.drawInScene || !renderer) {
    const { edgeLight } = gpu
    gpu.edgeLight = null
    // An `onFrame` can render this Surface again after its draws are queued.
    if (edgeLight) hostInternals.get(host)?.deferDispose(() => edgeLight.dispose())
    return
  }
  if (!gpu.edgeLight && host.lighting !== 'none') gpu.edgeLight = loadDraw(wake)?.createSurfaceEdgeLight(renderer, wake, () => hostInternals.get(host)?.drawBeforePaint()) ?? null
}

/** Whether nothing about the light is still loading or building for `material`. */
export function edgeLightSettled<T>({ gpu, props, inputs: { host } }: SurfaceRuntime<T>, material: GpuMaterial): boolean {
  if (!props.edgeLight || host.lighting === 'none') return true
  return gpu.edgeLight ? gpu.edgeLight.drawsWith(material) !== undefined : loadDraw.failed()
}

/** The light's draws beside `card` this frame, or null when the Surface has none or it is out. */
export function edgeLightDraws<T>(
  tick: SurfaceTick<T>, card: GpuDrawItem, tex: GpuSurfaceTexture, shown: SurfaceMaterialPresentation['shown'],
): EdgeLightDraws | null {
  const { surface, frame } = tick
  const { edgeLight, placeEl } = surface.props
  const { canvas } = surface.inputs.host
  if (!edgeLight || !canvas) return null
  // The canvas's lighting can come on under a Surface that is already in the scene.
  if (!surface.gpu.edgeLight) tick.engine.syncSurfaceEdgeLight(surface)
  const draw = surface.gpu.edgeLight
  if (!draw) return null
  frame.usesKeyLight = true
  const draws = draw.draws({
    edgeLight,
    card,
    raw: tex.view('rgba8unorm'),
    // The page copy has no light, so the canvas shows none until the page lets go.
    fade: {
      canvasMayDraw: card.colorWrite && !surface.pageHeld,
      targetInScene: surface.headedToScene(),
      progress: surface.crossing.ramp,
      time: frame.nowMs,
    },
    key: resolveKeyLight(frame.viewport, tick.lighting),
    cameraZ: frame.viewport.cameraZ,
    worldToCard: surface.invWorldMat,
    body: shown.kind === 'finish' ? shown.material.body.color : null,
    owner: surface.id,
    element: placeEl,
    canvas,
    viewport: frame.viewport,
    items: frame.items,
  })
  if (draw.fading()) surface.setFrameClaim(true)
  return draws
}

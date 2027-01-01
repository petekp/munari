// Custom effect draw — draws a developer's effect beside a `/gpu` card.
//
// The law: the effect draws on a plane of its own, as large as the card's box
// and its `reach`, so the capture and the card's own draw stay as they are. The
// plane has the card's cells and takes its bend. A card whose shader moves the
// vertices leaves nothing here to follow, so it gets no effect.
//
// The definition's own functions run inside the card's tick, which one throw
// would end, and the card with it (found 2026-12-30 with a `uniforms` that
// threw). Such an effect is reported and dropped, and the card draws on.
//
// Ownership: `defineSurfaceEffect.ts` loads this module with the effect's
// manifest; `surfaceEffects.ts` keeps one runtime per Surface.

import { effectError, reachOf, warnCannotFollow } from '../lib/customEffect'
import { createEdgeFade } from '../primitives/surface/edgeLightLaw'
import type { SurfaceEffectDefinition } from './defineSurfaceEffect'
import type { GpuDrawItem } from './gpuDrawTypes'
import { createManifestMaterial, type DrawnManifest, type MaterialManifest } from './manifest'
import { computeBleedUvRect } from './surfaceDom'
import { BEHIND_LAYER, PREMULTIPLIED_BLEND, SCREEN_BLEND } from './surfaceDrawState'
import type { EffectCode, EffectEnvironment, EffectRuntime } from './surfaceEffect'
import { createPlaneGeometry, reshapePlane } from './surfacePlane'
import type { PlaneGeometryParameters } from './surfaceResources'
import type { GpuGeometry } from './webgpu'

interface EffectPlane {
  readonly geometry: GpuGeometry
  readonly parameters: PlaneGeometryParameters
  /** The card's plane, and its positions this plane was last bent to. */
  card: GpuGeometry
  positionsVersion: number
}

function drawnManifest<TUniforms>({ name, stage, blend }: Pick<SurfaceEffectDefinition<never, TUniforms>, 'name' | 'stage' | 'blend'>, manifest: MaterialManifest<TUniforms>): DrawnManifest<TUniforms> {
  return {
    ...manifest,
    // The name is part of the pipeline's cache key, and one manifest can serve effects that place or blend it differently.
    name: `effect-${name}-${stage}-${blend ?? 'over'}`,
    depthWrite: false,
    onCard: stage === 'front',
    blendState: blend === 'screen' ? SCREEN_BLEND : PREMULTIPLIED_BLEND,
  }
}

/** Stands in for an effect whose manifest could not make a material. */
const DRAWS_NOTHING: EffectRuntime<unknown> = {
  reach: 0,
  readsKeyLight: false,
  update() {},
  isSettled: () => true,
  prewarm: () => true,
  draws: () => null,
  dispose() {},
}

export function effectCode<TOptions, TUniforms>(
  definition: SurfaceEffectDefinition<TOptions, TUniforms>, manifest: MaterialManifest<TUniforms>,
): EffectCode<TOptions> {
  const { name, stage, uniforms } = definition
  const drawn = drawnManifest(definition, manifest)

  const createEffect = ({ renderer, changed }: EffectEnvironment, initial: TOptions): EffectRuntime<TOptions> => {
    const fade = createEdgeFade()
    let options = initial
    let plane: EffectPlane | null = null
    let hasFailed = false
    let canFollow = true
    // Runs the definition's own code, and drops the effect when it throws.
    const run = <TValue,>(code: () => TValue): TValue | null => {
      try {
        return code()
      } catch (error) {
        hasFailed = true
        queueMicrotask(() => globalThis.reportError(effectError(name, error)))
        return null
      }
    }
    const material = run(() => createManifestMaterial(renderer, drawn))
    if (!material) return DRAWS_NOTHING
    const measureReach = () => run(() => reachOf(definition.reach, options)) ?? 0
    let reach = measureReach()
    material.ready.then(changed, (error) => {
      hasFailed = true
      if (process.env.NODE_ENV !== 'production') console.error(`[munari/gpu] the effect "${name}" failed to build, so Surfaces draw without it.`, error)
      changed()
    })
    const isBuilt = () => material.isReady() || hasFailed

    const planeFor = (card: GpuGeometry, parameters: PlaneGeometryParameters, bend: (geometry: GpuGeometry) => void): GpuGeometry => {
      if (!plane?.parameters.every((value, i) => value === parameters[i])) {
        plane?.geometry.dispose()
        plane = { geometry: createPlaneGeometry(renderer.device, ...parameters), parameters, card, positionsVersion: 0 }
      }
      if (plane.card !== card || plane.positionsVersion !== card.positionsVersion) {
        bend(plane.geometry)
        plane.card = card
        plane.positionsVersion = card.positionsVersion
      }
      return plane.geometry
    }

    return {
      get reach() { return hasFailed ? 0 : reach },
      readsKeyLight: manifest.readsKeyLight ?? true,
      update(next) {
        options = next
        if (!hasFailed) reach = measureReach()
      },
      isSettled: isBuilt,
      prewarm: isBuilt,
      draws({ tick: { frame, surface }, card, material: cardMaterial, tex, pose }) {
        if (hasFailed) return null
        const { size } = surface.props
        const { geometryParameters, planeShape, upload } = surface.gpu
        canFollow = !cardMaterial.deformsVertices && geometryParameters !== null
        if (cardMaterial.deformsVertices) warnCannotFollow(name, 'whose material moves its corners in the shader')
        const share = fade.step({
          canvasMayDraw: card.colorWrite && !surface.pageHeld && material.isReady() && canFollow,
          targetInScene: surface.headedToScene(),
          progress: surface.crossing.ramp,
          time: frame.nowMs,
        })
        if (share <= 0 || !geometryParameters) return null
        const [width, height, columns, rows] = geometryParameters
        if (uniforms) run(() => material.setUniforms(uniforms(options, { size, radii: upload.chrome.radii, altitude: pose.z, elapsedMs: frame.elapsedMs })))
        if (hasFailed) return null
        const item: GpuDrawItem = {
          ...card,
          geometry: planeFor(card.geometry, [width, height, columns, rows, reach, reach], (geometry) => reshapePlane(geometry, size, planeShape)),
          material,
          view: tex.view(manifest.sampleViewFormat),
          resolveView: () => tex.view(manifest.sampleViewFormat),
          uvRect: computeBleedUvRect(size, [reach, reach]),
          cutAtBox: undefined,
          layer: stage === 'behind' ? BEHIND_LAYER : card.layer,
          strength: share,
          onPassComplete: undefined,
        }
        return stage === 'behind' ? { behind: [item] } : { front: [item] }
      },
      isMoving: () => !hasFailed && (fade.moving() || (manifest.animated === true && canFollow)),
      holdsLanding: (now) => !hasFailed && fade.holdsLanding(now),
      dispose() {
        material.dispose()
        plane?.geometry.dispose()
        plane = null
      },
    }
  }
  return { createEffect }
}

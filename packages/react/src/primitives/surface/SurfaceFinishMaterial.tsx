// Surface finish material — the material a Surface.Mesh wears when its Root
// has a `finish` and the mesh names no material of its own.
//
// The law: a finish's values are written before every draw, so changing an
// amount, a color or the light is a uniform write that redraws on the next
// frame. Only a change of layers (finishNodes.ts FinishLayers), of the
// canvas key's kind or of the mesh's `transparent`, builds a new material. The first material waits for
// the rig's environment bake, and for a softbox key the LTC tables, before
// it compiles: compiled without them, it drew one frame unlit by the
// environment and then compiled a second time.
//
// Ownership: this module owns the material's lifetime and its writes. The
// node graph is finishNodes.ts; the lights and environments are the
// canvas's (finishRig.tsx). This module loads with the finish code
// (finishLoader.tsx), which hands it the canvas and the mesh it draws for:
// a lazy module that imported those itself split the page's eager bundle
// into several chunks under Vite 8, which cost more gzip than this code
// weighs (instruments/payload, m2, 2026-11-26).

import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { texture as textureNode, uv } from 'three/tsl'

import { surfaceRadiusMask } from '../../lib/surfaceRadius'
import { useLatest } from '../useLatest'
import { useFinishLayerCode, type FinishLayerCode } from './finishLayerCode'
import { useFinishRigState, type FinishRig } from './finishRig'
import { createFinishMaterial, type FinishShadingInputs } from './finishNodes'
import { createFinishUniforms, finishLayersOf, sameFinishLayers, writeFinish, type FinishLayers } from './finishUniforms'
import type { FinishPhysicalMaterial } from './finishLightingModel'
import type { SurfaceMaterialValue } from './surfaceContext'
import { resolveFinish, type SurfaceFinish } from './surfaceFinish'
import { markReadsBackdrop } from './surfaceBackdropReaders'
import type { createSurfaceFrameChannel } from './surfaceFrame'
import type * as THREE from 'three'

export interface SurfaceFinishMaterialInputs extends FinishShadingInputs {
  /** The finish to wear. Omitted: the Surface's `finish`. */
  readonly finish?: SurfaceFinish
}

/** What a finish reads from the canvas and the mesh it draws for. */
export interface FinishSources {
  readonly slot: SurfaceMaterialValue
  /** The capture: encoded and premultiplied. */
  readonly capture: THREE.Texture
  readonly frames: ReturnType<typeof createSurfaceFrameChannel> | null
  /** Null outside a SurfaceCanvas, under `lighting="none"`, and without WebGPU. */
  readonly rig: FinishRig | null
  /** The canvas lights its finishes, and its rig has not been built yet. */
  readonly loading: boolean
  readonly invalidate: () => void
}

interface ShownLayers {
  readonly layers: FinishLayers
  readonly code: FinishLayerCode
}

/** The finish material, null until it can draw; `failed` once code it needs could not load. */
export interface FinishMaterialState {
  readonly material: FinishPhysicalMaterial | null
  readonly failed: boolean
}

/** The finish material for `sources`' mesh, as useSurfaceFinishMaterial describes. */
export function useFinishMaterial(sources: FinishSources, inputs: SurfaceFinishMaterialInputs): FinishMaterialState {
  const { slot, capture, frames, rig, loading, invalidate } = sources
  const finish = inputs.finish ?? slot.finish
  // One node for the material's life: a resize replaces the texture, and a
  // value write keeps the built shader.
  const [captureNode] = useState(() => textureNode(capture))
  useLayoutEffect(() => {
    captureNode.value = capture
  }, [captureNode, capture])
  const [uniforms] = useState(createFinishUniforms)

  const values = finish ? resolveFinish(finish) : null
  const valuesRef = useLatest(values)
  const nextLayers = values ? finishLayersOf(values, slot.facesCamera) : null
  const nextCode = useFinishLayerCode(nextLayers)
  // The material changes layers once their code has loaded; until then the
  // one it has keeps drawing, with the new values written into it.
  const [previous, setShown] = useState<ShownLayers | null>(null)
  const layersHeld = previous !== null && nextLayers !== null && sameFinishLayers(previous.layers, nextLayers)
  let shown = previous
  if (nextLayers === null) shown = null
  else if (!layersHeld && nextCode !== null && nextCode !== 'unavailable') shown = { layers: nextLayers, code: nextCode }
  if (shown !== previous) setShown(shown)
  const layersPending = nextLayers !== null && shown === null
  const failed = layersPending && nextCode === 'unavailable'

  const environmentKind = values?.environment ?? 'even'
  const { ready, keyKind } = useFinishRigState(rig, environmentKind)
  const { normal, bodyColor } = inputs
  const material = useMemo(() => {
    if (!shown || loading) return null
    const built = createFinishMaterial(
      { capture: captureNode, size: slot.size, radii: slot.radii, cornerMask: surfaceRadiusMask(uv(), slot.size, slot.radii).max(slot.carried.mul(captureNode.sample(uv()).a)), uniforms, normal, bodyColor },
      shown.layers,
      shown.code,
    )
    if (rig) built.lightsNode = rig.lightsNode(keyKind)
    // finishBlends (surfaceFinish.ts), read from the layers this material builds.
    const blends = slot.transparent || shown.layers.transmission
    built.transparent = blends
    built.depthWrite = !blends
    if (shown.layers.transmission) markReadsBackdrop(built)
    return built
  }, [captureNode, slot.size, slot.radii, slot.carried, slot.transparent, uniforms, shown, normal, bodyColor, rig, keyKind, loading])
  useLayoutEffect(() => () => material?.dispose(), [material])

  // Held until the rig has what this finish reflects: a material compiled
  // before the environment lands compiles again when it does.
  const holds = (values !== null && loading) || layersPending || (material !== null && !ready)
  const { hold } = slot
  useLayoutEffect(() => (holds ? hold() : undefined), [holds, hold])

  // Written at commit too, so the compile sees the finish's side, its
  // environment and its values, not only the first draw.
  useLayoutEffect(() => {
    if (!material || !values) return
    writeFinish(material, uniforms, values)
    const reflected = rig?.environment(values.environment) ?? null
    if (material.envMap !== reflected) {
      material.envMap = reflected
      material.needsUpdate = true
    }
    material.envMapIntensity = rig?.environmentIntensity() ?? 1
    invalidate()
  })

  useEffect(() => {
    if (!material || !frames) return
    return frames.subscribe((frame) => {
      const current = valuesRef.current
      if (!current) return
      writeFinish(material, uniforms, current)
      if (rig) {
        const reflected = rig.environment(current.environment)
        if (material.envMap !== reflected) {
          material.envMap = reflected
          material.needsUpdate = true
        }
        material.envMapIntensity = rig.environmentIntensity()
        rig.place(frame, uniforms.key)
      }
    })
  }, [material, frames, uniforms, rig, valuesRef])

  return { material, failed }
}

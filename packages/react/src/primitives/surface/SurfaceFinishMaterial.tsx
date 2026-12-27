// Surface finish material — the material a Surface.Mesh wears when its Root
// has a `finish` and the mesh names no material of its own.
//
// The law: a finish's values are written before every draw, so changing an
// amount, a color or the light is a uniform write that redraws on the next
// frame. Only a change of layers (finishUniforms.ts FinishLayers, which
// include the side and the environment kind), of the canvas key's kind, of
// whether the canvas has a reflected panel or of the mesh's `transparent`,
// builds a new material, and a material's pipeline never changes after it is
// made. So one finish change is one
// pipeline change on the mesh, and SurfaceCanvas keeps drawing the material
// before it until the new one is built (decisions.md #81). A new material
// waits for its layers' code, the rig's bake of its environment and, for a
// softbox key, the LTC tables; until then the material it replaces keeps
// drawing, with the new values written into it. Made before its
// environment, a material had its environment set after its first draw,
// a second pipeline change.
//
// Ownership: this module owns the material's lifetime and its writes. The
// node graph is finishNodes.ts; the lights and environments are the
// canvas's (finishRig.tsx). This module loads with the finish code
// (finishLoader.tsx), which hands it the canvas and the mesh it draws for:
// a lazy module that imported those itself split the page's eager bundle
// into several chunks under Vite 8, which cost more gzip than this code
// weighs (instruments/payload, m2, 2026-11-26).

import { useLayoutEffect, useMemo, useState } from 'react'
import { texture as textureNode, uv } from 'three/tsl'

import { surfaceRadiusMask } from '../../lib/surfaceRadius'
import { useLatest } from '../useLatest'
import { useFinishLayerCode, type FinishLayerCode } from './finishLayerCode'
import { useFinishRigState, type FinishRig, type Reflection } from './finishRig'
import { createFinishMaterial, type FinishShadingInputs } from './finishNodes'
import { canBend, refreshFinishNormals } from './finishNormals'
import { createFinishUniforms, finishLayersOf, sameFinishLayers, writeFinish, type FinishLayers, type FinishUniforms } from './finishUniforms'
import type { FinishPhysicalMaterial } from './finishLightingModel'
import type { SurfaceMaterialValue } from './surfaceContext'
import { resolveFinish, type SurfaceFinish } from './surfaceFinish'
import { markReadsBackdrop } from './surfaceBackdropReaders'
import type { createSurfaceFrameChannel } from './surfaceFrame'
import * as THREE from 'three'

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

const sideOf = (layers: FinishLayers) => (layers.side === 'double' ? THREE.DoubleSide : THREE.FrontSide)

// What a finish reflects without a rig: no room and no panel.
const UNLIT: Reflection = { environment: null, panel: null }

/**
 * The room and panel `shown` is built with, null while the rig has no room
 * baked for it: the material waits, held. While a panel or its room is prepared
 * this stays the last one, and so does the material: waiting for them left
 * every card blank for a frame (screencast, m2, 2026-12-26).
 */
function shownReflection(rig: FinishRig | null, shown: ShownLayers | null): Reflection | null {
  return rig && shown ? rig.reflection(shown.layers.environment) : UNLIT
}

/** The layers to draw now: `next` once its code is in and `ready`, and the ones drawn before it until then. */
function layersToShow(previous: ShownLayers | null, next: FinishLayers | null, code: ReturnType<typeof useFinishLayerCode>, ready: boolean): ShownLayers | null {
  if (next === null) return null
  const unchanged = previous !== null && sameFinishLayers(previous.layers, next)
  if (unchanged || !ready || code === null || code === 'unavailable') return previous
  return { layers: next, code }
}

/** The finish material, null until it can draw; `failed` once code it needs could not load. */
export interface FinishMaterialState {
  readonly material: FinishPhysicalMaterial | null
  readonly failed: boolean
}

/**
 * Whether `mesh` can bend, read before its first draw so that no bend changes
 * the material. Before each draw it brings the mesh's normals up to date and
 * writes `bent`. A frame also finds the geometry a later render brings; the
 * answer then stays true, because each change builds a material.
 */
function useMeshBend(mesh: THREE.Mesh | null, frames: FinishSources['frames'], bent: FinishUniforms['bent']): boolean {
  const [drewBendable, setDrewBendable] = useState(false)
  useLayoutEffect(
    () =>
      frames?.subscribe((frame) => {
        // Read first: a scene that has written its own normals ends the answer.
        const bendable = canBend(frame.mesh.geometry)
        const isBent = refreshFinishNormals(frame.mesh)
        bent.value = isBent ? 1 : 0
        if (bendable || isBent) setDrewBendable(true)
      }),
    [frames, bent],
  )
  return drewBendable || (mesh !== null && canBend(mesh.geometry))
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
  const bendable = useMeshBend(slot.mesh, values === null ? null : frames, uniforms.bent)
  const nextLayers = values ? finishLayersOf(values, { facesCamera: slot.facesCamera, bendable }) : null
  const nextCode = useFinishLayerCode(nextLayers)
  const { ready, keyKind } = useFinishRigState(rig, values?.environment ?? 'even')
  // The material changes layers once their code and the rig are ready;
  // until then the one it has keeps drawing, with the new values written
  // into it.
  const [previous, setShown] = useState<ShownLayers | null>(null)
  const shown = layersToShow(previous, nextLayers, nextCode, ready && !loading)
  if (shown !== previous) setShown(shown)
  const layersPending = nextLayers !== null && shown === null
  const failed = layersPending && nextCode === 'unavailable'
  const reflection = shownReflection(rig, shown)
  const { normal, bodyColor } = inputs
  const material = useMemo(() => {
    if (!shown || loading || !reflection) return null
    const built = createFinishMaterial(
      { capture: captureNode, size: slot.size, radii: slot.radii, cornerMask: surfaceRadiusMask(uv(), slot.size, slot.radii).max(slot.carried.mul(captureNode.sample(uv()).a)), uniforms, keyKind, normal, bodyColor },
      shown.layers,
      shown.code,
    )
    if (rig) built.lightsNode = rig.lightsNode(keyKind)
    built.reflectedPanel = reflection.panel
    built.envMap = reflection.environment
    built.side = sideOf(shown.layers)
    // finishBlends (surfaceFinish.ts), read from the layers this material builds.
    const blends = slot.transparent || shown.layers.transmission
    built.transparent = blends
    built.depthWrite = !blends
    if (shown.layers.transmission) markReadsBackdrop(built)
    return built
  }, [captureNode, slot.size, slot.radii, slot.carried, slot.transparent, uniforms, shown, normal, bodyColor, rig, keyKind, loading, reflection])
  useLayoutEffect(() => () => material?.dispose(), [material])

  const holds = (values !== null && (loading || !reflection)) || layersPending
  const { hold } = slot
  useLayoutEffect(() => (holds ? hold() : undefined), [holds, hold])

  // Written at commit too, so the compile sees the finish's values, not
  // only the first draw.
  useLayoutEffect(() => {
    if (!material || !values) return
    writeFinish(material, uniforms, values)
    material.envMapIntensity = rig?.environmentIntensity() ?? 1
    invalidate()
  })

  useLayoutEffect(() => {
    if (!material || !frames) return
    return frames.subscribe((frame) => {
      const current = valuesRef.current
      if (!current) return
      writeFinish(material, uniforms, current)
      if (rig) {
        material.envMapIntensity = rig.environmentIntensity()
        rig.place(frame, uniforms.key)
      }
    })
  }, [material, frames, uniforms, rig, valuesRef])

  return { material, failed }
}

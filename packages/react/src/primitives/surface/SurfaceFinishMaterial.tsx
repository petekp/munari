// Surface finish material — the material a Surface.Mesh wears when its Root
// has a `finish` and the mesh names no material of its own.
//
// The law: a finish's values are written before every draw, so changing an
// amount, a color or the light is a uniform write that redraws on the next
// frame. Only a change of layers (finishUniforms.ts FinishLayers, which
// include the side and the environment kind), of the canvas key's kind or
// of the mesh's `transparent`, builds a new material, and a material's
// pipeline never changes after it is made. So one finish change is one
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

import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { texture as textureNode, uv } from 'three/tsl'

import { surfaceRadiusMask } from '../../lib/surfaceRadius'
import { useLatest } from '../useLatest'
import { useFinishLayerCode, type FinishLayerCode } from './finishLayerCode'
import { useFinishRigState, type FinishRig } from './finishRig'
import { createEdgeFade, writeEdgeLight } from './finishEdgeFade'
import { cardOutline, createFinishMaterial, type FinishShadingInputs } from './finishNodes'
import { createFinishUniforms, finishLayersOf, sameFinishLayers, writeFinish, type FinishLayers, type FinishUniforms } from './finishUniforms'
import type { FinishPhysicalMaterial } from './finishLightingModel'
import type { SurfaceMaterialValue } from './surfaceContext'
import { resolveFinish, type FinishValues, type SurfaceFinish } from './surfaceFinish'
import { markReadsBackdrop } from './surfaceBackdropReaders'
import type { useSurfaceCompiled } from './surfaceCompiled'
import type { createSurfaceFrameChannel, SurfaceRenderFrame } from './surfaceFrame'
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
  /** useSurfaceCompiled, for a mesh the finish draws beside the content. */
  readonly useCompiled: typeof useSurfaceCompiled
}

interface ShownLayers {
  readonly layers: FinishLayers
  readonly code: FinishLayerCode
}

const sideOf = (layers: FinishLayers) => (layers.side === 'double' ? THREE.DoubleSide : THREE.FrontSide)

/**
 * The environment `shown` reflects, and whether the rig has yet to bake it.
 * A material is built only with its environment, so one built while the rig
 * loads, after a lighting change or after a rebake waits, held, for the bake.
 */
interface ShownEnvironment {
  readonly environment: THREE.Texture | null
  readonly pending: boolean
}

function shownEnvironment(rig: FinishRig | null, shown: ShownLayers | null): ShownEnvironment {
  if (!rig || !shown) return { environment: null, pending: false }
  return { environment: rig.environment(shown.layers.environment), pending: !rig.ready(shown.layers.environment) }
}

/** The finish material, null until it can draw; `failed` once code it needs could not load. */
export interface FinishMaterialState {
  readonly material: FinishPhysicalMaterial | null
  readonly failed: boolean
  /** What the finish draws outside the content's box, to mount inside its mesh. */
  readonly beside: ReactNode
}

/** The edge light of the finish that draws `drawn`: its writes before each draw, its hold on a landing and its outer glow. */
function useEdgeLight(sources: FinishSources, uniforms: FinishUniforms, drawn: ShownLayers | null) {
  const { slot, frames, rig, invalidate, useCompiled } = sources
  const { size, holdLanding } = slot
  const [fade] = useState(createEdgeFade)
  const lit = drawn?.layers.edgeLight === true
  useLayoutEffect(() => (lit ? holdLanding(() => fade.holdsLanding(performance.now())) : undefined), [lit, holdLanding, fade])
  const lightEdge = useCallback((values: FinishValues, frame: SurfaceRenderFrame, placed: boolean) => {
    if (!values.edgeLight) return
    const key = rig && placed ? { position: uniforms.key.position.value, ...rig.keyLight() } : null
    writeEdgeLight(uniforms.edgeLight, values.edgeLight, fade.step(frame), frame, size.value, key)
    // A microtask, because a demand canvas counts this frame off after its draw.
    if (fade.moving()) queueMicrotask(invalidate)
  }, [rig, uniforms, fade, size, invalidate])
  const EdgeGlow = lit && slot.flat && frames ? drawn.code.edgeLight?.EdgeGlow : undefined
  const beside: ReactNode = EdgeGlow ? <EdgeGlow slot={slot} edgeLight={uniforms.edgeLight} outlineOf={cardOutline} useCompiled={useCompiled} /> : null
  return { lightEdge, beside }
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
  const { ready, keyKind } = useFinishRigState(rig, values?.environment ?? 'even')
  // The material changes layers once their code and the rig are ready;
  // until then the one it has keeps drawing, with the new values written
  // into it.
  const [previous, setShown] = useState<ShownLayers | null>(null)
  const layersHeld = previous !== null && nextLayers !== null && sameFinishLayers(previous.layers, nextLayers)
  let shown = previous
  if (nextLayers === null) shown = null
  else if (!layersHeld && ready && nextCode !== null && nextCode !== 'unavailable') shown = { layers: nextLayers, code: nextCode }
  if (shown !== previous) setShown(shown)
  const layersPending = nextLayers !== null && shown === null
  const failed = layersPending && nextCode === 'unavailable'
  const { environment, pending: environmentPending } = shownEnvironment(rig, shown)
  const { normal, bodyColor } = inputs
  const material = useMemo(() => {
    if (!shown || loading || environmentPending) return null
    const built = createFinishMaterial(
      { capture: captureNode, size: slot.size, radii: slot.radii, cornerMask: surfaceRadiusMask(uv(), slot.size, slot.radii).max(slot.carried.mul(captureNode.sample(uv()).a)), uniforms, normal, bodyColor },
      shown.layers,
      shown.code,
    )
    if (rig) built.lightsNode = rig.lightsNode(keyKind)
    built.envMap = environment
    built.side = sideOf(shown.layers)
    // finishBlends (surfaceFinish.ts), read from the layers this material builds.
    const blends = slot.transparent || shown.layers.transmission
    built.transparent = blends
    built.depthWrite = !blends
    if (shown.layers.transmission) markReadsBackdrop(built)
    return built
  }, [captureNode, slot.size, slot.radii, slot.carried, slot.transparent, uniforms, shown, normal, bodyColor, rig, keyKind, loading, environment, environmentPending])
  useLayoutEffect(() => () => material?.dispose(), [material])

  const holds = (values !== null && (loading || environmentPending)) || layersPending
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

  const { lightEdge, beside } = useEdgeLight(sources, uniforms, material ? shown : null)
  useEffect(() => {
    if (!material || !frames) return
    return frames.subscribe((frame) => {
      const current = valuesRef.current
      if (!current) return
      writeFinish(material, uniforms, current)
      const placed = rig?.place(frame, uniforms.key) ?? false
      if (rig) material.envMapIntensity = rig.environmentIntensity()
      lightEdge(current, frame, placed)
    })
  }, [material, frames, uniforms, rig, valuesRef, lightEdge])

  return { material, failed, beside }
}

// Surface edge light — the key light's image along a Surface's rounded
// outline, in the three.js scene: a bright line on it, a glow just inside it
// and a glow on what is behind it.
//
// The law: the light is two draws beside the content's own, so it is the same over the
// page's look, a finish and a developer's own material, and the face under it
// keeps its shade. The outer glow draws before every card of its card's
// render order, so it lights the ground and never a neighbour's face, where
// it would cost the text contrast. It stops at the face of a neighbour that is
// still on the page too, which the canvas lies above (pageCardCuts.ts). The
// line and the inner glow draw over the content, on its geometry.
//
// Ownership: surfaceEffectLoader.tsx loads this module on demand and hands it
// what the canvas's eager code owns; BesideMesh.tsx places the two draws;
// edgeLightMaterials.ts owns the shaders;
// edgeLightLaw.ts the fade; keyLightPlacement.ts where the key stands.

import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'

import { isDevelopmentRuntime } from '../../lib/developmentRuntime'
import { hexToLinearRgb } from '../../lib/linearColor'
import { useLatest } from '../useLatest'
import { BesideMesh, type BesidePass } from './BesideMesh'
import { createEdgeFade, edgeLightValues, type SurfaceEdgeLight } from './edgeLightLaw'
import { createEdgeLightUniforms, createFaceMaterial, createGlowMaterial } from './edgeLightMaterials'
import { keyOf, placeKeyLight } from './keyLightPlacement'
import type { EffectSources } from './surfaceEffect'
import type { SurfaceRenderFrame } from './surfaceFrame'
import { attachSurfaceLight, isSurfaceLight, KEY_COLOR, type KeyLight, type SurfaceLight } from './surfaceLight'

type EdgeLightProps = EffectSources & {
  readonly edgeLight: SurfaceEdgeLight
  readonly canvasKey: SurfaceLight | KeyLight
}

export function renderEffect({ canvasKey, ...sources }: EffectSources, edgeLight: SurfaceEdgeLight): ReactNode {
  return canvasKey ? <EdgeLight {...sources} canvasKey={canvasKey} edgeLight={edgeLight} /> : null
}

let warnedUnlitCamera = false
function warnUnlitCamera(): void {
  if (warnedUnlitCamera || !isDevelopmentRuntime()) return
  warnedUnlitCamera = true
  console.warn('[munari] edgeLight draws nothing under an orthographic camera: the canvas key light needs a perspective camera.')
}

const _light = new THREE.Vector3()

/** The point under the key on the content's box, CSS px from its center, y down. */
function writeKeyOnCard(target: THREE.Vector2, key: THREE.Vector3, mesh: THREE.Mesh, size: THREE.Vector2): void {
  const { geometry } = mesh
  if (!geometry.boundingBox) geometry.computeBoundingBox()
  const box = geometry.boundingBox
  if (!box) return
  mesh.worldToLocal(_light.copy(key))
  const width = Math.max(box.max.x - box.min.x, 1e-6)
  const height = Math.max(box.max.y - box.min.y, 1e-6)
  target.set(
    ((_light.x - (box.min.x + box.max.x) / 2) / width) * size.x,
    (((box.min.y + box.max.y) / 2 - _light.y) / height) * size.y,
  )
}

/** The edge light of the `Surface.Mesh` this mounts in. */
function EdgeLight(sources: EdgeLightProps) {
  const { canvasKey, place, slot, capture, body, custom, flat, drawsColor, holdDraw, frontMesh, holdLanding, frames, landing, host, invalidate, redraw, release, useCompiled } = sources
  const { size, radii } = slot
  const reversedDepth = useThree(({ gl }) => 'reversedDepthBuffer' in gl && gl.reversedDepthBuffer === true)
  const [uniforms] = useState(createEdgeLightUniforms)
  const [fade] = useState(createEdgeFade)
  const [firstCapture] = useState(capture)
  const face = useMemo(() => createFaceMaterial(firstCapture, size, radii, uniforms, reversedDepth), [firstCapture, size, radii, uniforms, reversedDepth])
  const glow = useMemo(
    () => (flat ? createGlowMaterial(size, radii, uniforms, reversedDepth, { landing, host, redraw, release }) : null),
    [flat, size, radii, uniforms, reversedDepth, landing, host, redraw, release],
  )
  useEffect(() => () => face.material.dispose(), [face])
  useEffect(() => () => {
    glow?.material.dispose()
    glow?.pageCuts.dispose()
  }, [glow])
  useLayoutEffect(() => face.show(capture), [face, capture])
  useLayoutEffect(() => void face.body.value.set(body ?? '#000000'), [face, body])

  const [faceCompiled, setFaceCompiled] = useState(false)
  const [glowCompiled, setGlowCompiled] = useState(false)
  const compiled = faceCompiled && (glow === null || glowCompiled)

  // ── before each draw ──
  useLayoutEffect(() => (isSurfaceLight(canvasKey) ? attachSurfaceLight(canvasKey, invalidate) : undefined), [canvasKey, invalidate])
  useLayoutEffect(() => holdLanding(() => fade.holdsLanding(performance.now())), [holdLanding, fade])
  const edgeLight = useLatest(sources.edgeLight)
  const writeFrame = useLatest((frame: SurfaceRenderFrame) => {
    // SAFETY: three's own brand, checked before a perspective-only field is read.
    const camera = frame.camera as THREE.PerspectiveCamera
    if (!camera.isPerspectiveCamera) warnUnlitCamera()
    const key = keyOf(canvasKey)
    const placed = camera.isPerspectiveCamera ? placeKeyLight(frame, camera, key) : null
    // Without a placed key or built pipelines nothing shows, so the fade waits and no landing waits for it.
    const lightMayDraw = frame.canvasMayDraw && placed !== null && compiled
    const share = fade.step({ ...frame, canvasMayDraw: lightMayDraw })
    const values = edgeLightValues(edgeLight.current, share)
    uniforms.line.value = values.line
    uniforms.outerGlow.value = values.outerGlow
    if (values.outerGlow <= 0) glow?.pageCuts.rest()
    uniforms.innerGlow.value = values.innerGlow
    uniforms.highlightLength.value = values.highlightLength
    uniforms.power.value = key.brightness ?? 1
    uniforms.color.value.setRGB(...hexToLinearRgb(edgeLight.current.color ?? key.color ?? KEY_COLOR))
    if (placed) writeKeyOnCard(uniforms.light.value, placed.position, frame.mesh, size.value)
    // A microtask, because a demand canvas counts this frame off after its draw.
    if (fade.moving()) queueMicrotask(invalidate)
  })
  useLayoutEffect(() => frames.subscribe((frame) => writeFrame.current(frame)), [frames, writeFrame])

  // New values, and pipelines just built, draw a frame under them.
  useEffect(() => invalidate(), [invalidate, sources.edgeLight, canvasKey, compiled])

  const canvasCamera = useThree((state) => state.camera)
  const cutGlow = ({ mesh, content, renderer, camera }: BesidePass) => {
    if (!glow || !(content instanceof THREE.Mesh)) return
    const isOn = glow.shown.value > 0 && uniforms.outerGlow.value > 0
    if (isOn && camera === canvasCamera) glow.pageCuts.update({ renderer, camera, glow: mesh, content, size: size.value })
    else glow.pageCuts.clear()
  }

  const beside = { place, custom, drawsColor, holdDraw, frontMesh, useCompiled }
  return (
    <>
      {glow && <BesideMesh {...beside} draw={glow} onCompiled={setGlowCompiled} beforeDraw={cutGlow} />}
      <BesideMesh {...beside} draw={face} onCompiled={setFaceCompiled} />
    </>
  )
}

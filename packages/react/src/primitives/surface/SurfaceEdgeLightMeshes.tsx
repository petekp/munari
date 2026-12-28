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
// Ownership: edgeLightLoader.tsx loads this module on demand and hands it
// what the canvas's eager code owns; edgeLightMaterials.ts owns the shaders;
// edgeLightLaw.ts the fade; keyLightPlacement.ts where the key stands.

import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { libraryFrame } from '../libraryFrame'
import * as THREE from 'three'
import type { MeshBasicNodeMaterial } from 'three/webgpu'

import { isDevelopmentRuntime } from '../../lib/developmentRuntime'
import { hexToLinearRgb } from '../../lib/linearColor'
import { useLatest } from '../useLatest'
import { createEdgeFade, edgeLightValues, type SurfaceEdgeLight } from './edgeLightLaw'
import { createEdgeLightUniforms, createFaceMaterial, createGlowMaterial } from './edgeLightMaterials'
import type { PageCutSources } from './edgeLightPageCuts'
import { keyOf, placeKeyLight } from './keyLightPlacement'
import type { SurfaceMaterialValue } from './surfaceContext'
import type { useSurfaceCompiled } from './surfaceCompiled'
import type { createSurfaceFrameChannel, SurfaceRenderFrame } from './surfaceFrame'
import { attachSurfaceLight, isSurfaceLight, KEY_COLOR, type KeyLight, type SurfaceLight } from './surfaceLight'

// ── the meshes ─────────────────────────────────────────────────────────

export interface EdgeLightSources extends PageCutSources {
  readonly edgeLight: SurfaceEdgeLight
  /** The canvas's key light. */
  readonly canvasKey: SurfaceLight | KeyLight
  readonly slot: Pick<SurfaceMaterialValue, 'radii' | 'size' | 'holdDraw'>
  readonly capture: THREE.Texture
  /** The color the content's material draws where the capture is clear, sRGB hex; null when the capture draws all of it. */
  readonly body: string | null
  /** The content draws a material of the developer's, which can move its vertices. */
  readonly custom: boolean
  /** The content is the flat plane `Surface.Mesh` builds. */
  readonly flat: boolean
  /** Whether the content's draw in the canvas draw now running writes color. */
  readonly drawsColor: () => boolean
  readonly holdLanding: (busy: () => boolean) => () => void
  /** Asks the canvas for a frame. */
  readonly invalidate: () => void
  readonly frames: ReturnType<typeof createSurfaceFrameChannel>
  readonly useCompiled: typeof useSurfaceCompiled
}

const noRays: THREE.Object3D['raycast'] = () => {}

function firstMaterial(object: THREE.Object3D | null | undefined): THREE.Material | null {
  if (!(object instanceof THREE.Mesh)) return null
  const material: unknown = Array.isArray(object.material) ? object.material[0] : object.material
  return material instanceof THREE.Material ? material : null
}

function contentStrength(content: THREE.Object3D | null, drawsColor: () => boolean): number {
  const material = firstMaterial(content)
  return material?.visible && material.colorWrite && drawsColor() ? material.opacity : 0
}

/** A material that moves its vertices, which the line follows and the outer glow cannot. */
function movedPosition(material: THREE.Material | null): MeshBasicNodeMaterial['positionNode'] {
  // SAFETY: only a node material carries positionNode, and three gives it this type on every one.
  return material && 'positionNode' in material ? (material.positionNode as MeshBasicNodeMaterial['positionNode']) : null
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
export function EdgeLight(sources: EdgeLightSources) {
  const { canvasKey, slot, capture, body, custom, flat, drawsColor, holdLanding, frames, landing, host, invalidate, redraw, release, useCompiled } = sources
  const { size, radii, holdDraw } = slot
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

  // ── the two draws, built ──
  const [faceMesh, setFaceMesh] = useState<THREE.Mesh | null>(null)
  const [glowMesh, setGlowMesh] = useState<THREE.Mesh | null>(null)
  const faceCompiled = useCompiled(faceMesh)
  const glowCompiled = useCompiled(glowMesh)
  const compiled = faceCompiled && (glow === null || glowCompiled)
  useLayoutEffect(() => (compiled ? undefined : holdDraw()), [compiled, holdDraw])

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
  const cutGlow = useLatest((glowMesh: THREE.Mesh, content: THREE.Object3D | null, renderer: THREE.WebGLRenderer, camera: THREE.Camera) => {
    if (!glow || !(content instanceof THREE.Mesh)) return
    const isOn = glow.shown.value > 0 && uniforms.outerGlow.value > 0
    if (isOn && camera === canvasCamera) glow.pageCuts.update({ renderer, camera, glow: glowMesh, content, size: size.value })
    else glow.pageCuts.clear()
  })

  // ── the two draws, placed ──
  // Not a Group: three sorts by the nearest Group's render order first, and
  // the glow has to sort against the cards.
  const [anchor, setAnchor] = useState<THREE.Object3D | null>(null)
  useLayoutEffect(() => {
    if (!anchor) return
    const content = anchor.parent
    const release = [glow, face].map((drawn) => {
      if (!drawn) return () => {}
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), drawn.material)
      const { geometry } = mesh
      mesh.raycast = noRays
      mesh.visible = false
      // The glow reaches past the bounds three culls by, and shows while its card is out of view.
      mesh.frustumCulled = drawn === face
      mesh.onBeforeRender = (renderer, _scene, camera) => {
        drawn.shown.value = contentStrength(content, drawsColor)
        if (drawn === glow) cutGlow.current(mesh, content, renderer, camera)
      }
      anchor.add(mesh)
      if (drawn === face) setFaceMesh(mesh)
      else setGlowMesh(mesh)
      return () => {
        anchor.remove(mesh)
        geometry.dispose()
      }
    })
    return () => release.forEach((undo) => undo())
  }, [anchor, face, glow, drawsColor, cutGlow])

  const follow = () => {
    const content = anchor?.parent
    const material = firstMaterial(content)
    if (!(content instanceof THREE.Mesh) || !material || !faceMesh) return
    const moved = custom ? movedPosition(material) : null
    if (face.material.positionNode !== moved) {
      face.material.positionNode = moved
      face.material.needsUpdate = true
    }
    faceMesh.geometry = content.geometry
    faceMesh.visible = faceCompiled && material.visible
    faceMesh.renderOrder = content.renderOrder
    if (glowMesh) {
      glowMesh.visible = glowCompiled && material.visible && moved === null
      // Under every card of this order and over a ground one whole order below.
      glowMesh.renderOrder = content.renderOrder - 0.5
      // Three draws every opaque object before the first transparent one, whatever their orders.
      if (glow) glow.material.transparent = material.transparent
    }
    for (const mesh of [faceMesh, glowMesh]) {
      const own = firstMaterial(mesh)
      if (!mesh || !own) continue
      mesh.layers.mask = content.layers.mask
      own.side = material.side
      own.depthTest = material.depthTest
      own.depthFunc = material.depthFunc
      own.stencilWrite = material.stencilWrite
      own.stencilFunc = material.stencilFunc
      own.stencilRef = material.stencilRef
      own.stencilFuncMask = material.stencilFuncMask
      own.stencilWriteMask = 0
    }
  }
  useLayoutEffect(follow)
  useFrame(libraryFrame(follow))
  return <object3D ref={setAnchor} />
}

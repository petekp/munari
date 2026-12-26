// Surface edge light — the key light's image along a Surface's rounded
// outline, in the three.js scene: a bright line on it, a glow just inside it
// and a glow on what is behind it.
//
// The law: every point is lit as the nearest point of the outline is, so the
// light turns a corner with the outline. Round a corner the answer mixes the
// two sides that meet there, each with its own fixed direction, by the
// squares of the outward direction, which sum to 1 and turn smoothly along
// the arc. Lit by the arc's own direction instead, one point of it faces the
// light and draws a ray. Lit by its own position, a point outside the corner
// falls out of both sides' light, and four cards that meet show a dark cross.
//
// The light is two draws beside the content's own, so it is the same over the
// page's look, a finish and a developer's own material, and the face under it
// keeps its shade. The outer glow draws before every card of its card's
// render order, so it lights the ground and never a neighbour's face, where
// it would cost the text contrast. The line and the inner glow draw over the
// content, on its geometry.
//
// Both blend encoded color as a screen: they brighten what the canvas holds,
// and their alpha is their brightest channel, so over an empty canvas they
// stay valid premultiplied color on the page. Light adds in linear light,
// which no blend of encoded color does, so the line screens by the share that
// takes the captured color to where the linear sum would. A material that
// draws another color under it gets the same share.
//
// Ownership: edgeLightLoader.tsx loads this module on demand and hands it
// what the canvas's eager code owns; `@munari/core` owns the look, which the
// /gpu shaders (packages/cli/src/edgeLight/) read too; edgeLightLaw.ts the
// fade; cardOutline.ts the outline; keyLightPlacement.ts where the key stands.

import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { MeshBasicNodeMaterial, type Node, type UniformNode } from 'three/webgpu'
import { Discard, dot, exp, float, Fn, fract, max, min, positionLocal, screenCoordinate, select, sign, smoothstep, texture as textureNode, uniform, uv, vec2, vec3, vec4 } from 'three/tsl'

import { EDGE_LOOK } from '@munari/core'
import { isDevelopmentRuntime } from '../../lib/developmentRuntime'
import { decodeSurfaceColor, encodedOutput, encodeSurfaceColor } from '../../lib/surfaceOutput'
import { surfaceRadiusMask } from '../../lib/surfaceRadius'
import { useLatest } from '../useLatest'
import { cardOutline } from './cardOutline'
import { createEdgeFade, edgeLightValues, type SurfaceEdgeLight } from './edgeLightLaw'
import { keyOf, placeKeyLight } from './keyLightPlacement'
import type { SurfaceMaterialValue } from './surfaceContext'
import type { useSurfaceCompiled } from './surfaceCompiled'
import type { createSurfaceFrameChannel, SurfaceRenderFrame } from './surfaceFrame'
import { attachSurfaceLight, isSurfaceLight, KEY_COLOR, type KeyLight, type SurfaceLight } from './surfaceLight'

// One 8-bit level: what a dither has to spread to hide a slow glow's bands.
const LEVEL = 1 / 255

// ── the light ──────────────────────────────────────────────────────────

function createUniforms() {
  return {
    /** The key over the card, CSS px from its center, y down. */
    light: uniform(new THREE.Vector2()),
    /** The key's `brightness`. */
    power: uniform(0),
    /** Linear light. */
    color: uniform(new THREE.Color(0, 0, 0)),
    line: uniform(0),
    outerGlow: uniform(0),
    innerGlow: uniform(0),
    highlightLength: uniform(1),
  }
}
type EdgeLightUniforms = ReturnType<typeof createUniforms>

function edgeShine(at: Node<'vec2'>, half: Node<'vec2'>, radii: Node<'vec4'>, key: EdgeLightUniforms) {
  const drawn = cardOutline(at, half, radii, float(0))
  /** The outline with no corner sharper than the mix's. */
  const soft = cardOutline(at, half, radii, min(float(EDGE_LOOK.leastMixRadius), min(half.x, half.y)))
  const toOutline = select(drawn.distance.lessThan(0), soft.outward.mul(soft.distance), drawn.outward.mul(drawn.distance))
  const toward = key.light.sub(at.sub(toOutline)).toVar()
  const image = (along: Node<'float'>, across: Node<'float'>, facing: Node<'float'>) => {
    const a = along.div(max(key.highlightLength.mul(0.5), float(1)))
    const b = across.div(EDGE_LOOK.highlightReach)
    return exp(a.mul(a).negate()).div(b.mul(b).add(1)).mul(facing.mul(0.3).add(0.7))
  }
  const upright = image(toward.y, toward.x, sign(soft.outward.x).mul(EDGE_LOOK.leanX)).mul(soft.outward.x.mul(soft.outward.x))
  const level = image(toward.x, toward.y, sign(soft.outward.y).mul(EDGE_LOOK.leanY)).mul(soft.outward.y.mul(soft.outward.y))
  const direct = key.light.sub(at)
  const wash = float(1).div(direct.dot(direct).div(EDGE_LOOK.washReach * EDGE_LOOK.washReach).add(1))
  return {
    distance: drawn.distance,
    softDistance: soft.distance,
    /** The key's own image in the edge. */
    highlight: upright.add(level).mul(key.power).toVar(),
    /** The key's soft fall over the whole edge. */
    wash: wash.mul(key.power),
  }
}

/** The line and the inner glow, linear light. */
function lightOnFace(at: Node<'vec2'>, half: Node<'vec2'>, radii: Node<'vec4'>, key: EdgeLightUniforms): Node<'vec3'> {
  const { distance, softDistance, highlight, wash } = edgeShine(at, half, radii, key)
  const onLine = float(1).sub(smoothstep(EDGE_LOOK.lineSolid, EDGE_LOOK.lineFaded, distance.add(EDGE_LOOK.lineInset).abs()))
  const line = onLine.mul(wash.mul(EDGE_LOOK.lineWash).add(highlight.mul(EDGE_LOOK.lineHighlight)).add(key.power.mul(EDGE_LOOK.lineFloor))).mul(key.line)
  const inside = exp(softDistance.min(0).div(EDGE_LOOK.innerFall)).mul(smoothstep(-EDGE_LOOK.leastMixRadius, -EDGE_LOOK.innerFall, softDistance))
  return key.color.mul(line.add(inside.mul(highlight).mul(EDGE_LOOK.innerStrength).mul(key.innerGlow)))
}

// ── the two materials ──────────────────────────────────────────────────

interface EdgeMaterial {
  readonly material: MeshBasicNodeMaterial
  /** The content's opacity in a pass it draws color in, 0 in any other. */
  readonly shown: UniformNode<'float', number>
}

/** `depthSide` is 1 to stand toward the camera from the coplanar content and -1 to stand behind it. */
function screenMaterial(depthSide: 1 | -1, reversedDepth: boolean): MeshBasicNodeMaterial {
  // A reversed depth buffer, where nearer is larger, needs the opposite sign
  // (surfacePadMaterial.ts).
  const offset = reversedDepth ? depthSide : -depthSide
  const material = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcColorFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    polygonOffset: true,
    polygonOffsetFactor: offset,
    polygonOffsetUnits: offset,
  })
  // An override pass's material would draw the whole plane as solid geometry.
  material.allowOverride = false
  return material
}

function createGlowMaterial(size: Node<'vec2'>, radii: Node<'vec4'>, key: EdgeLightUniforms, reversedDepth: boolean): EdgeMaterial {
  const shown = uniform(0)
  const material = screenMaterial(-1, reversedDepth)
  const grown = size.add(EDGE_LOOK.outerReach * 2)
  material.positionNode = vec3(positionLocal.xy.mul(grown.div(size)), positionLocal.z)
  const plane = uv().sub(0.5).mul(grown)
  const at = vec2(plane.x, plane.y.negate())
  material.outputNode = Fn(() => {
    const { distance, highlight } = edgeShine(at, size.mul(0.5), radii, key)
    const away = max(distance, float(0))
    const falloff = exp(away.div(-EDGE_LOOK.outerNearFall)).mul(EDGE_LOOK.outerNear).add(exp(away.div(-EDGE_LOOK.outerFarFall)).mul(EDGE_LOOK.outerFar))
    const ends = float(1).sub(smoothstep(EDGE_LOOK.outerFadeFrom, EDGE_LOOK.outerReach, away)).mul(smoothstep(-1.5, -0.5, distance))
    const light = key.color.mul(highlight.mul(highlight).mul(falloff).mul(ends).mul(key.outerGlow).mul(shown)).saturate()
    const encoded = encodeSurfaceColor(vec4(light, 1)).rgb
    const brightest = max(encoded.r, max(encoded.g, encoded.b)).toVar()
    Discard(brightest.lessThan(LEVEL / 4))
    const pixel = screenCoordinate.xy.floor()
    const noise = fract(fract(dot(pixel, vec2(0.06711056, 0.00583715))).mul(52.9829189))
    const dither = noise.sub(0.5).mul(LEVEL).mul(smoothstep(0, LEVEL * 2, brightest))
    const alpha = brightest.add(dither).clamp(0, 1)
    return encodedOutput(vec4(encoded.mul(alpha.div(brightest)), alpha))
  })()
  return { material, shown }
}

interface FaceMaterial extends EdgeMaterial {
  /** Sample `capture`, which a resize replaces. */
  show(capture: THREE.Texture): void
  /** The color the content draws where the capture is clear. */
  readonly body: UniformNode<'color', THREE.Color>
}

function createFaceMaterial(capture: THREE.Texture, size: Node<'vec2'>, radii: Node<'vec4'>, key: EdgeLightUniforms, reversedDepth: boolean): FaceMaterial {
  const shown = uniform(0)
  const body = uniform(new THREE.Color(0, 0, 0))
  const map = textureNode(capture)
  const material = screenMaterial(1, reversedDepth)
  const box = uv()
  const at = vec2(box.x.sub(0.5), float(0.5).sub(box.y)).mul(size)
  material.outputNode = Fn(() => {
    // Before the discard, which would leave the mask's derivatives undefined.
    const mask = surfaceRadiusMask(box, size, radii).toVar()
    // SAFETY: a texture sample is a vec4; three's types return a bare Node.
    const sample = (map.sample(box) as Node<'vec4'>).toVar()
    const light = lightOnFace(at, size.mul(0.5), radii, key).toVar()
    const under = sample.rgb.add(encodeSurfaceColor(vec4(body, 1)).rgb.mul(sample.a.oneMinus())).min(1).toVar()
    const lit = encodeSurfaceColor(vec4(decodeSurfaceColor(vec4(under, 1)).rgb.add(light).min(1), 1)).rgb
    const share = lit.sub(under).div(under.oneMinus().max(LEVEL)).clamp(0, 1).mul(mask).mul(shown).toVar()
    const brightest = max(share.r, max(share.g, share.b)).toVar()
    Discard(brightest.lessThan(LEVEL / 4))
    return encodedOutput(vec4(share, brightest))
  })()
  return { material, shown, body, show(next) { map.value = next } }
}

// ── the meshes ─────────────────────────────────────────────────────────

export interface EdgeLightSources {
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
  readonly frames: ReturnType<typeof createSurfaceFrameChannel>
  readonly invalidate: () => void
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
  const { canvasKey, slot, capture, body, custom, flat, drawsColor, holdLanding, frames, invalidate, useCompiled } = sources
  const { size, radii, holdDraw } = slot
  const reversedDepth = useThree(({ gl }) => 'reversedDepthBuffer' in gl && gl.reversedDepthBuffer === true)
  const [uniforms] = useState(createUniforms)
  const [fade] = useState(createEdgeFade)
  const [firstCapture] = useState(capture)
  const face = useMemo(() => createFaceMaterial(firstCapture, size, radii, uniforms, reversedDepth), [firstCapture, size, radii, uniforms, reversedDepth])
  const glow = useMemo(() => (flat ? createGlowMaterial(size, radii, uniforms, reversedDepth) : null), [flat, size, radii, uniforms, reversedDepth])
  useEffect(() => () => face.material.dispose(), [face])
  useEffect(() => () => glow?.material.dispose(), [glow])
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
    uniforms.innerGlow.value = values.innerGlow
    uniforms.highlightLength.value = values.highlightLength
    uniforms.power.value = key.brightness ?? 1
    uniforms.color.value.set(edgeLight.current.color ?? KEY_COLOR)
    if (placed) writeKeyOnCard(uniforms.light.value, placed.position, frame.mesh, size.value)
    // A microtask, because a demand canvas counts this frame off after its draw.
    if (fade.moving()) queueMicrotask(invalidate)
  })
  useLayoutEffect(() => frames.subscribe((frame) => writeFrame.current(frame)), [frames, writeFrame])

  // New values, and pipelines just built, draw a frame under them.
  useEffect(() => invalidate(), [invalidate, sources.edgeLight, canvasKey, compiled])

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
      mesh.onBeforeRender = () => { drawn.shown.value = contentStrength(content, drawsColor) }
      anchor.add(mesh)
      if (drawn === face) setFaceMesh(mesh)
      else setGlowMesh(mesh)
      return () => {
        anchor.remove(mesh)
        geometry.dispose()
      }
    })
    return () => release.forEach((undo) => undo())
  }, [anchor, face, glow, drawsColor])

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
  useFrame(follow)
  return <object3D ref={setAnchor} />
}

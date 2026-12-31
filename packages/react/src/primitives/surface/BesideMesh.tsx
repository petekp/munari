// Beside mesh — one draw of an effect, placed against the content's own draw.
//
// The law: an effect draws beside the content and never in its material, so the
// face under it keeps its shade. A draw `onCard` uses the content's geometry
// and its material's vertex stage, so it bends with them. Any other draws on a
// flat plane, which a material that moves its vertices leaves nowhere to stand.
// It takes the content's side, depth and stencil tests, and its opacity in the
// pass now running.
//
// Ownership: each effect's module builds the materials; this module places
// them, keeps the presenter's first draw until their pipelines are built, and
// frees the plane.

import { useLayoutEffect, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { MeshBasicNodeMaterial, type UniformNode } from 'three/webgpu'

import { libraryFrame } from '../libraryFrame'
import { useLatest } from '../useLatest'
import type { EffectSources } from './surfaceEffect'

export interface BesideDraw {
  readonly material: MeshBasicNodeMaterial
  /** The content's opacity in a pass it draws color in, 0 in any other. */
  readonly shown: UniformNode<'float', number>
  /** `'behind'` draws under every card of the content's render order. */
  readonly stage: 'behind' | 'front'
  /** It draws the content's own geometry, not a plane that reaches past it. */
  readonly onCard: boolean
}

export interface BesidePass {
  readonly mesh: THREE.Mesh
  readonly content: THREE.Object3D | null
  readonly renderer: THREE.WebGLRenderer
  readonly camera: THREE.Camera
}

interface BesideMeshProps extends Pick<EffectSources, 'place' | 'custom' | 'drawsColor' | 'holdDraw' | 'frontMesh' | 'useCompiled'> {
  readonly draw: BesideDraw
  /** Told when the pipelines are built, and when a new draw's are not yet. */
  readonly onCompiled: (compiled: boolean) => void
  /** Runs before each draw, after `shown` is set. */
  readonly beforeDraw?: (pass: BesidePass) => void
  /** Told each frame whether a plane past the content has a place to stand, which a material that moves its vertices takes away. */
  readonly onFollow?: (canStand: boolean) => void
}

const noRays: THREE.Object3D['raycast'] = () => {}

/** Under every card of this order, and over a ground one whole order below. */
const BEHIND_ORDER = -0.5
/** Between two effects behind one card. A list never holds the hundreds that would reach the cards. */
const PLACE_STEP = 1e-3

/** `depthSide` is 1 to stand toward the camera from the coplanar content and -1 to stand behind it. */
export function besideMaterial(depthSide: 1 | -1, reversedDepth: boolean, blend: 'over' | 'screen'): MeshBasicNodeMaterial {
  // A reversed depth buffer, where nearer is larger, needs the opposite sign
  // (surfacePadMaterial.ts).
  const offset = reversedDepth ? depthSide : -depthSide
  const material = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: blend === 'screen' ? THREE.OneMinusSrcColorFactor : THREE.OneMinusSrcAlphaFactor,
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

function firstMaterial(object: THREE.Object3D | null | undefined): THREE.Material | null {
  if (!(object instanceof THREE.Mesh)) return null
  const material: unknown = Array.isArray(object.material) ? object.material[0] : object.material
  return material instanceof THREE.Material ? material : null
}

function contentStrength(content: THREE.Object3D | null, drawsColor: () => boolean): number {
  const material = firstMaterial(content)
  return material?.visible && material.colorWrite && drawsColor() ? material.opacity : 0
}

/** A material that moves its vertices, which a draw on the card follows and a plane past it cannot. */
function movedPosition(material: THREE.Material | null): MeshBasicNodeMaterial['positionNode'] {
  // SAFETY: only a node material carries positionNode, and three gives it this type on every one.
  return material && 'positionNode' in material ? (material.positionNode as MeshBasicNodeMaterial['positionNode']) : null
}

/** One draw beside the `Surface.Mesh` this mounts in. */
export function BesideMesh({ draw, place, custom, drawsColor, holdDraw, frontMesh, useCompiled, onCompiled, beforeDraw, onFollow }: BesideMeshProps) {
  const { material: own, shown, stage, onCard } = draw
  const [mesh, setMesh] = useState<THREE.Mesh | null>(null)
  // A list in another order gives the effect another mesh. Its pipelines are built, so it draws on without a gap.
  const [builtMaterial, setBuiltMaterial] = useState<THREE.Material | null>(null)
  const compiled = useCompiled(mesh, builtMaterial !== own)
  if (compiled && builtMaterial !== own) setBuiltMaterial(own)
  useLayoutEffect(() => (compiled ? undefined : holdDraw()), [compiled, holdDraw])
  useLayoutEffect(() => onCompiled(compiled), [compiled, onCompiled])

  // Not a Group: three sorts by the nearest Group's render order first, and
  // a draw behind has to sort against the cards.
  const [anchor, setAnchor] = useState<THREE.Object3D | null>(null)
  const latestBeforeDraw = useLatest(beforeDraw)
  const frontPlace = stage === 'front' ? place : null
  useLayoutEffect(() => {
    if (!anchor) return
    const content = anchor.parent
    const plane = new THREE.PlaneGeometry(1, 1)
    const placed = frontPlace === null ? new THREE.Mesh() : frontMesh(frontPlace)
    placed.geometry = plane
    placed.material = own
    placed.raycast = noRays
    placed.visible = false
    // A plane that reaches past the bounds three culls by shows while its card is out of view.
    placed.frustumCulled = onCard
    placed.onBeforeRender = (renderer, _scene, camera) => {
      shown.value = contentStrength(content, drawsColor)
      latestBeforeDraw.current?.({ mesh: placed, content, renderer, camera })
    }
    anchor.add(placed)
    setMesh(placed)
    return () => {
      anchor.remove(placed)
      plane.dispose()
    }
  }, [anchor, own, shown, onCard, drawsColor, latestBeforeDraw, frontPlace, frontMesh])

  const follow = () => {
    const content = anchor?.parent
    const material = firstMaterial(content)
    if (!(content instanceof THREE.Mesh) || !material || !mesh) return
    const moved = custom ? movedPosition(material) : null
    if (onCard) {
      if (own.positionNode !== moved) {
        own.positionNode = moved
        own.needsUpdate = true
      }
      mesh.geometry = content.geometry
    }
    const canStand = onCard || moved === null
    onFollow?.(canStand)
    mesh.visible = compiled && material.visible && canStand
    mesh.renderOrder = content.renderOrder + (stage === 'behind' ? BEHIND_ORDER + place * PLACE_STEP : 0)
    // Three draws every opaque object before the first transparent one, whatever their orders.
    if (stage === 'behind') own.transparent = material.transparent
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
  useLayoutEffect(follow)
  useFrame(libraryFrame(follow))
  return <object3D ref={setAnchor} />
}

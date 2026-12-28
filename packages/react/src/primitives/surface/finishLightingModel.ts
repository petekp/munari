// Finish lighting model — three's physical lighting with the direct lights
// scaled by one uniform, a finish's `lightGain`, and the canvas's reflected
// panel added to the room.
//
// The law: a finish can ask for more or less of the key and rim than the
// studio gives every finish, without a rig of its own. Velvet put most of
// its light in the key, at 3.2 times the studio key, and lights are shared
// by every finish on a canvas, because three's WebGPU renderer reads a
// light's uniforms once per frame: on one shared set every card drew under
// the studio that placed the lights last (measured 2026-11-26, one bench
// card switched from velvet to lacquer changed 85% of the pixels of two
// other cards). The gain multiplies each light's color where three's
// PhysicalLightingModel reads it, in `direct` and `directRectArea`, so it
// is a uniform write and reaches every lobe a light feeds. A gain of 1
// multiplies by exactly 1.
//
// three adds the screen derivative of the vertex normal to both
// roughnesses. At a crease two vertices beside each other face apart, so that
// term dulls the flat faces there: by 0.07 across 10 px cells at a 90 degree
// fold. A finish filters its own relief, so it takes the roughness it asked
// for, with three's floor, while its mesh is bent. The term is 0 on a flat one.
//
// three scales both tangents by the longer one, so on a card that is not square
// the other stays short: 0.71 long on a 210 x 150 card. A brushed highlight then
// came out wider than it should, and it changed shape when the grain turned. A
// finish builds its anisotropy from tangents of unit length, and turns them by
// its rotation and then its grain.
//
// The panel joins the light three gathered from the baked room, before three
// reflects it, so Fresnel, a metal's tint and a film treat both alike. A
// canvas without a panel adds no node.
//
// Ownership: this module owns the subclass and its uniform. finishNodes
// scales the key's own sheen and scatter by the same uniform.

import { MeshPhysicalNodeMaterial, PhysicalLightingModel, type Node, type NodeBuilder, type UniformNode } from 'three/webgpu'
import {
  alphaT,
  anisotropy,
  anisotropyB,
  anisotropyT,
  bentNormalView,
  bitangentView,
  clearcoatNormalView,
  clearcoatRoughness,
  cross,
  dot,
  float,
  length,
  materialClearcoatRoughness,
  materialRoughness,
  max,
  normalView,
  roughness,
  select,
  sign,
  tangentView,
  uniform,
  vec2,
} from 'three/tsl'

import type { FinishPanel } from './finishPanel'

type DirectInput = Parameters<PhysicalLightingModel['direct']>[0]
type DirectRectAreaInput = Parameters<PhysicalLightingModel['directRectArea']>[0]

function gained(lightColor: Node, gain: Node<'float'>): Node<'vec3'> {
  // SAFETY: three's light nodes pass lightColor as a vec3 (the light's color
  // times its intensity); its published types leave the node untyped.
  return (lightColor as Node<'vec3'>).mul(gain)
}

class FinishLightingModel extends PhysicalLightingModel {
  readonly #gain: Node<'float'>
  readonly #panel: FinishPanel | null

  constructor(gain: Node<'float'>, panel: FinishPanel | null, material: MeshPhysicalNodeMaterial) {
    super(
      material.useClearcoat,
      material.useSheen,
      material.useIridescence,
      material.useAnisotropy,
      material.useTransmission,
      material.useDispersion,
      material.useRetroreflection,
    )
    this.#gain = gain
    this.#panel = panel
  }

  override direct(input: DirectInput, builder: NodeBuilder): void {
    super.direct({ ...input, lightColor: gained(input.lightColor, this.#gain) }, builder)
  }

  override directRectArea(input: DirectRectAreaInput, builder: NodeBuilder): void {
    super.directRectArea({ ...input, lightColor: gained(input.lightColor, this.#gain) }, builder)
  }

  override indirect(builder: NodeBuilder): void {
    if (this.#panel) {
      // SAFETY: LightingContextNode makes `radiance` a vec3 variable before the
      // lights run; three types the builder's context as unknown.
      const { radiance } = builder.context as { radiance: Node<'vec3'> }
      // SAFETY: a normal is a vec3; three's types leave this one untyped.
      const normal = this.anisotropy ? (bentNormalView as Node<'vec3'>) : normalView
      radiance.addAssign(this.#panel.reflected(normal, roughness))
      // SAFETY: `start` makes this a vec3 variable when the material has a coat.
      const coat = this.clearcoatRadiance as Node<'vec3'> | null
      coat?.addAssign(this.#panel.reflected(clearcoatNormalView, clearcoatRoughness))
    }
    super.indirect(builder)
  }
}

/** three's floor, the base level of a 256 px cube map, and its cap. */
function bounded(own: Node | null, fallback: Node<'float'>): Node<'float'> {
  // SAFETY: three reads both roughness nodes as floats; its published types leave them untyped.
  return ((own as Node<'float'> | null) ?? fallback).max(0.0525).min(1)
}

/** `whenBent` where `bent` is 1, and exactly `whenFlat` where it is 0. */
function either(bent: Node<'float'>, whenBent: Node<'float'>, whenFlat: Node<'float'>): Node<'float'> {
  return whenFlat.mul(float(1).sub(bent)).add(whenBent.mul(bent))
}

/** `tangent` at unit length, or 0 where the uv does not vary. */
function unitLength(tangent: Node): Node<'vec3'> {
  // SAFETY: three builds both tangents as vec3 nodes; its published types leave the bitangent untyped.
  const vector = tangent as Node<'vec3'>
  return vector.div(max(length(vector), float(1e-6)))
}

/** `tangent` turned about the shading normal by `grain`, (cos, sin) clockwise as the card is read. */
function turnedTangent(tangent: Node<'vec3'>, grain: Node<'vec2'>): Node<'vec3'> {
  const untyped: Node = bitangentView
  // SAFETY: three builds it from vec3 nodes, as it does `tangentView`; its published types leave it untyped.
  const bitangent = untyped as Node<'vec3'>
  // -1 where the uv runs mirrored on screen, as on a card's back.
  const handedness = sign(dot(cross(normalView, tangentView), bitangent))
  return tangent.mul(grain.x).sub(cross(normalView, tangent).mul(handedness).mul(grain.y))
}

/** A MeshPhysicalNodeMaterial whose direct lights are scaled by `lightGain`, and which reflects the canvas's panel. */
export class FinishPhysicalMaterial extends MeshPhysicalNodeMaterial {
  readonly lightGain: UniformNode<'float', number> = uniform(1)
  /** 1 while the mesh is bent, 0 while it is flat; null on a mesh that cannot bend. Set before the first compile. */
  bent: Node<'float'> | null = null
  /** (cos, sin) of the turn of the stretched highlight, clockwise; null where the finish gives no angle. Set before the first compile. */
  grain: Node<'vec2'> | null = null
  /** Set before the first compile; null reflects no panel. */
  reflectedPanel: FinishPanel | null = null

  #layTangents(vector: Node<'vec2'>): void {
    const amount = length(vector)
    const turn = select(amount.equal(0), vec2(1, 0), vector.div(amount)).toVar()
    const along = unitLength(tangentView).toVar()
    const across = unitLength(bitangentView).toVar()
    anisotropyT.assign(along.mul(turn.x).add(across.mul(turn.y)))
    anisotropyB.assign(across.mul(turn.x).sub(along.mul(turn.y)))
    if (!this.grain) return
    anisotropyT.assign(turnedTangent(anisotropyT, this.grain))
    anisotropyB.assign(turnedTangent(anisotropyB, this.grain))
  }

  override setupVariants(builder: NodeBuilder): void {
    super.setupVariants(builder)
    // SAFETY: finishNodes sets it to a vec2 uniform; three types the slot as any node.
    const vector = this.anisotropyNode as Node<'vec2'> | null
    if (vector) this.#layTangents(vector)
    if (!this.bent) return
    roughness.assign(either(this.bent, bounded(this.roughnessNode, materialRoughness), roughness))
    if (this.useClearcoat) clearcoatRoughness.assign(either(this.bent, bounded(this.clearcoatRoughnessNode, materialClearcoatRoughness), clearcoatRoughness))
    // three derives this from the roughness it has just widened.
    if (this.useAnisotropy) alphaT.assign(anisotropy.pow2().mix(roughness.pow2(), 1))
  }

  override setupLightingModel(): PhysicalLightingModel {
    return new FinishLightingModel(this.lightGain, this.reflectedPanel, this)
  }

  // three keys a compiled shader by the material's nodes, and the panel is
  // not one of them.
  override customProgramCacheKey(): string {
    const key = super.customProgramCacheKey()
    return this.reflectedPanel ? `${key}-panel` : key
  }
}

// Pipeline stand-ins — only compiler clones are marked, even when a draw
// uses a material previously built on one of those clones.

import type { Material, Object3D } from 'three'

const pipelineStandIns = new WeakSet<Object3D>()

export function markPipelineStandIn(object: Object3D): void {
  pipelineStandIns.add(object)
}

export function isPipelineStandIn(object: Object3D | null): boolean {
  return object !== null && pipelineStandIns.has(object)
}

// A held draw swaps these clones in for an object's material; a clone keeps
// the textures its source had when it was made.
const standInMaterials = new WeakSet<Material>()

export function markStandInMaterial<M extends Material>(material: M): M {
  standInMaterials.add(material)
  return material
}

export function isStandInMaterial(material: Material): boolean {
  return standInMaterials.has(material)
}

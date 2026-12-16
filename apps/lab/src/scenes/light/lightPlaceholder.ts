// Light texture slots — a TSL texture node that holds its own 1×1 placeholder
// until its canvas, mask or map exists, and returns to it when that goes away.
//
// The laws: a placeholder filters like the texture that replaces it, and no
// two slots ever hold the same placeholder.
//
// Filtering. A DataTexture defaults to nearest filtering, which three 0.186
// treats as unfilterable (WGSLNodeBuilder.isUnfilterable). An asynchronous
// node build reads that twice, once to bind a texture and once to declare it,
// and a swap between the two reads declared a sampler the pipeline layout
// lacked: Light's lamp backdrop failed to link in about one gate:shaders run
// in ten (m2, 2026-12-02). gate:shaders fails a slot whose value changes
// filterability.
//
// Sharing. three 0.186 hashes a texture uniform by its texture's uuid
// (TextureNode.getUniformHash), and nodes with one hash share one binding,
// which reads the first node built. The light's ink, relief and paper-shadow
// slots all fell back to one placeholder, so relief sampled the never-filled
// ink slot: Postcard read a transparent-black field, −256 px everywhere, and
// drew an 800 × 680 px plateau around its Lift button instead of the button's
// relief (m2, 2026-12-16). The fault is silent: values and uniforms are right,
// only the GPU binding is wrong.
//
// Ownership: the light shadow material and the lamp backdrop make every
// texture slot here; whoever fills a slot owns the texture it points at.

import * as THREE from 'three'
import { texture } from 'three/tsl'
import type { TextureNode } from 'three/webgpu'

/** A linear-filtered 1×1 texture of one RGBA8 colour, transparent black by default. */
function placeholder(rgba: readonly [number, number, number, number] = [0, 0, 0, 0]): THREE.DataTexture {
  const texture = new THREE.DataTexture(new Uint8Array(rgba), 1, 1)
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}

const owned = new WeakMap<TextureNode, THREE.DataTexture>()

/** A texture node on a placeholder no other slot holds. */
export function textureSlot(rgba?: readonly [number, number, number, number]): TextureNode {
  const empty = placeholder(rgba)
  const node = texture(empty)
  owned.set(node, empty)
  return node
}

/** Point `slot` at `value`, or back at the slot's own placeholder. */
export function fillSlot(slot: TextureNode, value: THREE.Texture | null): void {
  const empty = owned.get(slot)
  if (!empty) throw new Error('fillSlot: the node was not made by textureSlot')
  slot.value = value ?? empty
}

/**
 * Free the GPU copy of the slot's own placeholder. The slot stays usable: three
 * uploads a disposed texture again when it is next drawn. The texture the slot
 * points at belongs to whoever filled it.
 */
export function disposeSlot(slot: TextureNode): void {
  owned.get(slot)?.dispose()
}

/** Free the slots' placeholders when `material`, which samples them, is disposed. */
export function freeSlotsOnDispose(material: THREE.Material, slots: readonly TextureNode[]): void {
  material.addEventListener('dispose', () => slots.forEach(disposeSlot))
}

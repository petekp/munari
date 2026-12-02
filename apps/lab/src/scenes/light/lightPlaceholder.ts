// Light placeholder — the 1×1 texture a Light texture slot holds until its
// canvas, mask or map exists.
//
// The law: a placeholder filters like the texture that replaces it. A
// DataTexture defaults to nearest filtering, which three 0.186 treats as
// unfilterable (WGSLNodeBuilder.isUnfilterable). An asynchronous node build
// reads that twice, once to bind a texture and once to declare it, and a
// swap between the two reads declared a sampler the pipeline layout lacked:
// Light's lamp backdrop failed to link in about one gate:shaders run in ten
// (m2, 2026-12-02). gate:shaders fails a slot whose value changes
// filterability.

import * as THREE from 'three'

/** A linear-filtered 1×1 texture of one RGBA8 colour, transparent black by default. */
export function placeholder(rgba: readonly [number, number, number, number] = [0, 0, 0, 0]): THREE.DataTexture {
  const texture = new THREE.DataTexture(new Uint8Array(rgba), 1, 1)
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}

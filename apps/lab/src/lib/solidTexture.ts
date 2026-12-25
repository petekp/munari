// Solid texture — one RGBA8 texel for a slot that has no picture yet. Each
// call makes its own: three shares one binding between nodes that hold the
// same texture (scenes/light/lightPlaceholder.ts).

import * as THREE from 'three'

export function solidTexture(rgba: readonly [number, number, number, number]): THREE.DataTexture {
  const texture = new THREE.DataTexture(new Uint8Array(rgba), 1, 1, THREE.RGBAFormat)
  texture.colorSpace = THREE.NoColorSpace
  texture.needsUpdate = true
  return texture
}

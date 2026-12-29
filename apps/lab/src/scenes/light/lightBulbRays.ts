// Bulb rays — sample directions from a lit point to the round bulb, which give
// a shadow its penumbra.

import * as THREE from 'three'
import type { Node } from 'three/webgpu'
import { cross, dot, float, length, max, mix, normalize, sqrt, uniformArray, vec3 } from 'three/tsl'

type Float = Node<'float'>
type Vec2 = Node<'vec2'>
type Vec3 = Node<'vec3'>

// Rounded to eight decimals, the precision the taps were tuned at.
const taps = Array.from({ length: 64 }, (_, i) => {
  const angle = i * 2.399963229728653, radius = Math.sqrt((i + .5) / 64)
  return new THREE.Vector2(Number((Math.cos(angle) * radius).toFixed(8)), Number((Math.sin(angle) * radius).toFixed(8)))
})
export const LIGHT_TAPS = uniformArray<'vec2'>(taps, 'vec2').setName('lightTaps')

/** Columns of the bulb's local frame: tangent, bitangent, receiver-to-light direction. */
export interface BulbBasis {
  readonly tangent: Vec3
  readonly bitangent: Vec3
  readonly direction: Vec3
}

// The bulb subtends a cone around each receiver-to-light ray. A disk parallel
// to the page kept long, grazing shadows as sharp as nearby shadows (#50).
export function bulbBasis(delta: Vec3): BulbBasis {
  const direction = normalize(delta).toVar()
  const tangent = length(direction.xy).greaterThan(.001).select(normalize(vec3(direction.y.negate(), direction.x, 0)), vec3(1, 0, 0)).toVar()
  return { tangent, bitangent: cross(direction, tangent).toVar(), direction }
}
export function bulbCosine(delta: Vec3, lightRadius: Float): Float {
  return sqrt(max(.001, float(1).sub(lightRadius.mul(lightRadius).div(dot(delta, delta)))))
}
export function sampleBulbRay(basis: BulbBasis, cosineLimit: Float, samplePoint: Vec2): Vec3 {
  const radiusSquared = dot(samplePoint, samplePoint)
  const cosine = mix(1, cosineLimit, radiusSquared)
  const scale = sqrt(max(0, float(1).sub(cosine.mul(cosine))).div(max(radiusSquared, .00001)))
  const local = vec3(samplePoint.mul(scale), cosine)
  // The basis matrix times `local`, column by column.
  return basis.tangent.mul(local.x).add(basis.bitangent.mul(local.y)).add(basis.direction.mul(local.z))
}

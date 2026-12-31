// Key ring nodes — the TSL the ring draws, loaded with the first card that lists it.

import * as THREE from 'three'
import { float, normalize, positionWorld, uniform, vec2, vec4 } from 'three/tsl'
import type { SurfaceEffectNodes, SurfaceEffectShade } from '@petepetrash/munari'
import type { KeyRingOptions } from './threeKeyRing'

export const keyRingNodes = (gap: number) => ({ distance, outward, key }: SurfaceEffectNodes): SurfaceEffectShade<KeyRingOptions> => {
  const color = uniform(new THREE.Vector3())
  const width = uniform(3)
  const cover = width.mul(0.5).add(0.5).sub(distance.sub(width.mul(0.5).add(gap)).abs()).clamp(0, 1)
  const toKey = normalize(key.position.sub(positionWorld))
  const facing = vec2(outward.x, outward.y.negate()).dot(toKey.xy).max(float(0))
  return {
    color: vec4(color, cover.mul(facing.mul(0.85).add(0.15))),
    update(options) {
      color.value.set(...options.color)
      width.value = options.width ?? 3
    },
  }
}

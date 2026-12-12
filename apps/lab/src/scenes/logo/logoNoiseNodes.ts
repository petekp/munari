// The logo's value noise — a smooth 2D noise in TSL that the letter's
// material uses to break up its reflections.
//
// Ownership: the noise. The letter's material is `logoNodes.ts`.

import { dot, float, floor, fract, mix, vec2 } from 'three/tsl'
import type { Node } from 'three/webgpu'

function h21(p0: Node<'vec2'>): Node<'float'> {
  const p1 = fract(p0.mul(vec2(123.34, 456.21)))
  const p = p1.add(dot(p1, p1.add(45.32)))
  return fract(p.x.mul(p.y))
}

export function vnoise(p: Node<'vec2'>): Node<'float'> {
  const i = floor(p)
  const f0 = fract(p)
  const f = f0.mul(f0).mul(float(3).sub(f0.mul(2)))
  return mix(
    mix(h21(i), h21(i.add(vec2(1, 0))), f.x),
    mix(h21(i.add(vec2(0, 1))), h21(i.add(vec2(1, 1))), f.x),
    f.y,
  )
}

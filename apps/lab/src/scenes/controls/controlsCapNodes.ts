// Capture cap material — the TSL material Controls draws its captured board
// with, sampling the Surface texture straight through.
//
// The capture is premultiplied, so the cap returns it through
// encodedOutput. A stock material with `premultipliedAlpha` multiplies
// it by alpha again: half-transparent white lands at 64, not the page's 128
// (decisions.md #72). It discards below the library's ALPHA_DISCARD_FLOOR
// (decisions.md #119), so the cap keeps every pixel the page keeps.

import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import type * as THREE from 'three'
import { MeshBasicNodeMaterial, type Node } from 'three/webgpu'
import { Discard, Fn, texture as textureNode, uv } from 'three/tsl'
import { ALPHA_DISCARD_FLOOR, encodedOutput } from '@petepetrash/munari'

export function useCaptureCapMaterial(texture: THREE.Texture) {
  const [map] = useState(() => textureNode(texture))
  const material = useMemo(() => {
    const created = new MeshBasicNodeMaterial({
      transparent: true,
      premultipliedAlpha: true,
    })
    created.outputNode = Fn(() => {
      // SAFETY: a texture sample is a vec4; Three's types return a bare Node.
      const sample = map.sample(uv()) as Node<'vec4'>
      Discard(sample.a.lessThan(ALPHA_DISCARD_FLOOR))
      return encodedOutput(sample)
    })()
    return created
  }, [map])
  useLayoutEffect(() => {
    map.value = texture
  }, [map, texture])
  useEffect(() => () => material.dispose(), [material])
  return material
}

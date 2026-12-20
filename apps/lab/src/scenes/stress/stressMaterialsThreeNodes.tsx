// Stress materials (three.js) nodes — the node materials and the inks that
// apply them.
//
// Ownership: each Ink is the `material` of one Surface mesh; the node builders
// are the looks the tiles rotate through.

import { useEffect, useMemo } from 'react'
import {
  ALPHA_DISCARD_FLOOR, applyCornerMask, decodeSurfaceColor, encodedOutput, encodeSurfaceColor,
  premultipliedOutput, surfaceRadiusMask, useSurfaceNodes, useSurfaceTexture,
  type SurfaceNodes,
} from '@petepetrash/munari'
import { useSurfaceFinishMaterial } from '@petepetrash/munari/advanced'
import { Discard, Fn, float, texture as textureNode, uv } from 'three/tsl'
import { MeshBasicNodeMaterial, type Node } from 'three/webgpu'
import { CALM_CHANGES, VARIANT_STEP, type Look } from './stressMaterialsThreeConstants'

export type Build = (surface: SurfaceNodes) => Node<'vec4'>

export const encodedMaskedVariants: readonly Build[] = Array.from({ length: CALM_CHANGES + 1 }, (_, variant) => (surface) => encodedOutput(
  applyCornerMask(surface.map.sample(uv()).mul(1 + variant * VARIANT_STEP), surface.radiusMask()),
))
export const decodedPremultiplied: Build = (surface) => premultipliedOutput(decodeSurfaceColor(surface.map.sample(uv())))
export const roundTripMasked: Build = (surface) => encodedOutput(
  applyCornerMask(encodeSurfaceColor(decodeSurfaceColor(surface.map.sample(uv()))), surfaceRadiusMask(uv(), surface.size, surface.radii)),
)

export function NodeInk({ build }: { build: Build }) {
  const surface = useSurfaceNodes()
  const material = useMemo(() => {
    const created = new MeshBasicNodeMaterial({ transparent: true })
    created.outputNode = build(surface)
    return created
  }, [surface, build])
  useEffect(() => () => material.dispose(), [material])
  return <primitive object={material} attach="material" />
}

export function FinishInk() {
  const material = useSurfaceFinishMaterial()
  return material ? <primitive object={material} attach="material" /> : null
}

export function FaintInk() {
  const capture = useSurfaceTexture()
  const material = useMemo(() => {
    const created = new MeshBasicNodeMaterial({ transparent: true })
    const sample = textureNode(capture)
    created.opacityNode = Fn(() => {
      Discard(sample.a.lessThan(ALPHA_DISCARD_FLOOR))
      return float(1)
    })()
    created.outputNode = encodedOutput(sample)
    return created
  }, [capture])
  useEffect(() => () => material.dispose(), [material])
  return <primitive object={material} attach="material" />
}

export function inkFor(look: Look, variant: number) {
  switch (look) {
    case 'encoded-masked': return <NodeInk build={encodedMaskedVariants[variant] ?? encodedMaskedVariants[0]} />
    case 'decoded-premultiplied': return <NodeInk build={decodedPremultiplied} />
    case 'round-trip-masked': return <NodeInk build={roundTripMasked} />
    case 'finish': return <FinishInk />
  }
}

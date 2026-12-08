// Glass wall ink — the unlit material that draws the Glass scene's wall
// from its live capture.
//
// The law: the capture is sampled encoded and premultiplied (decisions.md
// #5), and this material decodes it to linear colour with
// `decodeSurfaceColor` in its colour node. It decodes there because the wall
// draws into the scene's half-float render target, which holds linear light:
// the blit (`createBlitMaterial`) tone maps and encodes the whole composite
// once. It is unlit because a lit material would multiply the colour the CSS
// asked for, the `--signal` neon, by whatever the scene's lights sum to.
//
// Ownership: Glass.tsx mounts it inside the wall's SceneSurface.Mesh, whose
// own material draws nothing.

import { useEffect, useMemo } from 'react'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { texture as textureNode } from 'three/tsl'
import { decodeSurfaceColor, useSurfaceTexture } from '@petepetrash/munari'

export function WallInk({ size }: { size: [number, number] }) {
  const texture = useSurfaceTexture()
  const material = useMemo(() => {
    if (!texture) return null
    const created = new MeshBasicNodeMaterial()
    created.colorNode = decodeSurfaceColor(textureNode(texture))
    return created
  }, [texture])
  useEffect(() => () => material?.dispose(), [material])
  if (!material) return null
  return (
    <mesh material={material}>
      <planeGeometry args={size} />
    </mesh>
  )
}

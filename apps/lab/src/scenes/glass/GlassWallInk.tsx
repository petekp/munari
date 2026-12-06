import { useEffect, useMemo } from 'react'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { texture as textureNode } from 'three/tsl'
import { decodeSurfaceColor, useSurfaceTexture } from '@petepetrash/munari'

// An unlit wall: a basic-material quad reads the Surface texture, because
// the moment a
// DOM-sourced colour goes through a lit material it stops being the colour
// the CSS asked for. The neon is a token (`--signal`), and a token that
// arrives on screen multiplied by whatever the scene's lights happen to sum
// to is not a token any more. The material does no tone mapping of its own:
// the composite is graded exactly once, at the blit (createBlitMaterial).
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

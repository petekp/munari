import { useEffect, useLayoutEffect, useMemo } from 'react'
import type * as THREE from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { materialColor, texture as textureNode, vec4 } from 'three/tsl'
import { decodeSurfaceColor } from '@petepetrash/munari'

/**
 * The one material a family of capture-sampling emitters shares.
 *
 * A `MeshBasicNodeMaterial` with a color node and one without are
 * DIFFERENT shader programs, so the arrival of the texture is the one
 * moment this has to recompile. Swapping one texture for another is not: the program is
 * identical, and flagging `needsUpdate` for it would rebuild every
 * program the material touches for nothing.
 */
export function useSharedCaptureMaterial(texture: THREE.Texture | null | undefined) {
  const material = useMemo(() => new MeshBasicNodeMaterial(), [])
  const map = useMemo(() => textureNode(), [])
  const colorNode = useMemo(() => vec4(materialColor, 1).mul(decodeSurfaceColor(map)), [map])
  useEffect(() => () => material.dispose(), [material])
  useLayoutEffect(() => {
    const had = material.colorNode !== null
    if (texture) map.value = texture
    material.colorNode = texture ? colorNode : null
    if (had !== (material.colorNode !== null)) material.needsUpdate = true
  }, [material, map, colorNode, texture])
  return material
}

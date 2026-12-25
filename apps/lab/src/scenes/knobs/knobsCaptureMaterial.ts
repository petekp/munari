// Knobs capture material — the one unlit material the readout windows and
// dial rings share, each sampling the panel's live capture at its own UV.
//
// The law: the capture is sampled encoded and premultiplied (decisions.md
// #5). The colour node decodes it with `decodeSurfaceColor` before it
// multiplies by the material colour, so the `lcdEmit` gain that Knobs.tsx
// writes into that colour scales linear colour, not encoded values.
//
// Ownership: CaptureEmitters in Knobs.tsx sets the gain each frame, and its
// windows and rings own the geometry; this module owns the program and when
// it recompiles.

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
